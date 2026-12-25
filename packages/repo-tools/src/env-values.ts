/**
 * What a variable's name can be where the code works it out: `read(name)`,
 * `for (const name of NAMES)`, `TABLE[plan]`. It follows constants, the
 * parameters of plain functions to the calls that fill them, and flat lists and
 * tables. Everything else, and everything that can change after it was made, is
 * incomplete: there may be names this does not see.
 */
import ts from 'typescript';
import { inner, memberOf, outer, type Live } from './env-live.js';

export interface Text {
  text: string;
  /** The literal, whose file is the one that names the variable. */
  at: ts.Node;
}

/** `complete` is false when there can be more than `texts`. */
export interface Found {
  texts: Text[];
  complete: boolean;
}

/** A function with a name to call it by, or the one a list's method is given. */
type PlainFunction = (ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression) & { body: ts.Node };
type Evaluate = (expression: ts.Expression) => Found;

const NONE: Found = { texts: [], complete: false };
/** Methods that give a list's items, one by one, to a function; and those that give the same items back. */
const EACH = /^(map|forEach|flatMap|filter|some|every|find|findIndex|findLast)$/;
const SAME_ITEMS = /^(filter|slice|toSorted|toReversed)$/;
const READS_ONLY = /^(map|forEach|flatMap|filter|some|every|find|findIndex|findLast|slice|toSorted|toReversed|includes|indexOf|join|concat|at|keys|values|entries)$/;
const OF_A_TABLE = /^Object\.(keys|values|entries|hasOwn|freeze)$/;
/** Deeper than any code names a variable, and an end to code that calls itself. */
const MAX_DEPTH = 40;

export class Values {
  #depth = 0;

  constructor(readonly live: Live) {}

  /** What a string can be. */
  texts: Evaluate = (expression) =>
    this.#within(() => {
      const node = inner(expression);
      if (ts.isStringLiteralLike(node)) return text(node.text, node);
      if (ts.isTemplateExpression(node)) {
        return joined([text(node.head.text, node), ...node.templateSpans.flatMap((span) => [this.texts(span.expression), text(span.literal.text, node)])]);
      }
      if (ts.isBinaryExpression(node)) {
        const kind = node.operatorToken.kind;
        const sides = () => [this.texts(node.left), this.texts(node.right)];
        if (kind === ts.SyntaxKind.PlusToken) return joined(sides());
        return kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken ? merged(sides()) : NONE;
      }
      if (ts.isConditionalExpression(node)) return merged([this.texts(node.whenTrue), this.texts(node.whenFalse)]);
      return this.#named(node, (declaration) => this.#declared(declaration, this.texts)) ?? this.#picked(node);
    });

  /** What the items of a list can be. */
  #items: Evaluate = (expression) =>
    this.#within(() => {
      const node = inner(expression);
      if (ts.isArrayLiteralExpression(node)) return merged(node.elements.map((element) => (ts.isSpreadElement(element) ? this.#items(element.expression) : this.texts(element))));
      if (ts.isCallExpression(node)) {
        const [first] = node.arguments;
        const callee = node.expression;
        if (callee.getText() === 'Object.freeze' && first) return this.#items(first);
        if (callee.getText() === 'Object.keys' && first) {
          const table = this.#table(first);
          return table ? merged([...table].map(([name, { key }]) => text(name, key))) : NONE;
        }
        return ts.isPropertyAccessExpression(callee) && SAME_ITEMS.test(callee.name.text) ? this.#items(callee.expression) : NONE;
      }
      return this.#named(node, (declaration) => (this.#isSettled(declaration) ? this.#declared(declaration, this.#items) : NONE)) ?? NONE;
    });

  /** The properties of an object literal, when nothing else can be in it. */
  #table(expression: ts.Expression): Map<string, { key: ts.Node; value: ts.Expression }> | undefined {
    const node = inner(expression);
    if (ts.isCallExpression(node) && node.expression.getText() === 'Object.freeze' && node.arguments[0]) return this.#table(node.arguments[0]);
    if (ts.isObjectLiteralExpression(node)) {
      const table = new Map<string, { key: ts.Node; value: ts.Expression }>();
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) return undefined;
        table.set(nameText(property.name), { key: property.name, value: property.initializer });
      }
      return table;
    }
    const [declaration, ...others] = this.live.declarations(node);
    const initializer = declaration && others.length === 0 && constant(declaration);
    return initializer && !ts.isIdentifier(inner(initializer)) && this.#isSettled(declaration) ? this.#table(initializer) : undefined;
  }

  /** `TABLE.name`, `TABLE[key]`, `LIST[i]`: the one that is picked, or any when that cannot be told. */
  #picked(node: ts.Expression): Found {
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return NONE;
    const table = this.#table(node.expression);
    // `row[0]` is a place in a row, and what stands beside a name there can be a default.
    if (!table) return ts.isElementAccessExpression(node) && !ts.isNumericLiteral(inner(node.argumentExpression)) ? this.#items(node.expression) : NONE;
    const member = memberOf(node);
    const picked = member !== undefined ? text(member, node) : this.texts((node as ts.ElementAccessExpression).argumentExpression);
    const values = picked.complete ? picked.texts.flatMap((name) => table.get(name.text) ?? []) : [...table.values()];
    return merged(values.map(({ value }) => this.texts(value)));
  }

  #named(node: ts.Expression, evaluate: (declaration: ts.Node) => Found): Found | undefined {
    // A property's own declaration says what it was, not what it is by now: that is for `#picked`.
    const declarations = ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) ? this.live.declarations(node).filter((declaration) => !ts.isPropertyAssignment(declaration)) : [];
    return declarations.length > 0 ? merged(declarations.map(evaluate)) : undefined;
  }

  /** What a declaration's value can be, by `evaluate`. */
  #declared(declaration: ts.Node, evaluate: Evaluate): Found {
    if (ts.isEnumMember(declaration)) return declaration.initializer ? evaluate(declaration.initializer) : NONE;
    if (ts.isExportAssignment(declaration)) return evaluate(declaration.expression);
    const value = constant(declaration);
    if (value) return evaluate(value);
    if (this.#isAssigned(declaration)) return NONE;
    // Items are texts, so a loop's variable is no list.
    if (ts.isVariableDeclaration(declaration) && ts.isForOfStatement(declaration.parent.parent) && ts.isIdentifier(declaration.name)) {
      return evaluate === this.texts ? this.#items(declaration.parent.parent.expression) : NONE;
    }
    if (ts.isParameter(declaration) && ts.isIdentifier(declaration.name) && !declaration.dotDotDotToken) return this.#argument(declaration, evaluate);
    return NONE;
  }

  /** What the calls of a function give one of its parameters. */
  #argument(parameter: ts.ParameterDeclaration, evaluate: Evaluate): Found {
    const fn = parameter.parent;
    if (!isPlain(fn)) return NONE;
    const index = parametersOf(fn).indexOf(parameter);
    const { calls, lists, complete } = this.calls(fn);
    const found: Found[] = [{ texts: [], complete }];
    for (const call of calls) {
      const given = call.arguments.slice(0, index + 1);
      const argument = given[index];
      if (given.some(ts.isSpreadElement)) found.push(NONE);
      else if (argument) found.push(evaluate(argument));
      else if (parameter.initializer) found.push(evaluate(parameter.initializer));
    }
    for (const list of lists) found.push(index === 0 && evaluate === this.texts ? this.#items(list) : NONE);
    return merged(found);
  }

  /**
   * Every call of a function that counted code makes, the lists whose items it
   * gets, and whether that is all: a function that is handed on, or that is a
   * member of something, can be called by code that does not name it.
   */
  calls(fn: PlainFunction): { calls: ts.CallExpression[]; lists: ts.Expression[]; complete: boolean } {
    const calls: ts.CallExpression[] = [];
    const lists: ts.Expression[] = [];
    let complete = true;
    const use = (reference: ts.Node) => {
      const e = outer(reference);
      const { parent } = e;
      if (ts.isCallExpression(parent) && parent.expression === e) calls.push(parent);
      else if (ts.isCallExpression(parent) && parent.arguments[0] === e && ts.isPropertyAccessExpression(parent.expression) && EACH.test(parent.expression.name.text)) lists.push(parent.expression.expression);
      // Named to be compared is not called.
      else if (!ts.isTypeOfExpression(parent)) complete = false;
    };
    const holder = outer(fn).parent;
    const owner = ts.isFunctionDeclaration(fn) ? fn : ts.isExportAssignment(holder) || ts.isVariableDeclaration(holder) ? holder : undefined;
    // `const f = function g(…) {}` has a second name, inside itself.
    if (ts.isFunctionExpression(fn) && fn.name) complete = false;
    if (!owner) use(fn);
    else {
      const references = this.live.references(owner);
      complete &&= references.complete;
      references.all.forEach(use);
    }
    return { calls, lists, complete: complete && calls.length + lists.length > 0 };
  }

  /** The plain functions of this repository a call runs; nothing when it can run another. */
  functions(callee: ts.Expression): PlainFunction[] {
    const found = this.live.declarations(inner(callee)).map((declaration) => {
      if (ts.isFunctionDeclaration(declaration)) return declaration;
      const value = constant(declaration) ?? (ts.isExportAssignment(declaration) ? declaration.expression : undefined);
      return value && inner(value);
    });
    // An overload says how to call the function that follows it.
    const bodies = found.filter((fn) => !(fn && ts.isFunctionDeclaration(fn) && !fn.body && found.length > 1));
    return bodies.every((fn): fn is PlainFunction => fn !== undefined && isPlain(fn)) ? bodies : [];
  }

  /** Whether a name gets another value after the one it is declared with. */
  #isAssigned(declaration: ts.Node): boolean {
    return this.live.references(declaration).all.some(isWritten);
  }

  /** Whether nothing can change what a list or a table holds after it was made. */
  #isSettled(declaration: ts.Node): boolean {
    const { all, complete } = this.live.references(declaration);
    return complete && all.every((reference) => this.#onlyReads(reference));
  }

  #onlyReads(reference: ts.Node): boolean {
    const e = outer(reference);
    const { parent } = e;
    if (isWritten(reference)) return false;
    if (ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent) || ts.isTypeOfExpression(parent) || ts.isForOfStatement(parent)) return true;
    if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === e) {
      const access = outer(parent);
      if (isWritten(parent)) return false;
      const called = ts.isCallExpression(access.parent) && access.parent.expression === access;
      return !called || READS_ONLY.test(memberOf(parent) ?? '');
    }
    if (!ts.isCallExpression(parent) || parent.expression === e) return false;
    if (OF_A_TABLE.test(parent.expression.getText())) return true;
    const index = parent.arguments.indexOf(e as ts.Expression);
    const parameters = this.functions(parent.expression).map((fn) => parametersOf(fn)[index]);
    return parameters.length > 0 && parameters.every((parameter) => parameter !== undefined && ts.isIdentifier(parameter.name) && !parameter.dotDotDotToken && this.#within(() => (this.#isSettled(parameter) ? text('', parameter) : NONE)).complete);
  }

  #within(evaluate: () => Found): Found {
    if (this.#depth > MAX_DEPTH) return NONE;
    this.#depth++;
    try {
      return evaluate();
    } finally {
      this.#depth--;
    }
  }
}

export function parametersOf(fn: ts.SignatureDeclaration): ts.ParameterDeclaration[] {
  return fn.parameters.filter(({ name }) => name.getText() !== 'this');
}

export function nameText(name: ts.Node): string {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) ? name.text : name.getText();
}

export function isPlain(fn: ts.Node): fn is PlainFunction {
  return (ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && fn.body !== undefined;
}

/** What a `const` is made with. */
function constant(declaration: ts.Node): ts.Expression | undefined {
  if (!ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return undefined;
  return ts.isVariableDeclarationList(declaration.parent) && declaration.parent.flags & ts.NodeFlags.Const ? declaration.initializer : undefined;
}

/** Whether something is given a value here: assigned, counted up, deleted, or filled by taking another value apart. */
function isWritten(reference: ts.Node): boolean {
  let e = outer(reference);
  for (;;) {
    const { parent } = e;
    if (ts.isDeleteExpression(parent) || ts.isPostfixUnaryExpression(parent)) return true;
    if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken;
    if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) return parent.initializer === e;
    if (ts.isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      if (parent.left === e && kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment) return true;
      return false;
    }
    const inPattern =
      ts.isArrayLiteralExpression(parent) || ts.isObjectLiteralExpression(parent) || ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent) || ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent);
    if (!inPattern) return false;
    e = parent;
  }
}

function text(value: string, at: ts.Node): Found {
  return { texts: [{ text: value, at }], complete: true };
}

/** Every combination of the parts, in their order. */
function joined(parts: Found[]): Found {
  if (!parts.every(({ complete }) => complete)) return NONE;
  return parts.reduce((before, part) => ({ texts: before.texts.flatMap((a) => part.texts.map((b) => ({ text: a.text + b.text, at: a.at }))), complete: true }));
}

function merged(found: Found[]): Found {
  return { texts: found.flatMap(({ texts }) => texts), complete: found.every(({ complete }) => complete) };
}
