/**
 * The TypeScript program `env-manifest` reads: the repository's own source,
 * and nothing from node_modules. Its type checker is what ties a name to the
 * place that declares it, through imports, re-exports and aliases; no type is
 * ever checked, so it needs no build and no types of the packages in use.
 */
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SOURCE = /\.[cm]?[jt]sx?$/;
/** What a bundler takes and is not code. Anything else that leads nowhere is reported. */
const ASSET = /\.(css|s[ac]ss|less|json|geojson|md|txt|html|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|mp4|webm|wasm|graphql|gql|glsl)([?#].*)?$/i;
const OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  noLib: true,
  types: [],
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  noEmit: true,
};

export interface Source {
  program: ts.Program;
  checker: ts.TypeChecker;
  /** The file a specifier names, when it is code of this repository. */
  resolve(specifier: string, from: ts.SourceFile): ts.SourceFile | undefined;
  /** Imports that name this repository's code and lead to no file: `<specifier> in <file>`. */
  missing: ReadonlySet<string>;
  /** Relative to the repository, with `/`. */
  nameOf(file: ts.SourceFile): string;
}

/** `root` is absolute, and so are `entries`. */
export function loadSource(root: string, entries: readonly string[]): Source {
  const inside = (file: string) => !path.relative(root, file).startsWith('..') && !file.includes('/node_modules/');
  const nameOf = (file: string) => path.relative(root, file).split(path.sep).join('/');

  // Two views of the disk: without node_modules a bare specifier can only be an
  // alias of the tsconfig, so `next/server` costs nothing and finds nothing.
  const own: ts.ModuleResolutionHost = {
    fileExists: (file) => !file.includes('/node_modules/') && ts.sys.fileExists(file),
    directoryExists: (dir) => !dir.includes('/node_modules') && ts.sys.directoryExists(dir),
    readFile: ts.sys.readFile,
    realpath: ts.sys.realpath,
  };

  const optionsOf = memo((config: string): ts.CompilerOptions => {
    const { config: json, error } = ts.readConfigFile(config, ts.sys.readFile);
    if (error) throw new Error(`${nameOf(config)}: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`);
    // Only the options: listing the files would read every directory it includes.
    const host: ts.ParseConfigHost = { ...ts.sys, useCaseSensitiveFileNames: true, readDirectory: () => [] };
    const { paths, baseUrl, pathsBasePath } = ts.parseJsonConfigFileContent(json, host, path.dirname(config), undefined, config).options;
    return { ...OPTIONS, ...(paths && { paths }), ...(baseUrl && { baseUrl }), ...(pathsBasePath !== undefined && { pathsBasePath }) };
  });
  /** The tsconfig files that can hold the aliases of a file here, nearest first. */
  const configsFor = memo((dir: string): string[] => {
    const here = ['tsconfig.json', 'tsconfig.base.json'].map((name) => path.join(dir, name)).filter((file) => existsSync(file));
    return dir === root || path.dirname(dir) === dir ? here : [...here, ...configsFor(path.dirname(dir))];
  });

  const missing = new Set<string>();
  const find = memo((key: string): string | undefined => {
    const [specifier, from] = JSON.parse(key) as [string, string];
    const relative = /^\.{0,2}(\/|$)|^\.{1,2}$/.test(specifier);
    const configs = configsFor(path.dirname(from));
    let aliased = false;
    for (const options of configs.length > 0 ? configs.map(optionsOf) : [OPTIONS]) {
      const found = ts.resolveModuleName(specifier, from, options, own).resolvedModule?.resolvedFileName;
      if (found && inside(found)) return code(found);
      aliased ||= !relative && Object.keys(options.paths ?? {}).some((pattern) => matches(pattern, specifier));
      // A relative path means the same under every tsconfig.
      if (relative) break;
    }
    if (relative || aliased) {
      if (!ASSET.test(specifier)) missing.add(`${specifier} in ${nameOf(from)}`);
      return undefined;
    }
    // A package of this repository that npm linked into node_modules.
    const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
    const linked = linkedPackage(path.dirname(from), name);
    if (!linked || !inside(linked)) return undefined;
    const found = ts.resolveModuleName(specifier, from, OPTIONS, ts.sys).resolvedModule?.resolvedFileName;
    const real = found && ts.sys.realpath ? ts.sys.realpath(found) : found;
    const file = real && inside(real) ? code(real) : undefined;
    if (!file) missing.add(`${specifier} in ${nameOf(from)}`);
    return file;
  });
  const resolveName = (specifier: string, from: string) => find(JSON.stringify([specifier, from]));

  const host = ts.createCompilerHost(OPTIONS, true);
  host.getCurrentDirectory = () => root;
  host.resolveModuleNameLiterals = (literals, from) =>
    literals.map(({ text }) => {
      const file = resolveName(text, from);
      return { resolvedModule: file === undefined ? undefined : { resolvedFileName: file, extension: path.extname(file), isExternalLibraryImport: false } };
    });
  host.resolveTypeReferenceDirectiveReferences = (references) => references.map(() => ({ resolvedTypeReferenceDirective: undefined }));

  // TypeScript follows no `new URL('./worker.ts', import.meta.url)`, and
  // `require('./x')` only in JavaScript. Those files are added and the program is
  // made again, until nothing new turns up.
  let files = [...entries];
  for (;;) {
    const program = ts.createProgram(files, OPTIONS, host);
    const more = program
      .getSourceFiles()
      .filter((file) => !file.isDeclarationFile)
      .flatMap((file) => otherSpecifiers(file).map((specifier) => resolveName(specifier, file.fileName)))
      .filter((file): file is string => file !== undefined && !program.getSourceFile(file));
    if (more.length > 0) {
      files = [...new Set([...files, ...more])];
      continue;
    }
    const resolve = (specifier: string, from: ts.SourceFile) => {
      const file = resolveName(specifier, from.fileName);
      const found = file === undefined ? undefined : program.getSourceFile(file);
      if (file !== undefined && !found) missing.add(`${specifier} in ${nameOf(from.fileName)}`);
      return found;
    };
    return { program, checker: program.getTypeChecker(), resolve, missing, nameOf: (file) => nameOf(file.fileName) };
  }
}

/** The specifier of `new URL('./file.ts', import.meta.url)`, which bundlers follow as they follow an import. */
export function urlSpecifier(node: ts.Node): string | undefined {
  if (!ts.isNewExpression(node) || node.expression.getText() !== 'URL') return undefined;
  const [file, base] = node.arguments ?? [];
  return file && base && ts.isStringLiteral(file) && SOURCE.test(file.text) && base.getText() === 'import.meta.url' ? file.text : undefined;
}

/** The specifier of `require('./x')`. */
export function requireSpecifier(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'require') return undefined;
  const [specifier] = node.arguments;
  return specifier && ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
}

function otherSpecifiers(file: ts.SourceFile): string[] {
  if (!/import\.meta\.url|\brequire\s*\(/.test(file.text)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const specifier = urlSpecifier(node) ?? requireSpecifier(node);
    if (specifier !== undefined) found.push(specifier);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Declarations say nothing about what the code reads; the JavaScript beside them does. */
function code(file: string): string | undefined {
  if (!/\.d\.[cm]?ts$/.test(file)) return SOURCE.test(file) ? file : undefined;
  const beside = ['.js', '.mjs', '.cjs'].map((extension) => file.replace(/\.d\.[cm]?ts$/, extension));
  return beside.find((name) => existsSync(name));
}

/** Where `name` is, when it is a link in a node_modules above `dir`. */
function linkedPackage(dir: string, name: string): string | undefined {
  for (let at = dir; ; at = path.dirname(at)) {
    const place = path.join(at, 'node_modules', name);
    if (existsSync(place)) return lstatSync(place).isSymbolicLink() ? realpathSync(place) : undefined;
    if (path.dirname(at) === at) return undefined;
  }
}

function matches(pattern: string, specifier: string): boolean {
  const [before, after] = pattern.split('*');
  return after === undefined ? pattern === specifier : specifier.startsWith(before!) && specifier.endsWith(after);
}

function memo<T>(make: (key: string) => T): (key: string) => T {
  const known = new Map<string, T>();
  return (key) => {
    if (!known.has(key)) known.set(key, make(key));
    return known.get(key)!;
  };
}
