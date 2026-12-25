import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildManifest, changes, type AppManifest } from '../env-collect.js';
import { readEnvConfig, type EnvConfig } from '../env-config.js';

// Each test writes a small repository and reads its manifest. How the command
// prints and compares it is in installed.test.ts.

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

type Files = Record<string, string>;

function write(files: Files): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'env manifest ')));
  made.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  return root;
}

const EMPTY: EnvConfig = { entries: {}, declare: [], except: [], unresolved: [] };
const build = (files: Files, config: Partial<EnvConfig> = {}) => buildManifest(write(files), { ...EMPTY, ...config });

/** A repository that is one Next.js app, with one package installed. */
const NEXT: Files = { 'next.config.js': 'module.exports = {};\n', 'package.json': '{ "dependencies": { "some-package": "1" } }' };
function web(files: Files, config?: Partial<EnvConfig>): AppManifest {
  const { manifest, problems } = build({ ...NEXT, ...files }, config);
  expect(problems).toEqual([]);
  return manifest.apps.web!;
}
const names = (part: object | undefined) => Object.keys(part ?? {});
/** What a route handler with this code reads while the app runs. */
const reads = (code: string, files: Files = {}) => names(web({ 'app/api/route.ts': code, ...files }).runtime);

describe('the ways to read a variable', () => {
  const ways: Array<[string, string, string[]]> = [
    ['process.env.X', 'export const GET = () => process.env.PLAIN;', ['PLAIN']],
    ["process.env['X']", "export const GET = () => process.env['BRACKETS'];", ['BRACKETS']],
    ['optional chaining', 'export const GET = () => process.env?.CHAINED;', ['CHAINED']],
    ['process of globalThis', 'export const GET = () => globalThis.process?.env?.GLOBAL;', ['GLOBAL']],
    ['process of a cast', 'export const GET = () => [(globalThis as any).process.env.GLOBAL, (process as any).env.CAST, (process.env as any).INNER];', ['CAST', 'GLOBAL', 'INNER']],
    ['process of another name for globalThis', 'const g = globalThis as any;\nconst { process: p } = g;\nexport const GET = () => [g.process.env.THROUGH, p.env.TAKEN];', ['TAKEN', 'THROUGH']],
    ['process of anything else', "import { scope } from 'some-package';\nexport const GET = () => scope.process.env.FOREIGN;", ['FOREIGN']],
    ['another name for process', 'const p = process;\nexport const GET = () => p.env.ALIASED;', ['ALIASED']],
    ['a process that is only declared', 'declare const process: { env: Record<string, string> };\nexport const GET = () => process.env.DECLARED;', ['DECLARED']],
    ['process from node:process', "import process from 'node:process';\nexport const GET = () => process.env.IMPORTED;", ['IMPORTED']],
    ['env from node:process', "import { env } from 'node:process';\nexport const GET = () => env.IMPORTED;", ['IMPORTED']],
    ['all of node:process', "import * as p from 'process';\nexport const GET = () => [p.env.STAR, (p as any).default.env.DEFAULT];", ['DEFAULT', 'STAR']],
    ['process from require and import()', "export const GET = async () => [require('process').env.REQUIRED, (await import('node:process')).env.AWAITED];", ['AWAITED', 'REQUIRED']],
    ['destructuring', "export function GET() {\n  const { FIRST, SECOND: second, THIRD = 'x', ['FOURTH']: fourth } = process.env;\n  return [FIRST, second, THIRD, fourth];\n}", ['FIRST', 'FOURTH', 'SECOND', 'THIRD']],
    ['destructuring process', 'const { env: { NESTED }, env } = process;\nexport const GET = () => [NESTED, env.BESIDE];', ['BESIDE', 'NESTED']],
    ['another name for it', 'const env = process.env;\nexport const GET = () => env.ALIASED;', ['ALIASED']],
    ['another name, assigned later', 'let env, other;\nother = env = process.env;\nexport const GET = () => [env.ALIASED, other.CHAINED];', ['ALIASED', 'CHAINED']],
    ['a place that is also written', "process.env.WRITTEN = 'x';\nprocess.env.FILLED ??= 'x';\nexport const GET = () => 1;", ['FILLED']],
    ['a parameter that defaults to it', 'const url = (env = process.env) => env.FROM_DEFAULT;\nexport const GET = () => url();', ['FROM_DEFAULT']],
    ['a function that gets it', 'const url = (env: any) => env.HANDED_ON;\nexport const GET = () => url(process.env);', ['HANDED_ON']],
    ['a function that returns it', 'const all = () => process.env;\nexport const GET = () => all().RETURNED;', ['RETURNED']],
    ["'X' in process.env", "export const GET = () => 'IS_SET' in process.env;", ['IS_SET']],
    ['Object.hasOwn', "export const GET = () => Object.hasOwn(process.env, 'IS_SET');", ['IS_SET']],
    ['a wrapper that gets the name', "function read(name: string) {\n  return process.env[name];\n}\nexport const GET = () => [read('WRAPPED'), read('TOO')];", ['TOO', 'WRAPPED']],
    ['a wrapper around a wrapper', "const read = (name: string) => process.env[name];\nconst must = (key: string) => read(key) ?? fail(key);\ndeclare function fail(key: string): never;\nexport const GET = () => must('DEEP');", ['DEEP']],
    ['a name in a constant', "const NAME = 'CONSTANT';\nexport const GET = () => process.env[NAME];", ['CONSTANT']],
    ['a name put together', "const read = (name: string) => process.env[`PREFIX_${name}`] ?? process.env['OLD_' + name];\nexport const GET = () => read('URL');", ['OLD_URL', 'PREFIX_URL']],
    ['either of two names', "export const GET = (on: boolean) => process.env[on ? 'WHEN_ON' : 'WHEN_OFF'];", ['WHEN_OFF', 'WHEN_ON']],
    ['a list of names, in a loop', "const NAMES = ['ONE', 'TWO'] as const;\nexport function GET() {\n  for (const name of NAMES) if (!process.env[name]) return name;\n}", ['ONE', 'TWO']],
    ['a list of names, handed to a function that only reads it', "const NAMES = ['ONE', 'TWO'];\nconst missing = (names: readonly string[]) => names.filter((name) => !process.env[name]);\nexport const GET = () => [missing(NAMES), missing([...NAMES, 'THREE']), NAMES.join()];", ['ONE', 'THREE', 'TWO']],
    ['a list of names, by its index', "const NAMES = ['ONE', 'TWO'];\nexport function GET() {\n  for (let i = 0; i < NAMES.length; i++) console.log(process.env[NAMES[i]]);\n}", ['ONE', 'TWO']],
    ['a list of names, in map()', "const read = (name: string) => process.env[name];\nexport const GET = () => ['ONE', 'TWO'].map(read).concat(['THREE'].map((name) => process.env[name]));", ['ONE', 'THREE', 'TWO']],
    ['a table of names', "const PRICE = { small: 'PRICE_SMALL', large: 'PRICE_LARGE' };\nexport const GET = (size: 'small' | 'large') => process.env[PRICE[size]];", ['PRICE_LARGE', 'PRICE_SMALL']],
    ['the keys of a table', "const LABELS = { FIRST_KEY: 'a', SECOND_KEY: 'b' };\nexport const GET = () => Object.keys(LABELS).filter((name) => !process.env[name]);", ['FIRST_KEY', 'SECOND_KEY']],
    ['an enum', "enum Key {\n  Url = 'ENUM_URL',\n}\nexport const GET = () => process.env[Key.Url];", ['ENUM_URL']],
  ];
  it.each(ways)('%s', (_way, code, expected) => {
    expect(reads(code)).toEqual(expected);
  });

  it('a wrapper in a shared file, called with the name elsewhere, which is the file it names', () => {
    const app = web({
      'app/api/route.ts': "import { read } from '../../lib';\nexport const GET = () => read('SHARED');",
      'lib/index.ts': "export { read } from './env';",
      'lib/env.ts': 'export const read = (name: string) => process.env[name];',
    });
    expect(app.runtime).toEqual({ SHARED: { in: ['app/api/route.ts'] } });
  });

  it('import.meta.env in a Vite app', () => {
    const { manifest } = build({
      'apps/phone/package.json': '{ "devDependencies": { "vite": "8" } }',
      'apps/phone/vite.config.ts': "import { loadEnv } from 'vite';\nexport default ({ mode }) => {\n  const env = loadEnv(mode, '.', '');\n  return { base: process.env.BASE_PATH, define: { KEY: env.LOADED } };\n};",
      'apps/phone/index.html': '<title>%VITE_TITLE% %MODE% 100%</title><script type="module" src="/src/main.ts"></script>',
      'apps/phone/src/main.ts': "const { VITE_TAKEN } = import.meta.env;\nconsole.log(import.meta.env.VITE_URL, import.meta.env['VITE_KEY'], VITE_TAKEN, import.meta.env.MODE, (import.meta as any).env.VITE_CAST);",
    });
    // The value is in the bundle once it is built, so a Vite app has nothing at runtime.
    expect(names(manifest.apps.phone)).toEqual(['build']);
    expect(names(manifest.apps.phone!.build)).toEqual(['BASE_PATH', 'LOADED', 'VITE_CAST', 'VITE_KEY', 'VITE_TAKEN', 'VITE_TITLE', 'VITE_URL']);
    expect(manifest.apps.phone!.build!.VITE_TITLE).toEqual({ in: ['apps/phone/index.html'] });
    const later = build({ 'index.html': '', 'vite.config.ts': "export default async ({ mode }) => {\n  const { loadEnv } = await import('vite');\n  return { base: loadEnv(mode, '.').VITE_BASE };\n};", 'package.json': '{ "devDependencies": { "vite": "8" } }' });
    expect(names(later.manifest.apps.web!.build)).toEqual(['VITE_BASE']);
  });

  it('nothing that only looks like one', () => {
    const code = [
      '// process.env.IN_A_COMMENT',
      "const text = 'process.env.IN_A_STRING';",
      'type Env = typeof process.env.IN_A_TYPE;',
      'const request = { env: { OTHER: 1 } };',
      "import { cwd } from 'process';",
      'process.env.WRITTEN = "1";',
      'delete process.env.DELETED;',
      'export const GET = () => [text, request.env.OTHER, cwd(), process.pid, import.meta.url, typeof process.env, !process.env, window.location, process.env.NODE_ENV, process.env.NEXT_RUNTIME];',
    ].join('\n');
    expect(web({ 'app/api/route.ts': code })).toEqual({});
  });
});

const NOT_FOLLOWED = 'the name is worked out in a way this command cannot follow';
const problemsOf = (code: string, files: Files = {}, config?: Partial<EnvConfig>) => build({ ...NEXT, 'app/api/route.ts': code, ...files }, config).problems;

// Wherever the code gets hold of the environment, that ends in names or in a
// problem. These hide it from the names.
describe('nothing is lost', () => {
  const READ = 'const read = (name: string) => process.env[name];';
  const ways: Array<[string, string, Files?]> = [
    ['a copy', 'const all = { ...process.env };\nexport const GET = () => all.HIDDEN;'],
    ['Object.assign', 'const all = Object.assign({}, process.env);\nexport const GET = () => all.HIDDEN;'],
    ['a package that gets it', "import { parse } from 'some-package';\nexport const GET = () => parse(process.env).HIDDEN;"],
    ['a package that gets process', "import { start } from 'some-package';\nexport const GET = () => start(process);"],
    ['a part of process by a name from outside', 'export const GET = (part: string) => (process as any)[part].HIDDEN;'],
    ['the rest of a destructuring', 'const { KNOWN, ...rest } = process.env;\nexport const GET = () => [KNOWN, rest.HIDDEN];'],
    ['a destructuring into what is there', 'let HIDDEN;\n({ HIDDEN } = process.env);\nexport const GET = () => HIDDEN;'],
    ['a loop over it', 'export function GET() {\n  for (const name in process.env) console.log(name);\n}'],
    ['a property', 'const holder = { env: process.env };\nexport const GET = () => holder.env.HIDDEN;'],
    ['a list', 'export const GET = () => [process.env].map((env) => env.HIDDEN);'],
    ['an attribute', 'export const GET = () => <div {...process.env} />;'],
    ['a getter', 'const holder = {\n  get env() {\n    return process.env;\n  },\n};\nexport const GET = () => holder.env.HIDDEN;'],
    ['a second name for the function that returns it', 'const all = () => process.env;\nconst also = all;\nexport const GET = () => [all().KNOWN, also().HIDDEN];'],
    ['a generator', 'function* all() {\n  yield process.env;\n}\nexport const GET = () => [...all()][0].HIDDEN;'],
    ['a field of a class', 'class Holder {\n  env = process.env;\n  get = () => this.env.HIDDEN;\n}\nexport const GET = () => new Holder().get();'],
    ['a field made by a constructor', 'class Holder {\n  constructor(private env = process.env) {}\n  get = () => this.env.HIDDEN;\n}\nexport const GET = () => new Holder().get();'],
    ['a constructor that gets it', 'class Holder {\n  constructor(readonly env: any) {}\n}\nexport const GET = () => new Holder(process.env).env.HIDDEN;'],
    ['a default export', "import env from '../../lib';\nexport const GET = () => env.HIDDEN;", { 'lib/index.ts': 'export default process.env;' }],
    ['module.exports', "const env = require('../../lib');\nexport const GET = () => env.HIDDEN;", { 'lib/index.js': 'module.exports = process.env;' }],
    ['an export of process', "import { env } from '../../lib';\nexport const GET = () => env.HIDDEN;", { 'lib/index.ts': "export { env } from 'node:process';" }],
    ['a module taken whole by import()', "export const GET = async () => (await import('../../lib')).env.HIDDEN;", { 'lib/index.ts': 'export const env = process.env;' }],
    ['a member of a module by its name in brackets', "import * as lib from '../../lib';\nexport const GET = () => lib['env'].HIDDEN;", { 'lib/index.ts': 'export const env = process.env;' }],
  ];
  it.each(ways)('%s', (_way, code, files) => {
    expect(problemsOf(code, files)).not.toEqual([]);
  });

  // Each has one name in plain sight, which must not pass for all of them.
  const partly: Array<[string, string, Files?]> = [
    ['a name from outside', `${READ}\nexport const GET = (request: Request) => [read('KNOWN'), read(request.url)];`],
    ['a second name for the function', `${READ}\nconst also = read;\nexport const GET = () => [read('KNOWN'), also('HIDDEN')];`],
    ['a function that is bound', `${READ}\nexport const GET = () => [read('KNOWN'), read.call(null, 'HIDDEN')];`],
    ['a function taken with import()', "import { read } from '../../lib';\nexport const GET = async () => [read('KNOWN'), (await import('../../lib')).read('HIDDEN')];", { 'lib/index.ts': `export ${READ}` }],
    ['a function that calls itself by another name', "const read = function self(name: string): any {\n  return process.env[name] ?? self('HIDDEN');\n};\nexport const GET = () => read('KNOWN');"],
    ['a method called through an interface', "interface Get {\n  get(name: string): any;\n}\nclass Settings implements Get {\n  get(name: string) {\n    return process.env[name];\n  }\n}\nconst settings = new Settings();\nconst later = (some: Get) => some.get('HIDDEN');\nexport const GET = () => [settings.get('KNOWN'), later(settings)];"],
    ['a method called through any', "const settings = { get: (name: string) => process.env[name] };\nconst later = (some: any) => some.get('HIDDEN');\nexport const GET = () => [settings.get('KNOWN'), later(settings)];"],
    ['a parameter that is assigned again', "function read(name: string) {\n  name = 'PREFIX_' + name;\n  return process.env[name];\n}\nexport const GET = () => read('KNOWN');"],
    ['a loop variable that is assigned again', "export function GET() {\n  for (let name of ['KNOWN']) {\n    name += '_HIDDEN';\n    console.log(process.env[name]);\n  }\n}"],
    ['a variable that can change', "let name = 'KNOWN';\nexport const GET = () => process.env[name];"],
    ['a list that grows', "const names = ['KNOWN'];\nnames.push('HIDDEN');\nexport const GET = () => names.map((name) => process.env[name]);"],
    ['a list that grows under another name', "const names = ['KNOWN'];\nconst also = names;\nalso.push('HIDDEN');\nexport const GET = () => names.map((name) => process.env[name]);"],
    ['a list that grows in a function', "const names = ['KNOWN'];\nconst more = (list: string[]) => list.push('HIDDEN');\nmore(names);\nexport const GET = () => names.map((name) => process.env[name]);"],
    ['a list with an item replaced', "const names = ['KNOWN'];\nnames[0] = 'HIDDEN';\nexport const GET = () => names.map((name) => process.env[name]);"],
    ['a list that takes more', 'export const GET = () => ["KNOWN", ...load()].map((name) => process.env[name]);\ndeclare function load(): string[];'],
    ['a table that grows', "const table: any = { a: 'KNOWN' };\ntable.b = 'HIDDEN';\nexport const GET = (key: string) => process.env[table[key]];"],
    ['a table with a computed key', "const table: any = { a: 'KNOWN', ...load() };\nexport const GET = (key: string) => process.env[table[key]];\ndeclare function load(): any;"],
  ];
  it.each(partly)('and one name does not hide another: %s', (_way, code, files) => {
    expect(problemsOf(code, files).filter((problem) => problem.includes(NOT_FOLLOWED))).toHaveLength(1);
  });

  it('an import that leads nowhere', () => {
    const problems = problemsOf("import { a } from './gone';\nimport { b } from '@/lib/b';\nimport { c } from '@demo/workspace-package';\nimport { d } from 'some-package';\nimport { e } from 'node:fs';\nimport './page.css';\nimport type { F } from './gone-too';\nimport { G } from './types';\nexport const GET = (g: G) => [a, b, c, d, e];", { 'app/api/types.d.ts': 'export type G = string;' });
    expect(problems.map((problem) => problem.split('\n')[0])).toEqual(['app/api/route.ts: import ./gone', 'app/api/route.ts: import @/lib/b', 'app/api/route.ts: import @demo/workspace-package']);
  });

  it('a package of the repository that is not installed yet, though package.json asks for it', () => {
    const files = {
      'package.json': '{ "dependencies": { "@demo/own": "*", "@demo/other": "*" } }',
      'packages/own/package.json': '{ "name": "@demo/own" }',
      'packages/own/index.ts': 'export const get = () => process.env.HIDDEN;',
    };
    expect(problemsOf("import { get } from '@demo/own';\nimport { x } from '@demo/other';\nexport const GET = () => [get(), x];", files)).toEqual([
      'app/api/route.ts: import @demo/own\n    it is a package of this repository, and it is not installed (web, runtime)',
    ]);
  });

  it('an import by address, of which only the host is shown', () => {
    const code = "export const GET = () => import('https://user:secret@code.example/a.js?token=secret');";
    expect(problemsOf(code)).toEqual(['app/api/route.ts: import https://code.example\n    it is no file here, and no package that is installed or that a package.json asks for (web, runtime)']);
    const { manifest, problems } = build({ ...NEXT, 'app/api/route.ts': code }, { ...EMPTY, unresolved: [{ file: 'app/api/route.ts', import: 'https://code.example', reason: 'a widget' }] });
    expect(problems).toEqual([]);
    expect(manifest.apps.web!.unresolved).toEqual({ 'app/api/route.ts: import https://code.example': 'a widget' });
    // What follows the colon in the second one is a name.
    expect(problemsOf("import 'data:text/javascript,secret';\nimport 'plugin:pages';").map((problem) => problem.split('\n')[0])).toEqual(['app/api/route.ts: import data:', 'app/api/route.ts: import plugin:pages']);
  });

  it('an import with only types behind it', () => {
    expect(problemsOf("import { make } from './made';\nexport const GET = () => make();", { 'app/api/made.d.ts': 'export declare const make: () => string;' })).toEqual(['app/api/route.ts: import ./made\n    there are only its types (web, runtime)']);
  });

  it('a package that gives a server other code than a browser', () => {
    const root = write({
      ...NEXT,
      'app/page.tsx': "import { get } from '@demo/linked';\nexport default () => get();",
      'packages/linked/package.json': '{ "name": "@demo/linked", "exports": { ".": { "react-server": "./server.ts", "default": "./index.ts" } } }',
      'packages/linked/index.ts': 'export const get = () => process.env.IN_A_BROWSER;',
      'packages/linked/server.ts': 'export const get = () => process.env.ON_A_SERVER;',
    });
    mkdirSync(path.join(root, 'node_modules/@demo'), { recursive: true });
    symlinkSync('../../packages/linked', path.join(root, 'node_modules/@demo/linked'));
    expect(buildManifest(root, EMPTY).problems).toEqual(['app/page.tsx: import @demo/linked\n    the package gives other code under the condition "react-server" (web, runtime)']);
  });

  it('a module chosen while running', () => {
    expect(problemsOf('export const GET = (name: string) => import(name);')).toEqual(['app/api/route.ts: GET\n    the module is chosen while the code runs, so its reads are unknown (web, runtime)']);
    const { problems } = build({ 'vite.config.ts': '', 'index.html': '<script src="/main.ts"></script>', 'main.ts': "import.meta.glob('./pages/*.ts');" });
    expect(problems).toHaveLength(1);
  });

  it('but the names that are found are listed, and what a started program inherits is its own affair', () => {
    const { manifest } = build({ ...NEXT, 'app/api/route.ts': partly[0]![1] });
    expect(names(manifest.apps.web!.runtime)).toEqual(['KNOWN']);
    expect(reads("import { execFileSync } from 'node:child_process';\nexport const GET = () => execFileSync('git', ['log'], { env: { ...process.env, LANG: process.env.OWN } });")).toEqual(['OWN']);
  });
});

describe('what the configuration accepts', () => {
  const CODE = "import { prompts } from './generated';\nexport const GET = (request: Request) => [prompts, process.env[request.url]];";
  const read = { file: 'app/api/route.ts', in: 'GET', reason: 'an admin page that shows one setting' };
  const generated = { file: 'app/api/route.ts', import: './generated', reason: 'made by the build' };

  it('is a read by its function and an import by its name, and both stay visible', () => {
    expect(web({ 'app/api/route.ts': CODE }, { unresolved: [read, generated] }).unresolved).toEqual({
      'app/api/route.ts: GET': read.reason,
      'app/api/route.ts: import ./generated': generated.reason,
    });
    expect(problemsOf(`${CODE}\nexport const POST = (request: Request) => process.env[request.method];`, {}, { unresolved: [read, generated] })).toHaveLength(1);
    expect(() => problemsOf('export const GET = () => 1;', {}, { unresolved: [read] })).toThrow('explains GET in app/api/route.ts under "unresolved", and there is nothing there that needs it');
    expect(() => problemsOf('export const GET = () => 1;', {}, { unresolved: [generated] })).toThrow('explains the import ./generated in app/api/route.ts');
  });

  it('is not followed when it is there, so the manifest is the same before the file is made and after', () => {
    const made = { 'app/api/generated.ts': 'export const prompts = process.env.IN_WHAT_WAS_MADE;' };
    const accepted = { unresolved: [read, generated] };
    expect(web({ 'app/api/route.ts': CODE, ...made }, accepted)).toEqual(web({ 'app/api/route.ts': CODE }, accepted));
  });

  it('names the place, from the outside in', () => {
    const places = (code: string) => problemsOf(code).map((problem) => problem.split('\n')[0]!.replace('app/api/route.ts: ', ''));
    expect(places('class Settings {\n  get(name: string) {\n    return process.env[name];\n  }\n}\nexport const GET = () => new Settings();')).toEqual(['Settings.get']);
    expect(places("import { action } from 'some-package';\nexport const send = action({ handler: (name: string) => ['a'].map(() => process.env[name]) });")).toEqual(['send.handler']);
    expect(places('export default (name: string) => process.env[name];')).toEqual(['default']);
    expect(places('declare const name: string;\nconsole.log(process.env[name]);')).toEqual(['top level']);
  });
});

describe('which code counts', () => {
  it('follows aliases, workspace packages, dynamic imports, require and workers', () => {
    const root = write({
      'tsconfig.base.json': '{\n  // a comment, which tsc allows\n  "compilerOptions": { "paths": { "@demo/util": ["./packages/util/src/index.ts"] } }\n}\n',
      'apps/shop/next.config.mjs': 'export default {};',
      'apps/shop/tsconfig.json': '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "paths": { "@/*": ["./src/*"], "@demo/util": ["../../packages/util/src/index.ts"] } } }',
      'apps/shop/src/app/page.tsx': [
        "import { a } from '@demo/util';",
        "import { b } from '@/lib/b';",
        "import { c } from '@demo/linked';",
        'export default async function Page() {',
        "  const { d } = await import('../lib/d');",
        "  const e = require('../lib/e');",
        "  new Worker(new URL('../lib/worker.ts', import.meta.url));",
        '  return [a(), b, c, d, e];',
        '}',
      ].join('\n'),
      'apps/shop/src/lib/b.ts': 'export const b = process.env.BY_APP_ALIAS;',
      'apps/shop/src/lib/d.ts': 'export const d = process.env.BY_DYNAMIC_IMPORT;',
      'apps/shop/src/lib/e.js': 'module.exports = { e: process.env.BY_REQUIRE };',
      'apps/shop/src/lib/worker.ts': 'postMessage(process.env.BY_WORKER);',
      'packages/util/src/index.ts': 'export const a = () => process.env.BY_BASE_ALIAS;',
      'packages/linked/package.json': '{ "name": "@demo/linked", "main": "index.js" }',
      'packages/linked/index.js': 'exports.c = process.env.BY_LINK;',
      'node_modules/installed/index.js': 'exports.x = process.env.OF_A_PACKAGE;',
    });
    mkdirSync(path.join(root, 'node_modules/@demo'));
    symlinkSync('../../packages/linked', path.join(root, 'node_modules/@demo/linked'));
    const { manifest, notes } = buildManifest(root, EMPTY);
    expect(names(manifest.apps.shop!.runtime)).toEqual(['BY_APP_ALIAS', 'BY_BASE_ALIAS', 'BY_DYNAMIC_IMPORT', 'BY_LINK', 'BY_REQUIRE', 'BY_WORKER']);
    expect(notes).toEqual([]);
  });

  it('gives a shared key to the app that really uses it, through an index that exports everything', () => {
    const { manifest } = build({
      'apps/shop/next.config.js': '',
      'apps/shop/app/page.tsx': "import { title } from '../../../packages/shared';\nexport default () => title();",
      'convex/mail.ts': "import * as shared from '../packages/shared';\nexport const send = () => shared.mail();",
      'packages/shared/index.ts': "export * from './title';\nexport * from './mail';\nexport { unused } from './unused';",
      'packages/shared/title.ts': 'export const title = () => process.env.TITLE;',
      'packages/shared/mail.ts': 'export function mail() {\n  return process.env.MAIL_KEY;\n}\nconst loaded = process.env.AS_IT_LOADS;\nconsole.log(loaded);',
      'packages/shared/unused.ts': 'export const unused = () => process.env.UNUSED;',
    });
    expect(names(manifest.apps.shop!.runtime)).toEqual(['AS_IT_LOADS', 'TITLE']);
    expect(names(manifest.apps.convex!.runtime)).toEqual(['AS_IT_LOADS', 'MAIL_KEY']);
  });

  it('leaves out tests, types and what nothing imports, and says what may be forgotten', () => {
    const { manifest, notes } = build({
      ...NEXT,
      'app/page.tsx': "import type { Shape } from '../lib/shape';\nexport default (shape: Shape) => shape;",
      'app/page.test.tsx': 'console.log(process.env.IN_A_TEST);',
      'lib/shape.ts': 'export type Shape = string;\nexport const read = process.env.ONLY_ITS_TYPE_IS_USED;',
      'lib/sw.ts': 'console.log(process.env.IN_A_SERVICE_WORKER);',
      'scripts/seed.ts': 'console.log(process.env.IN_A_SCRIPT);',
    });
    expect(manifest.apps.web).toEqual({});
    expect(notes.map((note) => note.split(' ')[0])).toEqual(['lib/shape.ts', 'lib/sw.ts']);
  });

  it('counts what a module starts as it loads, though nobody names the result', () => {
    expect(reads("import '../../lib';\nexport const GET = () => 1;", { 'lib/index.ts': "import { listen } from 'some-package';\nconst stop = listen(() => process.env.LISTENING);" })).toEqual(['LISTENING']);
  });

  it('finds the aliases of jsconfig.json and of a tsconfig that is in parts', () => {
    expect(reads("import { a } from '@/lib/a';\nexport const GET = () => a;", { 'jsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }', 'lib/a.ts': 'export const a = process.env.BY_JSCONFIG;' })).toEqual(['BY_JSCONFIG']);
    const parts = { 'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }', 'tsconfig.app.json': '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }' };
    expect(reads("import { a } from '@/lib/a';\nexport const GET = () => a;", { ...parts, 'lib/a.ts': 'export const a = process.env.BY_A_PART;' })).toEqual(['BY_A_PART']);
  });
});

describe('when a variable is read', () => {
  it('by next.config as it builds, and NEXT_PUBLIC_ where Next.js puts the value in', () => {
    const app = web({
      'next.config.ts': 'export default { env: { COMMIT: process.env.CI_COMMIT }, basePath: process.env.BASE_PATH };',
      'app/page.tsx': "export default () => [process.env.NEXT_PUBLIC_URL, process.env['NEXT_PUBLIC_KEY'], process.env.COMMIT, process.env.SECRET];",
      'middleware.ts': 'const { NEXT_PUBLIC_TAKEN } = process.env;\nexport const middleware = () => NEXT_PUBLIC_TAKEN;',
    });
    expect(names(app.build)).toEqual(['BASE_PATH', 'CI_COMMIT', 'NEXT_PUBLIC_KEY', 'NEXT_PUBLIC_URL']);
    // Next.js replaces `process.env.NEXT_PUBLIC_X` and no other way to write it.
    expect(names(app.runtime)).toEqual(['NEXT_PUBLIC_TAKEN', 'SECRET']);
  });

  it('by next.config itself, though its `env` gives the app that name, and no other `env` hides one', () => {
    const page = 'export default () => [process.env.API_URL, process.env.NESTED];';
    const configs = [
      'export default { env: { API_URL: process.env.API_URL }, webpack: { env: { NESTED: 1 } } };',
      'const config = { env: { API_URL: process.env.API_URL } };\nconst other = { env: { NESTED: 1 } };\nmodule.exports = withPlugin(config, other);\ndeclare const withPlugin: any;',
      'export default async function config() {\n  return { env: { API_URL: process.env.API_URL } };\n}',
    ];
    for (const config of configs) {
      expect(web({ 'next.config.ts': config, 'next.config.js': '', 'app/page.tsx': page })).toEqual({ build: { API_URL: { in: ['next.config.ts'] } }, runtime: { NESTED: { in: ['app/page.tsx'] } } });
    }
  });

  it('by Convex always as it runs, NEXT_PUBLIC_ or not', () => {
    const { manifest } = build({
      'convex/auth.config.ts': 'export default { providers: [{ domain: process.env.CONVEX_SITE_URL, applicationID: process.env.AUTH_ID }] };',
      'convex/http.ts': 'export default process.env.NEXT_PUBLIC_URL;',
      'convex/_generated/api.js': 'exports.api = process.env.GENERATED;',
      'convex/tsconfig.json': '{}',
      'convex/mail.helper.ts': 'export const x = process.env.NOT_A_MODULE;',
    });
    expect(manifest.apps.convex).toEqual({ runtime: { AUTH_ID: { in: ['convex/auth.config.ts'] }, NEXT_PUBLIC_URL: { in: ['convex/http.ts'] } } });
  });

  it('by a Convex directory named in convex.json', () => {
    const { manifest } = build({ 'convex.json': '{ "functions": "backend/functions/" }', 'backend/functions/a.ts': 'export const a = process.env.ELSEWHERE;' });
    expect(names(manifest.apps.convex!.runtime)).toEqual(['ELSEWHERE']);
  });
});

describe('the configuration', () => {
  const FILES: Files = { 'app/page.tsx': "export default () => process.env.TEST_SWITCH === '1';", 'lib/sw.ts': 'console.log(process.env.IN_A_SERVICE_WORKER);' };

  it('declares what an SDK reads, excepts what no deployment sets, and adds an entry', () => {
    expect(
      web(FILES, {
        entries: { web: ['lib/sw.ts'] },
        declare: [
          { app: 'web', tier: 'runtime', names: ['SDK_URL', 'SDK_KEY'], reason: 'the SDK reads both' },
          { app: 'web', tier: 'build', names: ['SDK_URL'], reason: 'and one as it builds' },
        ],
        except: [{ app: 'web', names: ['TEST_SWITCH'], reason: 'tests set it' }],
      }),
    ).toEqual({
      build: { SDK_URL: { declared: 'and one as it builds' } },
      runtime: { IN_A_SERVICE_WORKER: { in: ['lib/sw.ts'] }, SDK_KEY: { declared: 'the SDK reads both' }, SDK_URL: { declared: 'the SDK reads both' } },
      except: { TEST_SWITCH: 'tests set it' },
    });
  });

  it('refuses an entry that no longer matches anything', () => {
    const refused = (config: Partial<EnvConfig>, message: string) => expect(() => build({ ...NEXT, ...FILES }, config)).toThrow(message);
    refused({ declare: [{ app: 'web', tier: 'runtime', names: ['TEST_SWITCH'], reason: 'x' }] }, 'the code of "web" reads it at runtime by itself');
    refused({ except: [{ app: 'web', names: ['GONE'], reason: 'x' }] }, 'excepts GONE, and "web" does not read it');
    refused({ except: [{ app: 'shop', names: ['TEST_SWITCH'], reason: 'x' }] }, 'names the app "shop", and this repository has web');
    refused({ entries: { web: ['lib/gone.ts'] } }, 'there is no such file');
    refused({ entries: { web: ['app/page.tsx'] } }, 'which it starts from already');
  });

  it('refuses a file it does not understand', () => {
    const refused = (content: string, message: string) => expect(() => readEnvConfig(path.join(write({ 'c.json': content }), 'c.json'))).toThrow(message);
    refused('{', 'c.json is not valid JSON');
    expect(() => readEnvConfig('gone.json')).toThrow('gone.json could not be read');
    refused('[]', 'it must be an object');
    refused('{ "decalre": [] }', 'unknown key "decalre"');
    refused('{ "entries": { "web": "a.ts" } }', '"entries" must map an app to a list of files');
    refused('{ "except": {} }', '"except" must be a list');
    refused('{ "except": [{ "app": "web", "names": ["A"] }] }', '"except" item 1 needs "reason"');
    refused('{ "except": [{ "app": "web", "names": ["A-B"], "reason": "x" }] }', '"except" item 1 needs "names", a list of variable names');
    refused('{ "declare": [{ "app": "web", "names": ["A"], "reason": "x", "tier": "deploy" }] }', '"tier" is "build" or "runtime"');
    refused('{ "declare": [{ "app": "web", "names": ["A"], "reason": "x", "value": "y" }] }', '"declare" item 1 has an unknown key "value"');
    refused('{ "except": [{ "app": "web", "names": ["lower_case"], "reason": "x" }] }', '"except" item 1 needs "names", a list of variable names');
    refused('{ "unresolved": [{ "file": "a.ts", "reason": "x" }] }', '"unresolved" item 1 needs either "in", a function, or "import"');
    expect(readEnvConfig(path.join(write({ 'c.json': '{ "//": "a note", "declare": [{ "app": "web", "names": ["A"], "reason": "x" }] }' }), 'c.json')).declare).toEqual([{ app: 'web', tier: 'runtime', names: ['A'], reason: 'x' }]);
  });
});

describe('the manifest', () => {
  it('holds names, and no value or default from the code', () => {
    const { manifest } = build({ ...NEXT, 'app/page.tsx': "const { TOKEN = 'default-in-code' } = process.env;\nexport default () => [TOKEN, process.env.URL ?? 'https://internal.example', process.env.MODE_NAME === 'expected-value'];" });
    expect(names(manifest.apps.web!.runtime)).toEqual(['MODE_NAME', 'TOKEN', 'URL']);
    expect(JSON.stringify(manifest)).not.toMatch(/default-in-code|internal\.example|expected-value/);
  });

  // What stands beside a name can be a default, and CI keeps its logs.
  const LEAK = /sk_test|SECRET|internal/;
  const beside: Array<[string, string]> = [
    ['the values of a table', "const D = { API_KEY: 'sk_test_x', API_HOST: 'https://internal.example' };\nexport const GET = () => Object.entries(D).map((e) => process.env[e[0]] ?? e[1]);"],
    ['a column of a list', "const ROWS = [['API_KEY', 'SECRET_X']];\nexport const GET = () => ROWS.map((row) => process.env[row[0]!] ?? row[1]);"],
    ['a place in a row', "const ROW = ['API_KEY', 'SECRET_X'];\nexport const GET = () => process.env[ROW[0]!] ?? ROW[1];"],
    ['a field of an item', "const ALL = [{ name: 'API_KEY', fallback: 'sk_test_x' }];\nexport const GET = () => ALL.map((one) => process.env[one.name] ?? one.fallback);"],
    ['a text that is no name', "export const GET = (on: boolean) => process.env[on ? 'API_KEY' : 'sk_test_x'];"],
    ['an argument beside the environment', "import { make } from 'some-package';\nexport const client = make(process.env, 'sk_test_x');\nexport const GET = () => client;"],
    ['a quoted name for the function', "const table = { 'sk_test_x': (name: string) => process.env[name] };\nexport const GET = () => table;"],
  ];
  it.each(beside)('and says nothing more when it cannot follow: %s', (_what, code) => {
    const { manifest, problems, notes } = build({ ...NEXT, 'app/api/route.ts': code });
    expect(problems).toHaveLength(1);
    expect(JSON.stringify([manifest, problems, notes])).not.toMatch(LEAK);
  });

  it('and quotes no file it cannot parse', () => {
    for (const file of ['convex.json', 'package.json']) {
      const broken = () => build({ ...NEXT, 'app/page.tsx': "import a from 'a';\nexport default a;", [file]: '{ "key": sk_test_x' });
      expect(broken).toThrow(`${file} is not valid JSON`);
      expect(broken).not.toThrow(LEAK);
    }
  });

  it('does not change when a line moves, and is sorted by code unit', () => {
    const code = 'export default () => [process.env.B_2, process.env.B1, process.env.A];';
    const before = build({ ...NEXT, 'app/page.tsx': code, 'app/a/page.tsx': code });
    const after = build({ ...NEXT, 'app/page.tsx': `// moved\n\n${code}`, 'app/a/page.tsx': code });
    expect(JSON.stringify(after.manifest)).toBe(JSON.stringify(before.manifest));
    expect(names(before.manifest.apps.web!.runtime)).toEqual(['A', 'B1', 'B_2']);
    expect(before.manifest.apps.web!.runtime!.A!.in).toEqual(['app/a/page.tsx', 'app/page.tsx']);
  });

  it('refuses two apps of one name, and a directory with no app', () => {
    expect(() => build({ 'apps/web/next.config.js': '', 'sites/web/next.config.js': '' })).toThrow('two apps are called "web": apps/web, sites/web');
    expect(() => build({ 'package.json': '{}' })).toThrow('no Next.js, Convex or Vite app');
  });

  it('is compared variable by variable', () => {
    const before = { apps: { web: { runtime: { GONE: {}, SAME: { in: ['a.ts'] }, MOVED: { in: ['a.ts'] } } } } };
    const after = { apps: { web: { runtime: { SAME: { in: ['a.ts'] }, MOVED: { in: ['b.ts'] }, NEW: {} } } } };
    expect(changes(before, after)).toEqual(['- web, runtime: GONE', '~ web, runtime: MOVED', '+ web, runtime: NEW']);
    expect(changes(before, before)).toEqual(['only its layout differs']);
  });
});
