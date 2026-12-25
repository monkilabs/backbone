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

/** A repository that is one Next.js app. */
const NEXT: Files = { 'next.config.js': 'module.exports = {};\n' };
function web(files: Files, config?: Partial<EnvConfig>): AppManifest {
  const { manifest, problems } = build({ ...NEXT, ...files }, config);
  expect(problems).toEqual([]);
  return manifest.apps.web!;
}
const names = (part: object | undefined) => Object.keys(part ?? {});
/** What a route handler with this code reads while the app runs. */
const reads = (code: string, files: Files = {}) => names(web({ 'app/api/route.ts': code, ...files }).runtime);
/** Whether the code can do without `KEY`. */
const required = (code: string, files: Files = {}) => web({ 'app/api/route.ts': code, ...files }).runtime?.KEY?.required;

describe('the ways to read a variable', () => {
  const ways: Array<[string, string, string[]]> = [
    ['process.env.X', 'export const GET = () => process.env.PLAIN;', ['PLAIN']],
    ["process.env['X']", "export const GET = () => process.env['BRACKETS'];", ['BRACKETS']],
    ['optional chaining', 'export const GET = () => process.env?.CHAINED;', ['CHAINED']],
    ['process of globalThis', 'export const GET = () => globalThis.process?.env?.GLOBAL;', ['GLOBAL']],
    ['process from node:process', "import process from 'node:process';\nexport const GET = () => process.env.IMPORTED;", ['IMPORTED']],
    ['env from node:process', "import { env } from 'node:process';\nexport const GET = () => env.IMPORTED;", ['IMPORTED']],
    ['destructuring', "export function GET() {\n  const { FIRST, SECOND: second, THIRD = 'x', ['FOURTH']: fourth } = process.env;\n  return [FIRST, second, THIRD, fourth];\n}", ['FIRST', 'FOURTH', 'SECOND', 'THIRD']],
    ['destructuring process', 'const { env: { NESTED }, env } = process;\nexport const GET = () => [NESTED, env.BESIDE];', ['BESIDE', 'NESTED']],
    ['another name for it', 'const env = process.env;\nexport const GET = () => env.ALIASED;', ['ALIASED']],
    ['another name, assigned later', 'let env;\nenv = process.env;\nexport const GET = () => env.ALIASED;', ['ALIASED']],
    ['a parameter that defaults to it', 'const url = (env = process.env) => env.FROM_DEFAULT;\nexport const GET = () => url();', ['FROM_DEFAULT']],
    ['a function that gets it', 'const url = (env: any) => env.HANDED_ON;\nexport const GET = () => url(process.env);', ['HANDED_ON']],
    ['a function that returns it', 'const all = () => process.env;\nexport const GET = () => all().RETURNED;', ['RETURNED']],
    ["'X' in process.env", "export const GET = () => 'IS_SET' in process.env;", ['IS_SET']],
    ['Object.hasOwn', "export const GET = () => Object.hasOwn(process.env, 'IS_SET');", ['IS_SET']],
    ['a wrapper that gets the name', "function read(name: string) {\n  return process.env[name];\n}\nexport const GET = () => [read('WRAPPED'), read('TOO')];", ['TOO', 'WRAPPED']],
    ['a wrapper around a wrapper', "const read = (name: string) => process.env[name];\nconst must = (key: string) => read(key) ?? fail(key);\ndeclare function fail(key: string): never;\nexport const GET = () => must('DEEP');", ['DEEP']],
    ['a wrapper that is a method', "class Settings {\n  get(name: string) {\n    return process.env[name];\n  }\n}\nconst settings = new Settings();\nexport const GET = () => settings.get('METHOD');", ['METHOD']],
    ['a name in a constant', "const NAME = 'CONSTANT';\nexport const GET = () => process.env[NAME];", ['CONSTANT']],
    ['a name put together', "const read = (name: string) => process.env[`PREFIX_${name}`] ?? process.env['OLD_' + name];\nexport const GET = () => read('URL');", ['OLD_URL', 'PREFIX_URL']],
    ['either of two names', "export const GET = (on: boolean) => process.env[on ? 'WHEN_ON' : 'WHEN_OFF'];", ['WHEN_OFF', 'WHEN_ON']],
    ['a list of names, in a loop', "const NAMES = ['ONE', 'TWO'] as const;\nexport function GET() {\n  for (const name of NAMES) if (!process.env[name]) return name;\n}", ['ONE', 'TWO']],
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
      'apps/phone/vite.config.ts': 'export default { base: process.env.BASE_PATH };',
      'apps/phone/index.html': '<script type="module" src="/src/main.ts"></script>',
      'apps/phone/src/main.ts': "const { VITE_TAKEN } = import.meta.env;\nconsole.log(import.meta.env.VITE_URL, import.meta.env['VITE_KEY'], VITE_TAKEN, import.meta.env.MODE);",
    });
    // The value is in the bundle once it is built, so a Vite app has nothing at runtime.
    expect(names(manifest.apps.phone)).toEqual(['build']);
    expect(names(manifest.apps.phone!.build)).toEqual(['BASE_PATH', 'VITE_KEY', 'VITE_TAKEN', 'VITE_URL']);
  });

  it('nothing that only looks like one', () => {
    const code = [
      '// process.env.IN_A_COMMENT',
      "const text = 'process.env.IN_A_STRING';",
      'type Env = typeof process.env.IN_A_TYPE;',
      'const request = { env: { OTHER: 1 } };',
      'process.env.WRITTEN = "1";',
      'delete process.env.DELETED;',
      'export const GET = () => [text, request.env.OTHER, process.pid, process.env.NODE_ENV, process.env.NEXT_RUNTIME];',
    ].join('\n');
    expect(web({ 'app/api/route.ts': code })).toEqual({});
  });
});

describe('a read that cannot be followed', () => {
  const problems = (code: string, config?: Partial<EnvConfig>) => build({ ...NEXT, 'app/api/route.ts': code }, config).problems;

  const blind: Array<[string, string, string]> = [
    ['a name from outside', 'export const GET = (request: Request) => process.env[request.url];', 'process.env[request.url]'],
    ['a wrapper with one name from outside', "const read = (name: string) => process.env[name];\nexport const GET = (request: Request) => [read('KNOWN'), read(request.url)];", 'process.env[name]'],
    ['a list that takes more', 'const more: string[] = [];\nexport const GET = () => [...more, ...load()].map((name) => process.env[name]);\ndeclare function load(): string[];', 'process.env[name]'],
    ['the whole environment in a copy', 'export const GET = () => ({ ...process.env });', '...process.env'],
    ['the whole environment for a package', "import { parse } from 'some-parser';\nexport const GET = () => parse(process.env);", 'parse(process.env)'],
    ['the rest of a destructuring', 'const { KNOWN, ...rest } = process.env;\nexport const GET = () => [KNOWN, rest];', '{ KNOWN, ...rest }'],
    ['process handed on', "import { start } from 'some-package';\nexport const GET = () => start(process);", 'start(process)'],
    ['a module chosen while running', 'export const GET = (name: string) => import(name);', 'import(name)'],
  ];
  it.each(blind)('is a problem: %s', (_what, code, shown) => {
    const found = problems(code);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^app\/api\/route\.ts: /);
    expect(found[0]!.split('\n')[0]).toBe(`app/api/route.ts: ${shown}`);
    expect(found[0]).toContain('(web, runtime)');
  });

  it('still counts the names it does find', () => {
    const { manifest } = build({ ...NEXT, 'app/api/route.ts': blind[1]![1] });
    expect(names(manifest.apps.web!.runtime)).toEqual(['KNOWN']);
  });

  it('is accepted once the configuration explains that very read, and stays visible', () => {
    const code = 'export const GET = (request: Request) => process.env[request.url];';
    const entry = { file: 'app/api/route.ts', code: 'process.env[request.url]', reason: 'an admin page that shows one setting' };
    expect(web({ 'app/api/route.ts': code }, { unresolved: [entry] }).unresolved).toEqual({ 'app/api/route.ts: process.env[request.url]': entry.reason });
    expect(problems(`${code}\nexport const POST = (request: Request) => process.env[request.method];`, { unresolved: [entry] })).toHaveLength(1);
    expect(() => problems('export const GET = () => 1;', { unresolved: [entry] })).toThrow('there is no such read that needs it');
  });

  it('is not one when a program the code starts inherits the environment', () => {
    expect(reads("import { execFileSync } from 'node:child_process';\nexport const GET = () => execFileSync('git', ['log'], { env: { ...process.env, LANG: process.env.OWN } });")).toEqual(['OWN']);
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

  it('notes an import of its own code that leads nowhere', () => {
    const { notes } = build({ ...NEXT, 'app/page.tsx': "import { prompts } from './prompts.generated';\nimport './page.css';\nexport default () => prompts;" });
    expect(notes).toEqual(['not found, so not followed: ./prompts.generated in app/page.tsx']);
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

describe('whether the code can do without it', () => {
  const answers: Array<[boolean | undefined, string, string]> = [
    [true, 'an error is thrown', "export function GET() {\n  const key = process.env.KEY;\n  if (!key) throw new Error('KEY');\n  return key;\n}"],
    [true, 'the fallback throws', "export const GET = () => process.env.KEY ?? fail('KEY');\nfunction fail(name: string): never {\n  throw new Error(name);\n}"],
    [true, 'a wrapper throws', "const must = (name: string) => {\n  const value = process.env[name];\n  if (value === undefined) throw new Error(name);\n  return value;\n};\nexport const GET = () => must('KEY');"],
    [true, '`!` says it is there', 'export const GET = () => new URL(process.env.KEY!);'],
    [true, '`as string` says so too', 'export const GET = () => new URL(process.env.KEY as string);'],
    [true, 'missing ones are collected, then thrown', "export function GET() {\n  const missing: string[] = [];\n  for (const name of ['KEY']) if (!process.env[name]) missing.push(name);\n  if (missing.length > 0) throw new Error(missing.join());\n}"],
    [true, 'one read of two needs it', "export const GET = () => process.env.KEY ?? 'x';\nexport const POST = () => new URL(process.env.KEY!);"],
    [false, 'there is a fallback', "export const GET = () => process.env.KEY ?? 'x';"],
    [false, 'a destructuring has a default', "const { KEY = 'x' } = process.env;\nexport const GET = () => KEY;"],
    [false, 'it is a switch', "export const GET = () => (process.env.KEY === '1' ? 'on' : 'off');"],
    [false, 'the request is refused', "export function GET() {\n  const key = process.env.KEY;\n  if (!key) return new Response(null, { status: 503 });\n  return check(key);\n}\ndeclare function check(key: string): Response;"],
    [false, 'a feature stays off', 'export function GET() {\n  const key = process.env.KEY;\n  if (key) start(key);\n}\ndeclare function start(key: string): void;'],
    [undefined, 'a package gets whatever is there', "import { client } from 'some-package';\nexport const GET = () => client(process.env.KEY);"],
    [undefined, 'null stands in for it', 'export const GET = () => process.env.KEY ?? null;'],
  ];
  it.each(answers)('%s: %s', (expected, _why, code) => {
    expect(required(code)).toBe(expected);
  });

  it('is told apart for two calls of one wrapper', () => {
    const app = web({ 'app/api/route.ts': "const read = (name: string) => process.env[name];\nexport const GET = () => [read('MUST')!, read('MAY') ?? 'x', read('OPEN')];" });
    expect(app.runtime).toEqual({ MAY: { required: false, in: ['app/api/route.ts'] }, MUST: { required: true, in: ['app/api/route.ts'] }, OPEN: { in: ['app/api/route.ts'] } });
  });
});

describe('the configuration', () => {
  const FILES: Files = { 'app/page.tsx': "export default () => process.env.TEST_SWITCH === '1';", 'lib/sw.ts': 'console.log(process.env.IN_A_SERVICE_WORKER);' };

  it('declares what an SDK reads, excepts what no deployment sets, and adds an entry', () => {
    expect(
      web(FILES, {
        entries: { web: ['lib/sw.ts'] },
        declare: [
          { app: 'web', tier: 'runtime', names: ['SDK_URL', 'SDK_KEY'], required: true, reason: 'the SDK reads both' },
          { app: 'web', tier: 'build', names: ['SDK_URL'], reason: 'and one as it builds' },
        ],
        except: [{ app: 'web', names: ['TEST_SWITCH'], reason: 'tests set it' }],
      }),
    ).toEqual({
      build: { SDK_URL: { declared: 'and one as it builds' } },
      runtime: { IN_A_SERVICE_WORKER: { in: ['lib/sw.ts'] }, SDK_KEY: { required: true, declared: 'the SDK reads both' }, SDK_URL: { required: true, declared: 'the SDK reads both' } },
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
    refused('{', 'could not be read as JSON');
    refused('[]', 'it must be an object');
    refused('{ "decalre": [] }', 'unknown key "decalre"');
    refused('{ "entries": { "web": "a.ts" } }', '"entries" must map an app to a list of files');
    refused('{ "except": {} }', '"except" must be a list');
    refused('{ "except": [{ "app": "web", "names": ["A"] }] }', '"except" item 1 needs "reason"');
    refused('{ "except": [{ "app": "web", "names": ["A-B"], "reason": "x" }] }', '"except" item 1 needs "names", a list of variable names');
    refused('{ "declare": [{ "app": "web", "names": ["A"], "reason": "x", "tier": "deploy" }] }', '"tier" is "build" or "runtime"');
    refused('{ "declare": [{ "app": "web", "names": ["A"], "reason": "x", "value": "y" }] }', '"declare" item 1 has an unknown key "value"');
    expect(readEnvConfig(path.join(write({ 'c.json': '{ "//": "a note", "declare": [{ "app": "web", "names": ["A"], "reason": "x" }] }' }), 'c.json')).declare).toEqual([{ app: 'web', tier: 'runtime', names: ['A'], reason: 'x' }]);
  });
});

describe('the manifest', () => {
  it('holds names, and no value or default from the code', () => {
    const { manifest } = build({ ...NEXT, 'app/page.tsx': "const { TOKEN = 'default-in-code' } = process.env;\nexport default () => [TOKEN, process.env.URL ?? 'https://internal.example', process.env.MODE_NAME === 'expected-value'];" });
    expect(names(manifest.apps.web!.runtime)).toEqual(['MODE_NAME', 'TOKEN', 'URL']);
    expect(JSON.stringify(manifest)).not.toMatch(/default-in-code|internal\.example|expected-value/);
  });

  it('does not change when a line moves, and is sorted by code unit', () => {
    const code = 'export default () => [process.env.b, process.env.B_2, process.env.B1, process.env.A];';
    const before = build({ ...NEXT, 'app/page.tsx': code, 'app/a/page.tsx': code });
    const after = build({ ...NEXT, 'app/page.tsx': `// moved\n\n${code}`, 'app/a/page.tsx': code });
    expect(JSON.stringify(after.manifest)).toBe(JSON.stringify(before.manifest));
    expect(names(before.manifest.apps.web!.runtime)).toEqual(['A', 'B1', 'B_2', 'b']);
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
