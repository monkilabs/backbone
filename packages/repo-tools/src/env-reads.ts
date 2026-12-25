/**
 * Every environment variable the counted code reads: straight from
 * `process.env`, through another name for it, or by a wrapper that gets the
 * variable's name. What cannot be followed is returned as well, never dropped.
 */
import ts from 'typescript';
import { isRequired } from './env-required.js';
import { outer, root, type Live } from './env-live.js';
import { Values, nameText, type Text } from './env-values.js';

export interface Read {
  name: string;
  /** The file that names the variable. */
  file: ts.SourceFile;
  /** `process.env.X`, which a bundler can replace while it builds. Read any other way, the value is the running process's. */
  literal: boolean;
  /** Whether the code can do without it, when that can be told. */
  required: boolean | undefined;
}

export interface Unresolved {
  file: ts.SourceFile;
  /** One line of the code that could not be followed. */
  code: string;
  why: string;
}

const CHILD_PROCESS = /^(node:)?child_process$|^(execa|cross-spawn)$/;

export function readsOf(live: Live): { reads: Read[]; unresolved: Unresolved[] } {
  const values = new Values(live);
  const reads: Read[] = [];
  const unresolved: Unresolved[] = [];
  const followed = new Set<ts.Node>();

  const report = (node: ts.Node, why: string) => {
    const code = node.getText().replace(/\s+/g, ' ');
    unresolved.push({ file: node.getSourceFile(), code: code.length > 100 ? `${code.slice(0, 99)}…` : code, why });
  };

  /** `access` is the expression that has the value; `names` what it can be called. */
  const read = (access: ts.Node, names: { values: Text[]; complete: boolean }, literal: boolean) => {
    const { parent } = outer(access);
    // Written or taken away, not read.
    if (ts.isDeleteExpression(parent)) return;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.left === outer(access)) return;
    for (const { text, at, via } of names.values) reads.push({ name: text, file: at.getSourceFile(), literal, required: isRequired(values, access, via) });
    if (!names.complete) report(access, 'the name is worked out in a way this command cannot follow');
  };
  const named = (text: string, at: ts.Node) => ({ values: [{ text, at, via: [] }], complete: true });

  /** A name bound to the environment: `const env = process.env`, `(env = process.env) =>`, `const { X } = process.env`. */
  const bind = (declaration: ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement) => {
    const { name } = declaration;
    if (ts.isIdentifier(name)) {
      for (const reference of live.references(declaration)) follow(reference);
    } else if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const key = element.propertyName ?? element.name;
        if (element.dotDotDotToken) report(name, 'the rest of the environment goes into a variable');
        else if (ts.isComputedPropertyName(key)) read(element, values.texts(key.expression), false);
        else read(element, named(nameText(key), element), false);
      }
    } else report(name, 'the environment is taken apart as a list');
  };

  /** `node` is the whole environment: see where it goes. */
  const follow = (node: ts.Node): void => {
    if (followed.has(node)) return;
    followed.add(node);
    const e = outer(node);
    const { parent } = e;

    if (ts.isPropertyAccessExpression(parent) && parent.expression === e) return read(parent, named(parent.name.text, parent), live.envs.has(node as ts.Expression));
    if (ts.isElementAccessExpression(parent) && parent.expression === e) {
      const literal = ts.isStringLiteralLike(parent.argumentExpression) && live.envs.has(node as ts.Expression);
      return read(parent, values.texts(parent.argumentExpression), literal);
    }
    if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) && parent.initializer === e) return bind(parent);
    if (ts.isTypeOfExpression(parent) || ts.isPrefixUnaryExpression(parent) || ts.isVoidExpression(parent) || ts.isExpressionStatement(parent)) return;
    if (ts.isIfStatement(parent)) return;
    if (ts.isConditionalExpression(parent)) return parent.condition === e ? undefined : follow(parent);
    if (ts.isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      if (kind === ts.SyntaxKind.InKeyword) return read(parent, values.texts(parent.left), false);
      if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) return follow(parent);
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return parent.right === e ? follow(parent) : undefined;
      if (kind === ts.SyntaxKind.EqualsToken) {
        if (parent.left === e) return;
        const [target] = ts.isIdentifier(parent.left) ? live.declarations(parent.left) : [];
        if (target && (ts.isVariableDeclaration(target) || ts.isParameter(target))) return bind(target);
      } else if (/^[=!]==?$/.test(parent.operatorToken.getText())) return;
    }
    if (ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === e)) {
      const fn = ts.findAncestor(parent, ts.isFunctionLike);
      const { calls, complete } = fn ? values.calls(fn as Parameters<Values['calls']>[0]) : { calls: [], complete: false };
      for (const call of calls) follow(call);
      if (!complete) report(e, 'a function gives the whole environment away');
      return;
    }
    if (ts.isExportAssignment(parent)) {
      for (const reference of live.references(parent)) follow(reference);
      return;
    }
    if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
      const given: readonly ts.Node[] = parent.arguments ?? [];
      const index = given.indexOf(e);
      if (/^Object\.(hasOwn|prototype\.hasOwnProperty\.call)$/.test(parent.expression.getText()) && index === 0 && given[1]) {
        return read(parent, values.texts(given[1] as ts.Expression), false);
      }
      const functions = values.functions(parent.expression);
      const parameters = functions.map((fn) => fn.parameters.filter(({ name }) => name.getText() !== 'this')[index]);
      if (functions.length > 0 && parameters.every((parameter) => !parameter?.dotDotDotToken)) {
        for (const parameter of parameters) if (parameter) bind(parameter);
        return;
      }
    }
    // A program the code starts inherits the environment; what it reads is its own affair.
    const call = ts.findAncestor(e, (at) => (ts.isFunctionLike(at) ? 'quit' : ts.isCallExpression(at)));
    if (call && CHILD_PROCESS.test(live.external(root((call as ts.CallExpression).expression))?.module ?? '')) return;
    report(ts.isSpreadAssignment(parent) || ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent) ? parent : outer(parent), 'the whole environment is handed on');
  };

  for (const env of live.envs) follow(env);
  for (const process of live.processes) {
    const { parent } = outer(process);
    const taken = ts.isVariableDeclaration(parent) && parent.initializer && ts.isObjectBindingPattern(parent.name) ? parent.name.elements : undefined;
    if (!taken) report(parent, '`process` itself is handed on');
    else if (taken.some((element) => element.dotDotDotToken)) report(parent, 'the rest of `process` goes into a variable');
    else for (const element of taken) if (nameText(element.propertyName ?? element.name) === 'env') bind(element);
  }
  for (const call of live.computedImports) report(call, 'the module is chosen while the code runs, so its reads are unknown');
  return { reads, unresolved };
}
