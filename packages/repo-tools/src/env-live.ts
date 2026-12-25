/**
 * The code an app can reach from its entry files, statement by statement.
 *
 * Following imports alone would be too coarse: `index.ts` of a shared package
 * re-exports everything, so each app that takes one function from it would seem
 * to read every variable of the package. So a function counts only when code
 * that counts names it, and what a module does while it loads always counts.
 *
 * Where it cannot tell, it counts too much rather than too little.
 */
import ts from 'typescript';
import { urlSpecifier, type Source } from './env-program.js';

/** Where a name imported from outside the repository comes from. */
export interface External {
  module: string;
  /** `default`, `*` for the whole module, or the export's name. */
  name: string;
}

/** A reference: the identifier, or `ns.name` for a member of a namespace import. */
export type Reference = ts.Identifier | ts.PropertyAccessExpression;

/**
 * An object that leads to the environment: `global` has the host (`globalThis`),
 * `host` has the environment (`process`, `import.meta`), and `env` is it.
 */
export type Kind = 'global' | 'host' | 'env';

const GLOBAL = /^(globalThis|global|window|self)$/;
const PROCESS = /^(node:)?process$/;

export class Live {
  readonly loaded = new Set<ts.SourceFile>();
  /** Where counted code first gets hold of an object that leads to the environment. What it does with it is for env-reads.ts. */
  readonly sources = new Map<ts.Node, Kind>();
  /** What counted code loads and nobody here can follow, with the reason. */
  readonly blind = new Map<ts.Node, string>();
  /** Imports that lead nowhere, and those the configuration says not to follow. */
  readonly imports: Array<{ file: ts.SourceFile; specifier: string; lost?: string }> = [];
  readonly #references = new Map<ts.Node, Set<Reference>>();
  /** Declarations somebody can use without naming them: what a module exports, when all of it is taken at once. */
  readonly #taken = new Set<ts.Node>();
  /** How far a node has been counted: what runs as the module loads, or all of it. */
  readonly #counted = new Map<ts.Node, 'loading' | 'all'>();
  readonly #exports = new Map<ts.Symbol, Map<string, ts.Symbol>>();
  readonly #queue: Array<() => void> = [];

  /** `exportsAreUsed`: whether the framework itself calls what an entry exports. */
  constructor(
    readonly source: Source,
    entries: readonly ts.SourceFile[],
    exportsAreUsed: boolean,
  ) {
    for (const file of entries) this.#use(file, exportsAreUsed);
    // A queue rather than recursion: a chain of modules can be longer than the stack.
    for (let next = this.#queue.pop(); next; next = this.#queue.pop()) next();
  }

  /** Where counted code refers to what `declaration` declares; `complete` is false when it can be reached without a reference. */
  references(declaration: ts.Node): { all: Reference[]; complete: boolean } {
    return { all: [...(this.#references.get(declaration) ?? [])], complete: !this.#taken.has(declaration) };
  }

  /** What an identifier, a property name or `ns.name` stands for: its declarations in this repository. */
  declarations(node: ts.Node): ts.Node[] {
    return this.#declared(this.#symbol(node));
  }

  external(id: ts.Node): External | undefined {
    if (!ts.isIdentifier(id)) return undefined;
    for (let at: ts.Node | undefined = this.source.checker.getSymbolAtLocation(id)?.declarations?.[0]; at; at = at.parent) {
      if (ts.isImportDeclaration(at) || ts.isImportEqualsDeclaration(at)) return this.#importedName(at, id);
      if (ts.isVariableDeclaration(at) && at.initializer) {
        const value = inner(at.initializer);
        const call = ts.isAwaitExpression(value) ? inner(value.expression) : value;
        const specifier = ts.isCallExpression(call) && (isRequire(call) || isImport(call)) ? call.arguments[0] : undefined;
        if (!specifier || !ts.isStringLiteral(specifier) || this.source.target(specifier.text, at.getSourceFile()).file) return undefined;
        if (ts.isIdentifier(at.name)) return { module: specifier.text, name: '*' };
        const element = at.name.elements.find((e) => ts.isBindingElement(e) && e.name.getText() === id.text) as ts.BindingElement | undefined;
        return { module: specifier.text, name: (element?.propertyName ?? id).getText() };
      }
      if (ts.isStatement(at)) return undefined;
    }
    return undefined;
  }

  #importedName(at: ts.ImportDeclaration | ts.ImportEqualsDeclaration, id: ts.Identifier): External | undefined {
    const specifier = ts.isImportDeclaration(at) ? at.moduleSpecifier : ts.isExternalModuleReference(at.moduleReference) ? at.moduleReference.expression : undefined;
    if (!specifier || !ts.isStringLiteral(specifier) || this.source.target(specifier.text, at.getSourceFile()).file) return undefined;
    const module = specifier.text;
    if (ts.isImportEqualsDeclaration(at) || at.importClause?.name?.text === id.text) return { module, name: 'default' };
    const bindings = at.importClause?.namedBindings;
    if (!bindings || ts.isNamespaceImport(bindings)) return { module, name: '*' };
    const element = bindings.elements.find(({ name }) => name.text === id.text);
    return { module, name: (element?.propertyName ?? id).text };
  }

  /** What a name that nothing here declares leads to. `declare const process` declares nothing. */
  #globalKind(id: ts.Identifier): Kind | undefined {
    if (id.text !== 'process' && !GLOBAL.test(id.text)) return undefined;
    if (this.declarations(id).some((declaration) => !isAmbient(declaration))) return undefined;
    return id.text === 'process' ? 'host' : 'global';
  }

  #kindOf(node: ts.Node): Kind | undefined {
    if (ts.isMetaProperty(node)) return node.keywordToken === ts.SyntaxKind.ImportKeyword ? 'host' : undefined;
    if (ts.isIdentifier(node)) {
      const external = this.external(node);
      if (external && PROCESS.test(external.module)) return external.name === 'env' ? 'env' : /^(default|\*)$/.test(external.name) ? 'host' : undefined;
      return external ? undefined : this.#globalKind(node);
    }
    if (ts.isCallExpression(node)) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier) && PROCESS.test(specifier.text) && (isRequire(node) || isImport(node))) return 'host';
      // Vite's own way to read them in its configuration.
      const external = this.external(root(node.expression));
      return external?.module === 'vite' && (external.name === 'loadEnv' || memberOf(inner(node.expression)) === 'loadEnv') ? 'env' : undefined;
    }
    // `<anything>.process.env`: a cast or a copy can hide what it is.
    const holder = outer(node).parent;
    return memberOf(node) === 'process' && holder && memberOf(holder) === 'env' && (holder as ts.PropertyAccessExpression).expression === outer(node) ? 'host' : undefined;
  }

  // ─── Counting ─────────────────────────────────────────────────────────────

  /** A module something takes whole: an entry, or the target of `import()`. */
  #use(file: ts.SourceFile, taken = true): void {
    this.#load(file);
    const module = this.source.checker.getSymbolAtLocation(file);
    if (module) this.#useExports(module, taken);
  }

  #useExports(module: ts.Symbol, taken = true): void {
    for (const symbol of this.#exportsOf(module).values()) {
      this.#countSymbol(symbol);
      if (taken) for (const declaration of this.#declared(symbol)) this.#taken.add(declaration);
    }
  }

  /** Goes where an import leads: into the whole module, or only into what runs as it loads. */
  #go(specifier: ts.StringLiteralLike, whole: boolean): void {
    const from = specifier.getSourceFile();
    const { file, lost, accepted } = this.source.target(specifier.text, from);
    if (accepted) this.imports.push({ file: from, specifier: specifier.text });
    else if (lost || (file?.isDeclarationFile && this.#declaresValues(file))) this.imports.push({ file: from, specifier: specifier.text, lost: lost ?? 'there are only its types' });
    else if (file && !file.isDeclarationFile) whole ? this.#use(file) : this.#load(file);
  }

  #declaresValues(file: ts.SourceFile): boolean {
    const module = this.source.checker.getSymbolAtLocation(file);
    return module !== undefined && [...this.#exportsOf(module).values()].some(({ flags }) => (flags & ts.SymbolFlags.Value) !== 0);
  }

  #load(file: ts.SourceFile): void {
    if (this.loaded.has(file)) return;
    this.loaded.add(file);
    this.#queue.push(() => {
      for (const statement of file.statements) this.#loadStatement(statement);
    });
  }

  #loadStatement(statement: ts.Statement): void {
    if (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) {
      const { moduleSpecifier } = statement;
      if (!moduleSpecifier || !ts.isStringLiteral(moduleSpecifier) || this.#isErased(statement)) return;
      if (ts.isExportDeclaration(statement) && PROCESS.test(moduleSpecifier.text)) this.blind.set(statement, 'it exports `process` again');
      this.#go(moduleSpecifier, false);
      return;
    }
    if (ts.isImportEqualsDeclaration(statement)) {
      const { moduleReference: reference } = statement;
      if (!statement.isTypeOnly && ts.isExternalModuleReference(reference) && ts.isStringLiteral(reference.expression)) this.#go(reference.expression, true);
      return;
    }
    // These do nothing until something names them.
    if (ts.isFunctionDeclaration(statement)) return;
    // `const server = listen(() => …)` is there for what it does, unless it is exported for somebody to use.
    const kept = ts.isVariableStatement(statement) && (ts.getModifiers(statement) !== undefined || !statement.declarationList.declarations.some(({ initializer }) => initializer && ts.isCallExpression(inner(initializer))));
    const declares = kept || ts.isClassDeclaration(statement) || ts.isExportAssignment(statement);
    this.#count(statement, declares ? 'loading' : 'all');
  }

  /** An import of types only, which no compiler keeps. */
  #isErased(statement: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
    if (ts.isExportDeclaration(statement)) {
      const { exportClause } = statement;
      return statement.isTypeOnly || (!!exportClause && ts.isNamedExports(exportClause) && exportClause.elements.length > 0 && exportClause.elements.every((e) => this.#isType(e, e.name)));
    }
    const { importClause } = statement;
    if (!importClause) return false;
    if (importClause.isTypeOnly) return true;
    const { name, namedBindings } = importClause;
    if (name || !namedBindings || ts.isNamespaceImport(namedBindings)) return false;
    return namedBindings.elements.length > 0 && namedBindings.elements.every((e) => this.#isType(e, e.name));
  }

  #isType(specifier: ts.ImportSpecifier | ts.ExportSpecifier, name: ts.Node): boolean {
    if (specifier.isTypeOnly) return true;
    const symbol = this.#symbol(name);
    return symbol !== undefined && (symbol.declarations?.length ?? 0) > 0 && !(symbol.flags & ts.SymbolFlags.Value);
  }

  #count(node: ts.Node, extent: 'loading' | 'all'): void {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    const before = this.#counted.get(node);
    if (before === 'all' || before === extent) return;
    if (extent === 'loading' && this.#runsLater(node)) return;
    this.#counted.set(node, extent);

    if (ts.isIdentifier(node) && !isReference(node)) return;
    const kind = this.#kindOf(node);
    if (kind) this.sources.set(node, kind);
    if (ts.isIdentifier(node)) {
      this.#refer(node);
      return;
    }
    if (ts.isCallExpression(node)) this.#countImport(node);
    const url = urlSpecifier(node);
    if (url) this.#go(url, true);

    ts.forEachChild(node, (child) => this.#count(child, extent));
  }

  /** `import('./x')` and `require('./x')`, and the calls a bundler turns into many of them. */
  #countImport(call: ts.CallExpression): void {
    if (/^(import\.meta\.glob(Eager)?|require\.context)$/.test(call.expression.getText())) this.blind.set(call, CHOSEN);
    if (!isImport(call) && !isRequire(call)) return;
    const [specifier] = call.arguments;
    if (specifier && ts.isStringLiteralLike(specifier)) this.#go(specifier, true);
    else if (!specifier || !/\.(json|css)`$/.test(specifier.getText())) this.blind.set(call, CHOSEN);
  }

  /** A function a module makes as it loads, and does not call. */
  #runsLater(node: ts.Node): boolean {
    // A field gets its value when an object is made.
    if (ts.isPropertyDeclaration(node)) return !node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword);
    if (!ts.isFunctionLike(node)) return false;
    if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return true;
    const e = outer(node);
    if (!ts.isCallExpression(e.parent) && !ts.isNewExpression(e.parent)) return true;
    // `list.map(() => …)` and a function of ours may call it at once. What a
    // package does with one (`memo`, `defineSomething`) waits for its result to be used.
    return e.parent.expression !== e && this.external(root(e.parent.expression)) !== undefined;
  }

  #refer(id: ts.Identifier): void {
    const symbol = this.#symbol(id);
    if (!symbol) return;
    if (symbol.flags & ts.SymbolFlags.ValueModule) {
      const { parent } = id;
      const member = ts.isPropertyAccessExpression(parent) && parent.expression === id ? this.#exportsOf(symbol).get(parent.name.text) : undefined;
      if (member) this.#countSymbol(member, parent as ts.PropertyAccessExpression);
      else this.#useExports(symbol);
      return;
    }
    this.#countSymbol(symbol, id);
  }

  #countSymbol(symbol: ts.Symbol, reference?: Reference): void {
    for (const declaration of this.#declared(symbol)) {
      if (reference) {
        const references = this.#references.get(declaration) ?? new Set();
        this.#references.set(declaration, references.add(reference));
      }
      if (ts.isSourceFile(declaration)) {
        this.#use(declaration);
        continue;
      }
      const statement = moduleStatement(declaration);
      if (!statement) continue;
      this.#load(declaration.getSourceFile());
      this.#queue.push(() => this.#count(statement, 'all'));
    }
  }

  // ─── Names ────────────────────────────────────────────────────────────────

  #symbol(node: ts.Node): ts.Symbol | undefined {
    const { checker } = this.source;
    const place = ts.isPropertyAccessExpression(node) ? node.name : node;
    const symbol = ts.isShorthandPropertyAssignment(place.parent) && place.parent.name === place ? checker.getShorthandAssignmentValueSymbol(place.parent) : checker.getSymbolAtLocation(place);
    return this.#followed(symbol);
  }

  #followed(symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? this.source.checker.getAliasedSymbol(symbol) : symbol;
  }

  #exportsOf(module: ts.Symbol): Map<string, ts.Symbol> {
    let exports = this.#exports.get(module);
    if (!exports) {
      exports = new Map(this.source.checker.getExportsOfModule(module).map((symbol) => [symbol.name, this.#followed(symbol)!]));
      this.#exports.set(module, exports);
    }
    return exports;
  }

  #declared(symbol: ts.Symbol | undefined, depth = 0): ts.Node[] {
    return (symbol?.declarations ?? []).flatMap((declaration) => {
      if (declaration.getSourceFile().isDeclarationFile) return [];
      // `module.exports = { name }` and `exports.name = name`: what the value is.
      let value: ts.Symbol | undefined;
      if (ts.isShorthandPropertyAssignment(declaration)) value = this.#symbol(declaration.name);
      else if (ts.isPropertyAssignment(declaration) && ts.isIdentifier(declaration.initializer)) value = this.#symbol(declaration.initializer);
      else if (ts.isBinaryExpression(declaration) && ts.isIdentifier(declaration.right)) value = this.#symbol(declaration.right);
      const declared = value && value !== symbol && depth < 5 ? this.#declared(value, depth + 1) : [];
      return declared.length > 0 ? declared : [declaration];
    });
  }
}

const CHOSEN = 'the module is chosen while the code runs, so its reads are unknown';

/** The name in `x.name` and `x['name']`. */
export function memberOf(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
}

/** Whether it only says what is there, as `declare const process: …` does. */
function isAmbient(declaration: ts.Node): boolean {
  return ts.findAncestor(declaration, (at) => ts.canHaveModifiers(at) && !!ts.getModifiers(at)?.some(({ kind }) => kind === ts.SyntaxKind.DeclareKeyword)) !== undefined;
}

/** The expression with the parentheses, casts and `!` around it. */
export function outer(node: ts.Node): ts.Node {
  let at = node;
  while (ts.isParenthesizedExpression(at.parent) || ts.isAsExpression(at.parent) || ts.isSatisfiesExpression(at.parent) || ts.isNonNullExpression(at.parent) || ts.isTypeAssertionExpression(at.parent)) {
    at = at.parent;
  }
  return at;
}

/** The expression without them. */
export function inner(expression: ts.Expression): ts.Expression {
  let at = expression;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertionExpression(at)) {
    at = at.expression;
  }
  return at;
}

/** The leftmost name of a chain: `z` of `z.string().min(1)`. */
export function root(expression: ts.Expression): ts.Expression {
  const e = inner(expression);
  return ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e) ? root(e.expression) : e;
}

function isImport(call: ts.CallExpression): boolean {
  return call.expression.kind === ts.SyntaxKind.ImportKeyword;
}

function isRequire(call: ts.CallExpression): boolean {
  return ts.isIdentifier(call.expression) && call.expression.text === 'require' && call.arguments.length === 1;
}

/** Whether an identifier refers to something, rather than naming a member or what it declares. */
function isReference(id: ts.Identifier): boolean {
  const { parent } = id;
  if (ts.isShorthandPropertyAssignment(parent)) return true;
  if ((parent as { name?: ts.Node }).name === id || (parent as { propertyName?: ts.Node }).propertyName === id) return false;
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
  // `<div>`, not `<Card>`.
  return !((ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) && /^[a-z]/.test(id.text));
}

/** The statement of its module that declares this, or nothing for what a function declares inside itself. */
function moduleStatement(declaration: ts.Node): ts.Statement | undefined {
  let at = declaration;
  while (at.parent && !ts.isSourceFile(at.parent)) {
    at = at.parent;
    // A parameter or a local belongs to code that is counted with its statement.
    if (ts.isFunctionLike(at) || ts.isBlock(at) || ts.isClassStaticBlockDeclaration(at)) return undefined;
  }
  return at as ts.Statement;
}
