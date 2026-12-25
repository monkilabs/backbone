/**
 * The apps of a repository, and the files each one starts from. An app is found
 * by its framework's own files, so that a new one cannot be forgotten.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { readJson } from './workspace.js';

export type Kind = 'next' | 'convex' | 'vite';

export interface App {
  name: string;
  kind: Kind;
  /** Relative to the repository, with `/`; `.` for an app that is the repository. */
  dir: string;
  /** What the deployed app starts from. */
  runtime: string[];
  /** What the build itself runs. */
  build: string[];
  /** HTML that names variables: Vite puts a value in place of `%VITE_X%`. */
  pages: Array<{ file: string; names: string[] }>;
}

const CODE = '[cm]?[jt]sx?';
/** Never source, wherever it is. */
const NOT_SOURCE = /^(\..*|node_modules|_generated)$/;
/** Output, at the top of a repository or an app. Below that it can be a route: `app/build/page.tsx`. */
const OUTPUT = /^(dist|build|out|coverage)$/;
const TEST = /(^|\/)(__tests__|__mocks__)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$/;

/** The files Next.js gives a meaning by their name. `page.dev.tsx` is not one: a production build does not see it. */
const NEXT_APP_FILE = new RegExp(
  `(^|/)(page|layout|template|loading|error|global-error|not-found|global-not-found|forbidden|unauthorized|default|route|sitemap|robots|manifest|(icon|apple-icon|opengraph-image|twitter-image)\\d*)\\.${CODE}$`,
);
const NEXT_ROOT_FILE = new RegExp(`^(src/)?(middleware|proxy|instrumentation|instrumentation-client|mdx-components)\\.${CODE}$`);
const BUILD_FILE = new RegExp(`^(next|vite|postcss|tailwind)\\.config\\.${CODE}$`);
/** Files in an app's directory that a person or a test runs, never the app. */
const TOOLING = new RegExp(`(^|/)(scripts|tools|tests?|e2e)/|(^|/)[\\w.-]+\\.config\\.${CODE}$|(^|/)(jest|vitest|playwright)\\.[\\w.-]+$`);

/** Every file below `dir` of `root`, as paths relative to `dir`, sorted. */
function filesBelow(root: string, dir: string): string[] {
  const found: string[] = [];
  const walk = (at: string) => {
    for (const entry of readdirSync(path.join(root, dir, at), { withFileTypes: true })) {
      const name = at === '' ? entry.name : `${at}/${entry.name}`;
      if (entry.isDirectory() && !NOT_SOURCE.test(entry.name) && !(at === '' && OUTPUT.test(entry.name))) walk(name);
      else if (entry.isFile()) found.push(name);
    }
  };
  walk('');
  return found.sort();
}

const isCode = (file: string) => new RegExp(`\\.${CODE}$`).test(file) && !/\.d\.[cm]?ts$/.test(file) && !TEST.test(file);

/** Directories that can be an app: the repository, and two levels below it (`apps/web`). */
function* directories(root: string, dir = '.', depth = 0): Generator<string> {
  yield dir;
  if (depth === 2) return;
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (entry.isDirectory() && !NOT_SOURCE.test(entry.name) && !OUTPUT.test(entry.name)) yield* directories(root, dir === '.' ? entry.name : `${dir}/${entry.name}`, depth + 1);
  }
}

export function findApps(root: string): App[] {
  const convexDir = path.posix.join(convexConfig(root).functions ?? 'convex').replace(/\/$/, '');
  const apps: App[] = [];
  for (const dir of directories(root)) {
    const at = (file: string) => (dir === '.' ? file : `${dir}/${file}`);
    const here = readdirSync(path.join(root, dir));
    const has = (config: string) => here.some((name) => new RegExp(`^${config}\\.config\\.${CODE}$`).test(name));
    // An app that is the whole repository has no directory to be named after.
    const name = dir === '.' ? 'web' : path.posix.basename(dir);
    if (dir === convexDir) {
      const functions = filesBelow(root, dir).filter((file) => isCode(file) && isConvexModule(file));
      if (functions.length > 0) apps.push({ name: 'convex', kind: 'convex', dir, build: [], runtime: functions.map(at), pages: [] });
    } else if (has('next')) {
      const runtime = filesBelow(root, dir).filter(
        (file) => isCode(file) && (NEXT_ROOT_FILE.test(file) || (/^(src\/)?app\//.test(file) && NEXT_APP_FILE.test(file)) || /^(src\/)?pages\//.test(file)),
      );
      apps.push({ name, kind: 'next', dir, build: here.filter((file) => BUILD_FILE.test(file)).sort().map(at), runtime: runtime.map(at), pages: [] });
    } else if (has('vite') && here.includes('index.html')) {
      const html = readFileSync(path.join(root, dir, 'index.html'), 'utf8');
      const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)].map(([, src]) => path.posix.join('.', src!)).filter((src) => existsSync(path.join(root, at(src))));
      // A Vite app has no runtime of its own: the build is what puts a value in it.
      const names = [...html.matchAll(/%([A-Z][A-Z0-9]*_[A-Z0-9_]*)%/g)].map(([, placeholder]) => placeholder!);
      apps.push({ name, kind: 'vite', dir, runtime: [], build: [...here.filter((file) => BUILD_FILE.test(file)).sort(), ...scripts].map(at), pages: [{ file: at('index.html'), names }] });
    }
  }
  const twice = apps.find((app, i) => apps.findIndex(({ name }) => name === app.name) !== i);
  if (twice) throw new Error(`two apps are called "${twice.name}": ${apps.filter(({ name }) => name === twice.name).map(({ dir }) => dir).join(', ')}`);
  return apps.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Code in an app's own directory that the app could load: what `findApps` starts from should lead to it. */
export function ownCode(root: string, app: App): string[] {
  return filesBelow(root, app.dir)
    .filter((file) => isCode(file) && !TOOLING.test(file) && (app.dir !== '.' || /^((src|app|pages|lib|components)\/|[^/]+$)/.test(file)))
    .map((file) => (app.dir === '.' ? file : `${app.dir}/${file}`));
}

function convexConfig(root: string): { functions?: string } {
  const file = path.join(root, 'convex.json');
  return existsSync(file) ? (readJson(file) as { functions?: string }) : {};
}

/** `convex deploy` bundles every module of the directory, but a second dot marks one that is none. Its two config files are read apart. */
function isConvexModule(file: string): boolean {
  const base = path.posix.basename(file);
  return /^(auth|convex)\.config\.[jt]s$/.test(base) || (base.split('.').length === 2 && !/^#|\s/.test(base));
}
