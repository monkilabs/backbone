/**
 * Puts the manifest together: the apps, what each reads, and what the
 * configuration adds and leaves out.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { findApps, ownCode, type App, type Kind } from './env-apps.js';
import type { EnvConfig, Tier } from './env-config.js';
import { Live, inner } from './env-live.js';
import { loadSource } from './env-program.js';
import { readsOf } from './env-reads.js';
import { isPlain, nameText } from './env-values.js';

export interface Variable {
  /** The files that name it. */
  in?: string[];
  /** In place of `in`: why the configuration says it is read. */
  declared?: string;
}

export interface AppManifest {
  build?: Record<string, Variable>;
  runtime?: Record<string, Variable>;
  /** Read, and set on no deployment: name → why. */
  except?: Record<string, string>;
  /** What nobody could follow: the file with the function or the import → what the configuration says about it. */
  unresolved?: Record<string, string>;
}

export interface Manifest {
  apps: Record<string, AppManifest>;
}

export interface Result {
  manifest: Manifest;
  /** What could not be followed. The manifest is not complete then. */
  problems: string[];
  /** What a reader should know and nothing depends on. */
  notes: string[];
}

/** What a framework sets by itself, so nobody else has to. */
const SET_BY_FRAMEWORK: Record<Kind, RegExp> = {
  next: /^(NODE_ENV|NEXT_RUNTIME|NEXT_PHASE)$/,
  convex: /^(NODE_ENV|CONVEX_CLOUD_URL|CONVEX_SITE_URL)$/,
  vite: /^(NODE_ENV|MODE|DEV|PROD|SSR|BASE_URL)$/,
};

/** How an import goes into the manifest and into CI's log. An address can hold a password or a token: only its host is shown. */
function shown(specifier: string): string {
  const [scheme] = /^([a-z][a-z\d+.-]*:\/\/|data:)/i.exec(specifier) ?? [];
  if (!scheme) return specifier;
  return scheme + (URL.canParse(specifier) ? new URL(specifier).host : '');
}

type Collected = Record<Tier, Map<string, Set<string>>>;
type Accepted = EnvConfig['unresolved'][number];

/** `root` is absolute. */
export function buildManifest(root: string, config: EnvConfig): Result {
  const apps = findApps(root);
  if (apps.length === 0) throw new Error(`no Next.js, Convex or Vite app in ${root}: run this from the root of a repository that has one`);
  addEntries(root, apps, config);

  const accepts = (file: string, what: Partial<Accepted>) => config.unresolved.find((entry) => entry.file === file && entry.in === what.in && entry.import === what.import);
  const source = loadSource(
    root,
    apps.flatMap((app) => [...app.build, ...app.runtime]).map((file) => path.join(root, file)),
    (file, specifier) => accepts(file, { import: shown(specifier) }) !== undefined,
  );
  const manifest: Manifest = { apps: {} };
  const problems = new Set<string>();
  const notes = new Set<string>();
  const used = new Set<Accepted>();
  const loaded = new Set<string>();

  for (const app of apps) {
    const collected: Collected = { build: new Map(), runtime: new Map() };
    const blind = new Map<string, string>();
    /** Nobody could follow this: it is explained, or it is a problem. */
    const unfollowed = (file: string, what: Partial<Accepted>, why: string) => {
      const place = `${file}: ${what.in ?? `import ${what.import}`}`;
      const entry = accepts(file, what);
      if (entry) blind.set(place, entry.reason);
      if (entry) used.add(entry);
      else problems.add(`${place}\n    ${why}`);
    };
    const add = (tier: Tier, name: string, file: string) => collected[tier].set(name, (collected[tier].get(name) ?? new Set()).add(file));
    let baked = new Set<string>();
    for (const tier of ['build', 'runtime'] as const) {
      // Convex calls what it registers; a framework may call any export of an entry.
      const live = new Live(source, app[tier].map((file) => source.program.getSourceFile(path.join(root, file))!), app.kind !== 'convex');
      for (const file of live.loaded) loaded.add(source.nameOf(file));
      const { reads, unresolved } = readsOf(live);
      for (const { name, file, literal } of reads) {
        // What `env` in next.config gives a value. That is known after the build's own reads, which it does not serve.
        if (SET_BY_FRAMEWORK[app.kind].test(name) || (literal && baked.has(name))) continue;
        // Next.js puts the value in place of `process.env.NEXT_PUBLIC_X` as it
        // builds, in the server's code too. Read any other way, it is not.
        add(app.kind === 'next' && literal && name.startsWith('NEXT_PUBLIC_') ? 'build' : tier, name, source.nameOf(file));
      }
      for (const { file, in: place, why } of unresolved) unfollowed(source.nameOf(file), { in: place }, `${why} (${app.name}, ${tier})`);
      for (const { file, specifier, lost } of live.imports) unfollowed(source.nameOf(file), { import: shown(specifier) }, `${lost ?? ''} (${app.name}, ${tier})`);
      if (tier === 'build' && app.kind === 'next') baked = bakedIn(live);
    }
    for (const { file, names } of app.pages) for (const name of names) add('build', name, file);
    manifest.apps[app.name] = { ...appManifest(app, collected, config), ...(blind.size > 0 && { unresolved: sorted(blind) }) };
  }

  for (const entry of config.unresolved) {
    if (!used.has(entry)) throw new Error(`the configuration explains ${entry.in ?? `the import ${entry.import}`} in ${entry.file} under "unresolved", and there is nothing there that needs it`);
  }
  for (const file of apps.flatMap((app) => ownCode(root, app))) {
    if (!loaded.has(file) && namesEnvironment(path.join(root, file))) notes.add(`${file} reads the environment and no app loads it: dead code, or an entry for "entries"`);
  }
  return { manifest, problems: [...problems].sort(), notes: [...notes].sort() };
}

function addEntries(root: string, apps: App[], { entries, declare, except }: EnvConfig): void {
  for (const name of [...Object.keys(entries), ...declare.map(({ app }) => app), ...except.map(({ app }) => app)]) {
    if (!apps.some((app) => app.name === name)) throw new Error(`the configuration names the app "${name}", and this repository has ${apps.map((app) => app.name).join(', ')}`);
  }
  for (const [name, files] of Object.entries(entries)) {
    const app = apps.find((candidate) => candidate.name === name)!;
    for (const file of files) {
      if (!existsSync(path.join(root, file))) throw new Error(`the configuration starts "${name}" from ${file}, and there is no such file`);
      if (app.build.includes(file) || app.runtime.includes(file)) throw new Error(`the configuration starts "${name}" from ${file}, which it starts from already`);
      (app.kind === 'vite' ? app.build : app.runtime).push(file);
    }
  }
}

function appManifest(app: App, collected: Collected, config: EnvConfig): AppManifest {
  const result: AppManifest = {};
  const except = new Map(config.except.filter((entry) => entry.app === app.name).flatMap(({ names, reason }) => names.map((name) => [name, reason])));
  for (const name of except.keys()) {
    if (!collected.build.has(name) && !collected.runtime.has(name)) throw new Error(`the configuration excepts ${name}, and "${app.name}" does not read it`);
  }
  for (const tier of ['build', 'runtime'] as const) {
    const variables = new Map<string, Variable>();
    for (const [name, files] of collected[tier]) {
      if (!except.has(name)) variables.set(name, { in: [...files].sort() });
    }
    for (const { names, reason } of config.declare.filter((entry) => entry.app === app.name && entry.tier === tier)) {
      for (const name of names) {
        if (variables.has(name)) throw new Error(`the configuration declares ${name}, and the code of "${app.name}" reads it at ${tier} by itself: take it out`);
        variables.set(name, { declared: reason });
      }
    }
    if (variables.size > 0) result[tier] = sorted(variables);
  }
  if (except.size > 0) result.except = sorted(except);
  return result;
}

/**
 * The names `next.config` gives a value with its `env` option: the build knows
 * them. It starts from what the file exports, so another `env` hides nothing.
 */
function bakedIn(live: Live): Set<string> {
  const names = new Set<string>();
  const visit = (expression: ts.Expression): void => {
    const e = inner(expression);
    if (ts.isObjectLiteralExpression(e)) {
      const env = e.properties.find((property) => property.name && nameText(property.name) === 'env');
      const values = env && ts.isPropertyAssignment(env) ? inner(env.initializer) : undefined;
      if (values && ts.isObjectLiteralExpression(values)) for (const { name } of values.properties) if (name && !ts.isComputedPropertyName(name)) names.add(nameText(name));
    } else if (ts.isCallExpression(e)) {
      // `withPlugin(config, options)`
      if (e.arguments[0]) visit(e.arguments[0]);
    } else if (isPlain(e)) returned(e.body).forEach(visit);
    else if (ts.isIdentifier(e)) {
      for (const declaration of live.declarations(e)) {
        if (isPlain(declaration)) returned(declaration.body).forEach(visit);
        else if (ts.isVariableDeclaration(declaration) && declaration.initializer) visit(declaration.initializer);
      }
    }
  };
  for (const file of live.loaded) {
    if (!/[\\/]next\.config\.\w+$/.test(file.fileName)) continue;
    for (const statement of file.statements) {
      if (ts.isExportAssignment(statement)) visit(statement.expression);
      else if (isPlain(statement) && ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) returned(statement.body).forEach(visit);
      else if (ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression) && statement.expression.left.getText() === 'module.exports') visit(statement.expression.right);
    }
  }
  return names;
}

/** What a function returns, without what the functions inside it return. */
function returned(body: ts.Node): ts.Expression[] {
  if (!ts.isBlock(body)) return [body as ts.Expression];
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}

/** Whether a file has `process.env` or `import.meta.env` in its code, and not only in a comment. */
function namesEnvironment(file: string): boolean {
  const text = ts.sys.readFile(file) ?? '';
  if (!/\benv\b/.test(text)) return false;
  let found = false;
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'env' && /^(process|import\.meta)$/.test(node.expression.getText())) found = true;
    if (!found) ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true));
  return found;
}

/** What is different between two manifests, a line for each variable. */
export function changes(before: Manifest, after: Manifest): string[] {
  const lines: string[] = [];
  const flat = ({ apps }: Manifest) =>
    new Map(Object.entries(apps).flatMap(([app, parts]) => Object.entries(parts).flatMap(([part, names]) => Object.entries(names).map(([name, value]) => [`${app}, ${part}: ${name}`, JSON.stringify(value)] as const))));
  const [old, now] = [flat(before), flat(after)];
  for (const key of [...new Set([...old.keys(), ...now.keys()])].sort()) {
    if (!old.has(key)) lines.push(`+ ${key}`);
    else if (!now.has(key)) lines.push(`- ${key}`);
    else if (old.get(key) !== now.get(key)) lines.push(`~ ${key}`);
  }
  return lines.length > 0 ? lines : ['only its layout differs'];
}

/** By code unit, so that the order depends on no locale. */
function sorted<T>(map: Map<string, T>): Record<string, T> {
  return Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
}
