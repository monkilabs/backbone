/**
 * Puts the manifest together: the apps, what each reads, and what the
 * configuration adds and leaves out.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { findApps, ownCode, type App, type Kind } from './env-apps.js';
import type { EnvConfig, Tier } from './env-config.js';
import { Live } from './env-live.js';
import { loadSource, type Source } from './env-program.js';
import { readsOf } from './env-reads.js';

export interface Variable {
  /** Whether the code can do without it; absent when that cannot be told. */
  required?: boolean;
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
  /** Reads nobody could follow: the code → what the configuration says about it. */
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

type Collected = Record<Tier, Map<string, { required: Array<boolean | undefined>; in: Set<string> }>>;

/** `root` is absolute. */
export function buildManifest(root: string, config: EnvConfig): Result {
  const apps = findApps(root);
  if (apps.length === 0) throw new Error(`no Next.js, Convex or Vite app in ${root}: run this from the root of a repository that has one`);
  addEntries(root, apps, config);

  const source = loadSource(
    root,
    apps.flatMap((app) => [...app.build, ...app.runtime]).map((file) => path.join(root, file)),
  );
  const manifest: Manifest = { apps: {} };
  const problems = new Set<string>();
  const notes = new Set<string>();
  const explained = new Set<EnvConfig['unresolved'][number]>();
  const loaded = new Set<string>();

  for (const app of apps) {
    const collected: Collected = { build: new Map(), runtime: new Map() };
    const blind = new Map<string, string>();
    const baked = bakedIn(app, source, root);
    for (const tier of ['build', 'runtime'] as const) {
      const live = new Live(source, app[tier].map((file) => source.program.getSourceFile(path.join(root, file))!));
      for (const file of live.loaded) loaded.add(source.nameOf(file));
      const { reads, unresolved } = readsOf(live);
      for (const read of reads) {
        if (SET_BY_FRAMEWORK[app.kind].test(read.name) || (read.literal && baked.has(read.name))) continue;
        // Next.js puts the value in place of `process.env.NEXT_PUBLIC_X` as it
        // builds, in the server's code too. Read any other way, it is not.
        const inlined = app.kind === 'next' && read.literal && read.name.startsWith('NEXT_PUBLIC_');
        const into = collected[inlined ? 'build' : tier];
        const variable = into.get(read.name) ?? { required: [], in: new Set() };
        variable.required.push(read.required);
        into.set(read.name, { ...variable, in: variable.in.add(source.nameOf(read.file)) });
      }
      for (const { file, code, why } of unresolved) {
        const name = source.nameOf(file);
        const entry = config.unresolved.find((candidate) => candidate.file === name && candidate.code === code);
        if (!entry) problems.add(`${name}: ${code}\n    ${why} (${app.name}, ${tier})`);
        else {
          explained.add(entry);
          blind.set(`${name}: ${code}`, entry.reason);
        }
      }
    }
    manifest.apps[app.name] = { ...appManifest(app, collected, config), ...(blind.size > 0 && { unresolved: sorted(blind) }) };
  }

  for (const entry of config.unresolved) {
    if (!explained.has(entry)) throw new Error(`the configuration explains \`${entry.code}\` in ${entry.file} under "unresolved", and there is no such read that needs it`);
  }
  for (const missing of source.missing) notes.add(`not found, so not followed: ${missing}`);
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
    for (const [name, { required, in: files }] of collected[tier]) {
      if (except.has(name)) continue;
      const known = required.includes(true) ? true : required.includes(undefined) ? undefined : false;
      variables.set(name, { ...(known !== undefined && { required: known }), in: [...files].sort() });
    }
    for (const { names, required, reason } of config.declare.filter((entry) => entry.app === app.name && entry.tier === tier)) {
      for (const name of names) {
        if (variables.has(name)) throw new Error(`the configuration declares ${name}, and the code of "${app.name}" reads it at ${tier} by itself: take it out`);
        variables.set(name, { ...(required !== undefined && { required }), declared: reason });
      }
    }
    if (variables.size > 0) result[tier] = sorted(variables);
  }
  if (except.size > 0) result.except = sorted(except);
  return result;
}

/** The names `next.config` gives a value with its `env` option: the build knows them, whatever sets the build's own. */
function bakedIn(app: App, source: Source, root: string): Set<string> {
  const names = new Set<string>();
  if (app.kind !== 'next') return names;
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'env' && ts.isObjectLiteralExpression(node.initializer)) {
      for (const { name } of node.initializer.properties) if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) names.add(name.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const file of app.build.filter((name) => /(^|\/)next\.config\.\w+$/.test(name))) visit(source.program.getSourceFile(path.join(root, file))!);
  return names;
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
