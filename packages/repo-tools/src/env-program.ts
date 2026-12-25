/**
 * The TypeScript program `env-manifest` reads: the repository's own source,
 * and nothing from node_modules. Its type checker is what ties a name to the
 * place that declares it, through imports, re-exports and aliases; no type is
 * ever checked, so it needs no build and no types of the packages in use.
 */
import { existsSync, lstatSync, readdirSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import { readJson } from './workspace.js';

const SOURCE = /\.[cm]?[jt]sx?$/;
const DECLARATIONS = /\.d\.[cm]?ts$/;
/** What a bundler takes and is not code. Anything else that leads nowhere is reported. */
const ASSET = /\.(css|s[ac]ss|less|json|geojson|md|txt|html|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|mp4|webm|wasm|graphql|gql|glsl)([?#].*)?$/i;
/** What a framework puts in place of a package nobody installs. */
const PROVIDED = /^((server|client)-only|virtual:.*)$/;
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

/** Where an import leads. Nothing at all: to a package, or to what is not code. */
export interface Target {
  /** Code of this repository; declarations only when there is nothing beside them. */
  file?: ts.SourceFile;
  /** It should lead to code of this repository, and does not: why. */
  lost?: string;
  /** The configuration says not to follow it. */
  accepted?: true;
}

export interface Source {
  program: ts.Program;
  checker: ts.TypeChecker;
  target(specifier: string, from: ts.SourceFile): Target;
  /** Relative to the repository, with `/`. */
  nameOf(file: ts.SourceFile): string;
}

/** `root` is absolute, and so are `entries`. `accepted` says which imports, of which file, are not followed. */
export function loadSource(root: string, entries: readonly string[], accepted: (file: string, specifier: string) => boolean): Source {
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

  const jsonOf = memo((config: string): Record<string, unknown> => {
    const { config: json, error } = ts.readConfigFile(config, ts.sys.readFile);
    if (error) throw new Error(`${nameOf(config)}: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`);
    return json as Record<string, unknown>;
  });
  const optionsOf = memo((config: string): ts.CompilerOptions => {
    // Only the options: listing the files would read every directory it includes.
    const host: ts.ParseConfigHost = { ...ts.sys, useCaseSensitiveFileNames: true, readDirectory: () => [] };
    const { paths, baseUrl, pathsBasePath } = ts.parseJsonConfigFileContent(jsonOf(config), host, path.dirname(config), undefined, config).options;
    return { ...OPTIONS, ...(paths && { paths }), ...(baseUrl && { baseUrl }), ...(pathsBasePath !== undefined && { pathsBasePath }) };
  });
  /** What a tsconfig refers to beside it, such as Vite's tsconfig.app.json. */
  const partsOf = (config: string): string[] => {
    const { references } = jsonOf(config);
    const files = (Array.isArray(references) ? references : []).map((reference: { path?: unknown }) => path.resolve(path.dirname(config), String(reference.path)));
    return files.filter((file) => file.endsWith('.json') && path.dirname(file) === path.dirname(config) && existsSync(file));
  };
  /** The files that can hold the aliases of a file here, nearest first. */
  const configsFor = memo((dir: string): string[] => {
    const here = ['tsconfig.json', 'tsconfig.base.json', 'jsconfig.json'].map((name) => path.join(dir, name)).filter((file) => existsSync(file));
    const all = here.flatMap((file) => [file, ...partsOf(file)]);
    return dir === root || path.dirname(dir) === dir ? all : [...all, ...configsFor(path.dirname(dir))];
  });

  type Found = { file?: string; lost?: string; accepted?: true };
  const find = memo((key: string): Found => {
    const [specifier, from] = JSON.parse(key) as [string, string];
    if (accepted(nameOf(from), specifier)) return { accepted: true };
    if (ASSET.test(specifier)) return {};
    const relative = /^\.{0,2}(\/|$)|^\.{1,2}$/.test(specifier);
    const configs = configsFor(path.dirname(from));
    let aliased = false;
    for (const options of configs.length > 0 ? configs.map(optionsOf) : [OPTIONS]) {
      const found = ts.resolveModuleName(specifier, from, options, own).resolvedModule?.resolvedFileName;
      if (found && inside(found)) return relative ? code(found) : unconditional(specifier, from, found, options, own);
      aliased ||= !relative && Object.keys(options.paths ?? {}).some((pattern) => matches(pattern, specifier));
      // A relative path means the same under every tsconfig.
      if (relative) break;
    }
    if (relative || aliased) return { lost: 'there is no such code' };
    // A package of this repository that npm linked into node_modules.
    const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
    const linked = linkedPackage(path.dirname(from), name);
    if (linked && inside(linked)) {
      const found = ts.resolveModuleName(specifier, from, OPTIONS, ts.sys).resolvedModule?.resolvedFileName;
      const real = found && ts.sys.realpath ? ts.sys.realpath(found) : found;
      return real && inside(real) ? unconditional(specifier, from, real, OPTIONS, ts.sys) : { lost: 'the package has no such code before it is built' };
    }
    // It is asked for, and its code is in reach: to call it a stranger's would lose what it reads.
    if (linked === undefined && ownPackages(root).includes(name)) return { lost: 'it is a package of this repository, and it is not installed' };
    return isPackage(name, path.dirname(from)) ? {} : { lost: 'it is no file here, and no package that is installed or that a package.json asks for' };
  });

  /** `found`, unless the package's `exports` lead somewhere else under a condition: which of them holds is for the bundler to say. */
  function unconditional(specifier: string, from: string, found: string, options: ts.CompilerOptions, host: ts.ModuleResolutionHost): Found {
    const real = (file: string | undefined) => file && (ts.sys.realpath?.(file) ?? file);
    for (const condition of conditionsOf(nearest('package.json', path.dirname(found)))) {
      const other = ts.resolveModuleName(specifier, from, { ...options, customConditions: [condition] }, host).resolvedModule?.resolvedFileName;
      if (real(other) !== real(found)) return { lost: `the package gives other code under the condition "${condition}"` };
    }
    return code(found);
  }
  const nearest = (name: string, dir: string): string | undefined => {
    const file = path.join(dir, name);
    return existsSync(file) ? file : dir === root || path.dirname(dir) === dir ? undefined : nearest(name, path.dirname(dir));
  };
  const packageOf = memo((file: string) => readJson(file) as Record<string, unknown>);
  const conditionsOf = (file: string | undefined): string[] => {
    const names = new Set<string>();
    const visit = (value: unknown) => {
      if (typeof value !== 'object' || value === null) return;
      for (const [key, inside] of Object.entries(value)) {
        if (!/^([.#]|\d+$)|^(types|import|default)$/.test(key)) names.add(key);
        visit(inside);
      }
    };
    if (file) for (const key of ['exports', 'imports']) visit(packageOf(file)[key]);
    return [...names];
  };
  /** Whether `name` is a package that is installed, or that a package.json above `dir` asks for. */
  const isPackage = (name: string, dir: string): boolean => {
    if (isBuiltin(name) || name.startsWith('node:') || PROVIDED.test(name)) return true;
    for (let at = dir; ; at = path.dirname(at)) {
      if (existsSync(path.join(at, 'node_modules', name))) return true;
      const file = path.join(at, 'package.json');
      if (existsSync(file) && ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some((key) => Object.hasOwn((packageOf(file)[key] as object | undefined) ?? {}, name))) return true;
      if (at === root || path.dirname(at) === at) return false;
    }
  };
  const lookUp = (specifier: string, from: string) => find(JSON.stringify([specifier, from]));

  const host = ts.createCompilerHost(OPTIONS, true);
  host.getCurrentDirectory = () => root;
  host.resolveModuleNameLiterals = (literals, from) =>
    literals.map(({ text }) => {
      const { file } = lookUp(text, from);
      return { resolvedModule: file === undefined ? undefined : { resolvedFileName: file, extension: DECLARATIONS.exec(file)?.[0] ?? path.extname(file), isExternalLibraryImport: false } };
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
      .flatMap((file) => otherSpecifiers(file).map((specifier) => lookUp(specifier, file.fileName).file))
      .filter((file): file is string => file !== undefined && !program.getSourceFile(file));
    if (more.length > 0) {
      files = [...new Set([...files, ...more])];
      continue;
    }
    const target = (specifier: string, from: ts.SourceFile): Target => {
      const { file, ...rest } = lookUp(specifier, from.fileName);
      const found = file === undefined ? undefined : program.getSourceFile(file);
      return { ...rest, ...(found ? { file: found } : file !== undefined && { lost: 'TypeScript did not load it' }) };
    };
    return { program, checker: program.getTypeChecker(), target, nameOf: (file) => nameOf(file.fileName) };
  }
}

/** The specifier of `new URL('./file.ts', import.meta.url)`, which bundlers follow as they follow an import. */
export function urlSpecifier(node: ts.Node): ts.StringLiteralLike | undefined {
  if (!ts.isNewExpression(node) || node.expression.getText() !== 'URL') return undefined;
  const [file, base] = node.arguments ?? [];
  return file && base && ts.isStringLiteralLike(file) && SOURCE.test(file.text) && base.getText() === 'import.meta.url' ? file : undefined;
}

/** The specifier of `require('./x')`. */
function requireSpecifier(node: ts.Node): ts.StringLiteralLike | undefined {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'require') return undefined;
  const [specifier] = node.arguments;
  return specifier && ts.isStringLiteralLike(specifier) ? specifier : undefined;
}

function otherSpecifiers(file: ts.SourceFile): string[] {
  if (!/import\.meta\.url|\brequire\s*\(/.test(file.text)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const specifier = urlSpecifier(node) ?? requireSpecifier(node);
    if (specifier) found.push(specifier.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** Declarations say nothing about what the code reads; the JavaScript beside them does. */
function code(file: string): { file?: string } {
  if (!DECLARATIONS.test(file)) return SOURCE.test(file) ? { file } : {};
  const beside = ['.js', '.mjs', '.cjs'].map((extension) => file.replace(DECLARATIONS, extension));
  return { file: beside.find((name) => existsSync(name)) ?? file };
}

/** Where `name` is, when it is a link in a node_modules above `dir`. */
function linkedPackage(dir: string, name: string): string | undefined {
  for (let at = dir; ; at = path.dirname(at)) {
    const place = path.join(at, 'node_modules', name);
    if (existsSync(place)) return lstatSync(place).isSymbolicLink() ? realpathSync(place) : undefined;
    if (path.dirname(at) === at) return undefined;
  }
}

/** The names of the packages in a repository, wherever its workspaces are: three levels down is `packages/group/name`. */
const ownPackages = memo((root: string): string[] => {
  const below = (dir: string, levels: number): string[] =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
      .flatMap(({ name }) => {
        const at = path.join(dir, name);
        const file = path.join(at, 'package.json');
        const own = existsSync(file) ? (readJson(file) as { name?: unknown }).name : undefined;
        return [...(typeof own === 'string' ? [own] : []), ...(levels > 1 ? below(at, levels - 1) : [])];
      });
  return below(root, 3);
});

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
