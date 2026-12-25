/**
 * What a variable's name can be where the code works it out: `read(name)`,
 * `for (const name of NAMES)`, `TABLE[plan]`. It follows constants, parameters
 * to the calls that fill them, lists and object literals, and says so when that
 * does not lead to every name.
 */
import ts from 'typescript';
import { inner, outer, root, type Live } from './env-live.js';

export interface Text {
  text: string;
  /** The literal, whose file is the one that names the variable. */
  at: ts.Node;
  /** The calls it came through as an argument, innermost first. */
  via: readonly ts.CallExpression[];
}

type Item = { node: ts.Expression; via: readonly ts.CallExpression[] } | Value;
type Value = Text | { items: Item[] } | { members: Map<string, Item>; open: boolean };

/** `complete` is false when there can be more than `values`. */
export interface Found<T> {
  values: T[];
  complete: boolean;
}

export type FunctionNode = ts.FunctionLikeDeclaration & { body?: ts.Node };

const NONE: Found<never> = { values: [], complete: false };
const LIST_METHODS = /^(map|forEach|flatMap|filter|some|every|find|findIndex|findLast)$/;
const SAME_ITEMS = /^(filter|slice|sort|toSorted|reverse|toReversed)$/;
/** Deeper than any code names a variable, and an end to code that calls itself. */
const MAX_DEPTH = 40;

export class Values {
  constructor(readonly live: Live) {}

  texts(node: ts.Expression): Found<Text> {
    const { values, complete } = this.#of({ node, via: [] }, 0);
    const texts = values.filter((value): value is Text => 'text' in value);
    return { values: texts, complete: complete && texts.length === values.length };
  }

  /** The functions a call can run, when they are this repository's. */
  functions(callee: ts.Expression): FunctionNode[] {
    const e = inner(callee);
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return [e];
    if (!ts.isIdentifier(e) && !ts.isPropertyAccessExpression(e)) return [];
    return this.live.declarations(e).flatMap((declaration) => {
      const fn = functionOf(declaration, this.live);
      return fn?.body ? [fn] : [];
    });
  }

  /** Every call of a function that counted code makes, and whether those are all. */
  calls(fn: FunctionNode): { calls: Array<ts.CallExpression | ts.NewExpression>; complete: boolean; lists: ts.Expression[] } {
    const calls: Array<ts.CallExpression | ts.NewExpression> = [];
    const lists: ts.Expression[] = [];
    let complete = true;
    const use = (reference: ts.Node) => {
      const e = outer(reference);
      const { parent } = e;
      if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === e) calls.push(parent);
      else {
        const list = listOf(e);
        if (list) lists.push(list);
        // Named to be compared or typed is not called.
        else if (!ts.isTypeOfExpression(parent)) complete = false;
      }
    };
    if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) use(fn);
    // Written where it is used: that was all.
    if (calls.length > 0 || lists.length > 0) return { calls, lists, complete };

    const owner = ownerOf(fn, this.live);
    if (!owner) return { calls, lists, complete: false };
    complete = true;
    if (ts.isMethodDeclaration(owner) || ts.isPropertyAssignment(owner) || ts.isPropertyDeclaration(owner)) {
      for (const access of this.live.members(owner.name.getText())) {
        if (this.live.declarations(access).includes(owner)) use(access);
      }
    } else {
      for (const reference of this.live.references(owner)) use(reference);
    }
    return { calls, lists, complete: complete && calls.length + lists.length > 0 };
  }

  // ─── Evaluation ───────────────────────────────────────────────────────────

  #all(items: Item[], depth: number): Found<Value> {
    const found = items.map((item) => this.#of(item, depth + 1));
    return { values: found.flatMap(({ values }) => values), complete: found.every(({ complete }) => complete) };
  }

  #of(item: Item, depth: number): Found<Value> {
    if (!('node' in item)) return { values: [item], complete: true };
    if (depth > MAX_DEPTH) return NONE;
    const { via } = item;
    const node = inner(item.node);
    const next = (e: ts.Expression): Item => ({ node: e, via });

    if (ts.isStringLiteralLike(node)) return { values: [{ text: node.text, at: node, via }], complete: true };
    if (ts.isTemplateExpression(node)) {
      const parts: Found<Text>[] = [text(node.head.text, node, via)];
      for (const span of node.templateSpans) parts.push(this.#texts(next(span.expression), depth), text(span.literal.text, node, via));
      return joined(parts);
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (kind === ts.SyntaxKind.PlusToken) return joined([this.#texts(next(node.left), depth), this.#texts(next(node.right), depth)]);
      if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) return this.#all([next(node.left), next(node.right)], depth);
      return NONE;
    }
    if (ts.isConditionalExpression(node)) return this.#all([next(node.whenTrue), next(node.whenFalse)], depth);
    if (ts.isArrayLiteralExpression(node)) {
      const items: Item[] = [];
      let complete = true;
      for (const element of node.elements) {
        if (!ts.isSpreadElement(element)) items.push(next(element));
        else {
          const spread = this.#items(next(element.expression), depth);
          items.push(...spread.values);
          complete &&= spread.complete;
        }
      }
      return { values: [{ items }], complete };
    }
    if (ts.isObjectLiteralExpression(node)) {
      const members = new Map<string, Item>();
      let open = false;
      for (const property of node.properties) {
        const name = property.name && !ts.isComputedPropertyName(property.name) ? nameText(property.name) : undefined;
        if (name !== undefined && ts.isPropertyAssignment(property)) members.set(name, next(property.initializer));
        else if (name !== undefined && ts.isShorthandPropertyAssignment(property)) members.set(name, next(property.name));
        else open = true;
      }
      return { values: [{ members, open }], complete: true };
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return this.#member(node, via, depth);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return this.#call(node, via, depth);
    if (ts.isIdentifier(node)) {
      const declarations = this.live.declarations(node);
      if (declarations.length === 0) return NONE;
      return merged(declarations.map((declaration) => this.#declared(declaration, via, depth + 1)));
    }
    return NONE;
  }

  #texts(item: Item, depth: number): Found<Text> {
    const { values, complete } = this.#of(item, depth + 1);
    const texts = values.filter((value): value is Text => 'text' in value);
    return { values: texts, complete: complete && texts.length === values.length };
  }

  /** The items of every list an expression can be. */
  #items(item: Item, depth: number): Found<Item> {
    const { values, complete } = this.#of(item, depth + 1);
    const lists = values.filter((value): value is { items: Item[] } => 'items' in value);
    return { values: lists.flatMap(({ items }) => items), complete: complete && lists.length === values.length };
  }

  #member(node: ts.PropertyAccessExpression | ts.ElementAccessExpression, via: Text['via'], depth: number): Found<Value> {
    // A member of a namespace import, or of an enum.
    if (ts.isPropertyAccessExpression(node)) {
      const [declaration] = this.live.declarations(node);
      if (declaration && (ts.isVariableDeclaration(declaration) || ts.isEnumMember(declaration))) return this.#declared(declaration, via, depth + 1);
    }
    const objects = this.#of({ node: node.expression, via }, depth + 1);
    const names = ts.isPropertyAccessExpression(node) ? text(node.name.text, node, via) : this.#texts({ node: node.argumentExpression, via }, depth);
    return this.#pick(objects, names.complete ? names.values.map((name) => name.text) : undefined, depth);
  }

  /** What `names` select from `objects`; without names, whatever is in there. */
  #pick(objects: Found<Value>, names: string[] | undefined, depth: number): Found<Value> {
    let { complete } = objects;
    const items: Item[] = [];
    for (const object of objects.values) {
      if ('items' in object) items.push(...object.items);
      else if ('members' in object) {
        for (const name of names ?? object.members.keys()) {
          const member = object.members.get(name);
          if (member) items.push(member);
          else if (object.open) complete = false;
        }
        if (!names && object.open) complete = false;
      } else complete = false;
    }
    const found = this.#all(items, depth);
    return { values: found.values, complete: complete && found.complete };
  }

  #call(node: ts.CallExpression | ts.NewExpression, via: Text['via'], depth: number): Found<Value> {
    const [first] = node.arguments ?? [];
    const callee = node.expression.getText();
    if (first && /^(Object\.freeze|Array\.from|Set)$/.test(callee)) return this.#of({ node: first, via }, depth + 1);
    if (first && /^Object\.(keys|values|entries)$/.test(callee)) {
      const { values, complete } = this.#of({ node: first, via }, depth + 1);
      const items: Item[] = [];
      let known = complete;
      for (const value of values) {
        if (!('members' in value) || value.open) known = false;
        if (!('members' in value)) continue;
        for (const [name, member] of value.members) {
          const key: Text = { text: name, at: first, via };
          items.push(callee === 'Object.keys' ? key : callee === 'Object.values' ? member : { items: [key, member] });
        }
      }
      return { values: [{ items }], complete: known };
    }
    if (ts.isPropertyAccessExpression(node.expression) && SAME_ITEMS.test(node.expression.name.text)) return this.#of({ node: node.expression.expression, via }, depth + 1);
    if (!ts.isCallExpression(node)) return NONE;
    const functions = this.functions(node.expression);
    if (functions.length === 0) return NONE;
    return merged(
      functions.map((fn) => {
        const results = returned(fn);
        return results.length > 0 ? this.#all(results.map((e) => ({ node: e, via })), depth) : NONE;
      }),
    );
  }

  #declared(declaration: ts.Node, via: Text['via'], depth: number): Found<Value> {
    if (ts.isVariableDeclaration(declaration)) {
      const list = declaration.parent;
      if (ts.isVariableDeclarationList(list) && ts.isForOfStatement(list.parent)) return this.#each(list.parent.expression, via, depth);
      // A `let` can hold something else by the time it is read.
      const constant = ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0;
      return constant && declaration.initializer ? this.#of({ node: declaration.initializer, via }, depth + 1) : NONE;
    }
    if (ts.isEnumMember(declaration) || ts.isPropertyAssignment(declaration)) {
      return declaration.initializer ? this.#of({ node: declaration.initializer, via }, depth + 1) : NONE;
    }
    if (ts.isExportAssignment(declaration)) return this.#of({ node: declaration.expression, via }, depth + 1);
    if (ts.isParameter(declaration)) return this.#argument(declaration, via, depth);
    if (ts.isBindingElement(declaration) && !declaration.dotDotDotToken) {
      const pattern = declaration.parent;
      const whole = this.#declared(pattern.parent, via, depth + 1);
      if (ts.isArrayBindingPattern(pattern)) {
        const index = pattern.elements.indexOf(declaration);
        const items = whole.values.flatMap((value) => ('items' in value && value.items[index] ? [value.items[index]] : []));
        const found = this.#all(items, depth);
        return { values: found.values, complete: found.complete && whole.complete && items.length === whole.values.length };
      }
      return this.#pick(whole, [nameText(declaration.propertyName ?? declaration.name)], depth);
    }
    return NONE;
  }

  /** What a list holds, item by item. */
  #each(list: ts.Expression, via: Text['via'], depth: number): Found<Value> {
    const items = this.#items({ node: list, via }, depth);
    const found = this.#all(items.values, depth);
    return { values: found.values, complete: items.complete && found.complete };
  }

  /** What the calls of a function give one of its parameters. */
  #argument(parameter: ts.ParameterDeclaration, via: Text['via'], depth: number): Found<Value> {
    const fn = parameter.parent as FunctionNode;
    if (parameter.dotDotDotToken) return NONE;
    const index = fn.parameters.filter(({ name }) => name.getText() !== 'this').indexOf(parameter);
    const { calls, lists, complete } = this.calls(fn);
    const found: Found<Value>[] = [{ values: [], complete }];
    for (const call of calls) {
      const given = (call.arguments ?? []).slice(0, index + 1);
      const argument = given[index];
      if (given.some(ts.isSpreadElement)) found.push(NONE);
      else if (argument) found.push(this.#of({ node: argument, via: ts.isCallExpression(call) ? [...via, call] : via }, depth + 1));
      else if (parameter.initializer) found.push(this.#of({ node: parameter.initializer, via }, depth + 1));
    }
    for (const list of lists) found.push(index === 0 ? this.#each(list, via, depth) : NONE);
    return merged(found);
  }
}

/** The function a declaration stands for: itself, or the one a constant holds, bare or handed to a package's wrapper such as `cache(…)`. */
export function functionOf(declaration: ts.Node, live: Live): FunctionNode | undefined {
  if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
  const value =
    ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration) || ts.isPropertyDeclaration(declaration)
      ? declaration.initializer
      : ts.isExportAssignment(declaration)
        ? declaration.expression
        : undefined;
  if (!value) return undefined;
  const e = inner(value);
  if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e;
  if (!ts.isCallExpression(e) || !live.external(root(e.expression))) return undefined;
  const wrapped = e.arguments.map((argument) => inner(argument)).filter((argument) => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument));
  return wrapped.length === 1 ? wrapped[0] : undefined;
}

/** The declaration whose name calls a function: the other way round from `functionOf`. */
function ownerOf(fn: FunctionNode, live: Live): ts.Node | undefined {
  if (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) return fn;
  const around = outer(fn).parent;
  const owner = ts.isCallExpression(around) ? outer(around).parent : around;
  return functionOf(owner, live) === fn ? owner : undefined;
}

/** The list whose items a function gets: `names` of `names.map(fn)`. */
function listOf(argument: ts.Node): ts.Expression | undefined {
  const call = argument.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== argument || !ts.isPropertyAccessExpression(call.expression)) return undefined;
  return LIST_METHODS.test(call.expression.name.text) ? call.expression.expression : undefined;
}

/** Everything a function returns, without what the functions inside it return. */
export function returned(fn: FunctionNode): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body as ts.Expression];
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return found;
}

export function nameText(name: ts.Node): string {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) ? name.text : name.getText();
}

function text(value: string, at: ts.Node, via: Text['via']): Found<Text> {
  return { values: [{ text: value, at, via }], complete: true };
}

/** Every combination of the parts, in their order. */
function joined(parts: Found<Text>[]): Found<Text> {
  if (!parts.every(({ complete }) => complete)) return NONE;
  return parts.reduce((before, part) => ({
    values: before.values.flatMap((a) => part.values.map((b) => ({ text: a.text + b.text, at: a.at, via: a.via.length > 0 ? a.via : b.via }))),
    complete: true,
  }));
}

function merged(found: Found<Value>[]): Found<Value> {
  return { values: found.flatMap(({ values }) => values), complete: found.every(({ complete }) => complete) };
}
