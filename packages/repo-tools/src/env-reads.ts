/**
 * Every environment variable the counted code reads: straight from
 * `process.env`, through another name for it, or by a function that gets the
 * variable's name.
 *
 * The rule is that nothing gets lost. Wherever the code gets hold of the
 * environment, or of `process`, that ends in a list of names, in a use that
 * reads nothing, or in an entry of `unresolved`. So a case that is not written
 * below is reported, not passed over.
 */
import ts from 'typescript';
import { NAME } from './env-config.js';
import { inner, outer, root, type Kind, type Live } from './env-live.js';
import { Values, isPlain, nameText, parametersOf, type Found } from './env-values.js';

export interface Read {
  name: string;
  /** The file that names the variable. */
  file: ts.SourceFile;
  /** `process.env.X`, which a bundler can replace while it builds. Read any other way, the value is the running process's. */
  literal: boolean;
}

/** It says where, and never quotes the code: a default beside a name can be a secret. */
export interface Unresolved {
  file: ts.SourceFile;
  /** The function, or what else the file declares there. */
  in: string;
  why: string;
}

const CHILD_PROCESS = /^(node:)?child_process$|^(execa|cross-spawn)$/;
const LEADS_TO: Record<Exclude<Kind, 'env'>, Record<string, Kind>> = {
  global: { process: 'host', globalThis: 'global', global: 'global', window: 'global', self: 'global' },
  // `default` is what `import * as p from 'process'` has.
  host: { env: 'env', default: 'host' },
};
const WHAT: Record<Kind, string> = { global: 'the global object', host: '`process` or `import.meta`', env: 'the whole environment' };

export function readsOf(live: Live): { reads: Read[]; unresolved: Unresolved[] } {
  const values = new Values(live);
  const reads: Read[] = [];
  const unresolved: Unresolved[] = [];
  const followed = new Map<ts.Node, Kind>();

  const report = (node: ts.Node, why: string) => {
    unresolved.push({ file: node.getSourceFile(), in: placeOf(node), why });
  };

  /** `access` is the expression that has the value; `names` what it can be called. */
  const read = (access: ts.Node, names: Found, literal: boolean) => {
    const { parent } = outer(access);
    // Written or taken away, not read.
    if (ts.isDeleteExpression(parent)) return;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.left === outer(access)) return;
    for (const { text, at } of names.texts.filter(({ text }) => NAME.test(text))) reads.push({ name: text, file: at.getSourceFile(), literal });
    if (!names.complete) report(access, 'the name is worked out in a way this command cannot follow');
    else if (names.texts.some(({ text }) => !NAME.test(text))) report(access, 'a name there does not look like a variable (A to Z, digits and _), so it is not shown');
  };

  /** `access` picks something from what `kind` is: a variable, or the next step towards one. */
  const pick = (access: ts.Node, kind: Kind, names: Found, literal: boolean, next: (kind: Kind) => void) => {
    if (kind === 'env') return read(access, names, literal);
    for (const { text } of names.texts) {
      const to = Object.hasOwn(LEADS_TO[kind], text) ? LEADS_TO[kind][text] : undefined;
      if (to) next(to);
    }
    if (!names.complete && kind === 'host') report(access, `a part of ${WHAT[kind]} is chosen in a way this command cannot follow`);
  };
  const named = (text: string, at: ts.Node): Found => ({ texts: [{ text, at }], complete: true });

  /** A name bound to it: `const env = process.env`, `(env = process.env) =>`, `const { X } = process.env`. */
  const bind = (declaration: ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement, kind: Kind) => {
    const { name } = declaration;
    const lost = (why: string) => {
      if (kind !== 'global') report(name, `${WHAT[kind]} ${why}`);
    };
    if (ts.isIdentifier(name)) {
      const { all, complete } = live.references(declaration);
      for (const reference of all) follow(reference, kind);
      if (!complete) lost('is exported to code that does not name it');
      if (ts.isParameter(declaration) && ts.isParameterPropertyDeclaration(declaration, declaration.parent)) lost('is kept in a field');
    } else if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        const key = element.propertyName ?? element.name;
        if (element.dotDotDotToken) lost('is taken apart, and the rest of it kept');
        else pick(element, kind, ts.isComputedPropertyName(key) ? values.texts(key.expression) : named(nameText(key), element), false, (to) => bind(element, to));
      }
    } else lost('is taken apart as a list');
  };

  /** `node` is what `kind` says: see where it goes. */
  const follow = (node: ts.Node, kind: Kind): void => {
    if (followed.get(node) === kind) return;
    followed.set(node, kind);
    const e = outer(node);
    const { parent } = e;

    if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === e) {
      const names = ts.isPropertyAccessExpression(parent) ? named(parent.name.text, parent) : values.texts(parent.argumentExpression);
      const literal = isPlainEnv(node) && (ts.isPropertyAccessExpression(parent) || ts.isStringLiteralLike(parent.argumentExpression));
      return pick(parent, kind, names, literal, (to) => follow(parent, to));
    }
    if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) && parent.initializer === e) return bind(parent, kind);
    // Asked whether it is there, or for nothing at all.
    if (ts.isTypeOfExpression(parent) || ts.isPrefixUnaryExpression(parent) || ts.isVoidExpression(parent) || ts.isExpressionStatement(parent) || ts.isIfStatement(parent)) return;
    if (ts.isAwaitExpression(parent)) return follow(parent, kind);
    if (ts.isConditionalExpression(parent)) return parent.condition === e ? undefined : follow(parent, kind);
    if (ts.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      if (operator === ts.SyntaxKind.InKeyword && parent.right === e) return pick(parent, kind, values.texts(parent.left), false, () => undefined);
      if (operator === ts.SyntaxKind.QuestionQuestionToken || operator === ts.SyntaxKind.BarBarToken) return follow(parent, kind);
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return parent.right === e ? follow(parent, kind) : undefined;
      if (operator === ts.SyntaxKind.EqualsToken) {
        if (parent.left === e) return;
        const [target, ...others] = ts.isIdentifier(parent.left) ? live.declarations(parent.left) : [];
        if (target && others.length === 0 && (ts.isVariableDeclaration(target) || ts.isParameter(target))) {
          bind(target, kind);
          return follow(parent, kind);
        }
      } else if (/^[=!]==?$/.test(parent.operatorToken.getText())) return;
    }
    if (ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === e)) {
      const fn = ts.findAncestor(parent, ts.isFunctionLike);
      if (fn && isPlain(fn)) {
        const { calls, complete } = values.calls(fn);
        for (const call of calls) follow(call, kind);
        if (complete) return;
      }
    }
    if (ts.isExportAssignment(parent)) {
      const { all, complete } = live.references(parent);
      for (const reference of all) follow(reference, kind);
      // TypeScript ties no import to `export default process.env`, so none seen is not none.
      if (complete && all.length > 0) return;
    }
    if (ts.isCallExpression(parent) && parent.expression !== e) {
      const index = parent.arguments.indexOf(e as ts.Expression);
      const asked = parent.arguments[1];
      if (/^Object\.(hasOwn|prototype\.hasOwnProperty\.call)$/.test(parent.expression.getText()) && index === 0 && asked) return pick(parent, kind, values.texts(asked), false, () => undefined);
      const parameters = values.functions(parent.expression).map((fn) => parametersOf(fn)[index]);
      if (parameters.length > 0 && parameters.every((parameter): parameter is ts.ParameterDeclaration => parameter !== undefined && !parameter.dotDotDotToken)) {
        for (const parameter of parameters) bind(parameter, kind);
        return;
      }
    }
    // What a program the code starts reads is its own affair.
    const call = ts.findAncestor(e, (at) => (ts.isFunctionLike(at) ? 'quit' : ts.isCallExpression(at)));
    if (call && CHILD_PROCESS.test(live.external(root((call as ts.CallExpression).expression))?.module ?? '')) return;
    // `window` goes to many a package, and none is known to look for `process` in it.
    if (kind !== 'global') report(e, `${WHAT[kind]} is handed on`);
  };

  for (const [node, kind] of live.sources) follow(node, kind);
  for (const [node, why] of live.blind) report(node, why);
  return { reads, unresolved };
}

/** `process.env` or `import.meta.env` as it is written, which is all a bundler looks for. */
function isPlainEnv(node: ts.Node): boolean {
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  const of = inner(node.expression);
  return ts.isMetaProperty(of) || (ts.isIdentifier(of) && of.text === 'process');
}

/** The names of the functions around `node`, and of what the file declares there, from the outside in: `GET`, `Settings.get`, `send.handler`. */
function placeOf(node: ts.Node): string {
  const names: string[] = [];
  const add = (declaration: ts.Node) => {
    const { name } = declaration as ts.NamedDeclaration;
    // Only a plain name: a computed or a quoted one is text of the code.
    if (name && ts.isIdentifier(name) && names[0] !== name.text) names.unshift(name.text);
  };
  for (let at = node; !ts.isSourceFile(at); at = at.parent) {
    const holder = outer(at).parent;
    if (ts.isFunctionLike(at) && !at.name && (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) || ts.isPropertyDeclaration(holder))) add(holder);
    else if (ts.isFunctionLike(at) || ts.isClassLike(at) || (ts.isVariableDeclaration(at) && at.parent.parent.parent === at.getSourceFile())) add(at);
    if (ts.isExportAssignment(at) && names.length === 0) names.push('default');
  }
  return names.join('.') || 'top level';
}
