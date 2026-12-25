import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The packed tarball, installed into an app that has a `convex` of its own, and
// loaded the ways an app loads it: by Node, by Convex's bundler and by Jest.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const BIN = path.join(PACKAGE, 'node_modules');

/** What each entry point exports, but for its types. */
const PRODUCTION = {
  errors: ['errorCode', 'errorText'],
  eslint: ['codedErrorSyntax'],
  'rate-limit': ['assertWindowKept', 'evaluateRateLimit', 'rateLimitWaitMs'],
  schema: ['idsIn', 'tableListProblems', 'tablesHoldingIdOf'],
  seeding: ['assertSeedingAllowed', 'isLoopbackUrl'],
  telegram: ['escapeHtml', 'layOutAlert', 'withoutAddresses'],
  timing: ['constantTimeEqual', 'noSoonerThan'],
  unsubscribe: ['readShortToken', 'readToken', 'signShortToken', 'signToken'],
};
const TESTING = {
  testing: ['FUNCTION_KIND', 'READ_LIMITS', 'checkValue', 'createFakeConvex', 'isPublic', 'kindOf', 'refName'],
  'testing/api': ['api', 'internal'],
  'testing/server': ['action', 'httpAction', 'internalAction', 'internalMutation', 'internalQuery', 'mutation', 'query'],
};
const ENTRIES = Object.entries({ ...PRODUCTION, ...TESTING });

let temp: string;
let app: string;
let installed: string;

function run(command: string, args: string[], cwd = app): string {
  // Without what an npm script or a git hook around this suite sets.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|VITEST|NODE_ENV$|NODE_OPTIONS$)/i.test(name)));
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout + r.stderr;
}

function node(file: string, source: string): unknown {
  writeFileSync(path.join(app, file), source);
  return JSON.parse(run(process.execPath, [file]));
}

/** Bundles `source` as Convex bundles a module for its own runtime. */
async function bundle(source: string, format: 'esm' | 'iife' = 'esm') {
  const { metafile, outputFiles } = await build({
    stdin: { contents: source, resolveDir: app, loader: 'ts' },
    bundle: true,
    write: false,
    metafile: true,
    platform: 'browser',
    format,
    globalName: 'bundled',
    target: 'esnext',
    conditions: ['convex', 'module'],
  });
  return { code: outputFiles[0]!.text, files: Object.keys(metafile.inputs) };
}

beforeAll(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'convex-kit ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  // The peer is linked below, rather than fetched.
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', '--legacy-peer-deps', path.join(temp, tarball)]);
  symlinkSync(path.join(BIN, 'convex'), path.join(app, 'node_modules', 'convex'));
  installed = path.join(app, 'node_modules', '@monkilabs', 'convex-kit');
}, 120_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing but the app’s convex', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/(esm|cjs)\/(testing\/)?[a-zA-Z]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'dist/esm/package.json', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.')).sort()).toEqual(['@monkilabs', 'convex']);
  const { exports, dependencies, peerDependencies } = JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8')) as Record<string, object | undefined>;
  expect([dependencies, Object.keys(peerDependencies!)]).toEqual([undefined, ['convex']]);
  expect(Object.keys(exports!).sort()).toEqual([...ENTRIES.map(([entry]) => `./${entry}`), './package.json'].sort());
});

it('has the same exports by require and by import', () => {
  const byRequire = `console.log(JSON.stringify(${JSON.stringify(ENTRIES.map(([entry]) => entry))}.map((entry) => Object.keys(require('@monkilabs/convex-kit/' + entry)).sort())));`;
  const byImport = `console.log(JSON.stringify(await Promise.all(${JSON.stringify(ENTRIES.map(([entry]) => entry))}.map(async (entry) => Object.keys(await import('@monkilabs/convex-kit/' + entry)).sort()))));`;
  const expected = ENTRIES.map(([, names]) => names);
  expect(node('names.cjs', byRequire)).toEqual(expected);
  expect(node('names.mjs', byImport)).toEqual(expected);
});

describe('throws the app’s own ConvexError', () => {
  const REFUSED = `(() => { try { assertSeedingAllowed({ flagName: 'SEED', flag: undefined, deploymentUrl: undefined }); } catch (error) { return [error instanceof ConvexError, error.data.code]; } })()`;

  it('by require and by import', () => {
    expect(node('error.cjs', `const { ConvexError } = require('convex/values'); const { assertSeedingAllowed } = require('@monkilabs/convex-kit/seeding'); console.log(JSON.stringify(${REFUSED}));`)).toEqual([true, 'SeedingNotAllowed']);
    expect(node('error.mjs', `import { ConvexError } from 'convex/values'; import { assertSeedingAllowed } from '@monkilabs/convex-kit/seeding'; console.log(JSON.stringify(${REFUSED}));`)).toEqual([true, 'SeedingNotAllowed']);
  });

  it('in a bundle for Convex, which holds one copy of it', async () => {
    const { code, files } = await bundle(`import { ConvexError } from 'convex/values'; import { assertSeedingAllowed } from '@monkilabs/convex-kit/seeding'; export const result = ${REFUSED};`, 'iife');
    expect(files.filter((file) => file.endsWith('/values/errors.js'))).toHaveLength(1);
    expect(vm.runInNewContext(`${code}; JSON.stringify(bundled.result)`, { URL })).toBe('[true,"SeedingNotAllowed"]');
  });
});

it('keeps the test harness and Node’s modules out of what a production function bundles', async () => {
  // A module of Node's would fail this build: the browser platform has none.
  const source = Object.keys(PRODUCTION).map((entry, i) => `export * as entry${i} from '@monkilabs/convex-kit/${entry}';`);
  const { files } = await bundle(source.join('\n'));
  const own = files.filter((file) => file.includes('@monkilabs/convex-kit/'));
  expect(own.length).toBeGreaterThan(Object.keys(PRODUCTION).length);
  expect(own.filter((file) => file.includes('/testing/') || !file.includes('/dist/esm/'))).toEqual([]);
});

it('needs only Web APIs, as Convex’s runtime has them', async () => {
  const { code } = await bundle(
    `import { signToken, readToken, signShortToken, readShortToken } from '@monkilabs/convex-kit/unsubscribe';
     import { isLoopbackUrl } from '@monkilabs/convex-kit/seeding';
     import { layOutAlert } from '@monkilabs/convex-kit/telegram';
     export async function work() {
       const token = await signToken('a secret', { id: 'žluť' });
       return JSON.stringify([
         await readToken('a secret', token, (payload) => payload),
         await readShortToken('a secret', await signShortToken('a secret', 'lead', 'x1'), ['lead']),
         isLoopbackUrl('http://127.0.0.1:3210'),
         layOutAlert({ headline: 'a < b', source: 'app' }).html,
       ]);
     }`,
    'iife',
  );
  // An empty realm but for these: no `process`, no `Buffer`, no `require`.
  const context = vm.createContext({ crypto, TextEncoder, TextDecoder, btoa, atob, URL });
  const answer = (await vm.runInContext(`${code}; bundled.work()`, context)) as string;
  expect(JSON.parse(answer)).toEqual([{ id: 'žluť' }, { kind: 'lead', id: 'x1' }, true, '<b>a &lt; b</b>\napp']);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { defineSchema, defineTable } from 'convex/server';
     import { v } from 'convex/values';
     import { errorCode } from '@monkilabs/convex-kit/errors';
     import { codedErrorSyntax } from '@monkilabs/convex-kit/eslint';
     import { evaluateRateLimit, type RateWindow } from '@monkilabs/convex-kit/rate-limit';
     import { tableListProblems, tablesHoldingIdOf } from '@monkilabs/convex-kit/schema';
     import { assertSeedingAllowed } from '@monkilabs/convex-kit/seeding';
     import { layOutAlert } from '@monkilabs/convex-kit/telegram';
     import { createFakeConvex, isPublic, type FakeConvex } from '@monkilabs/convex-kit/testing';
     import { internal } from '@monkilabs/convex-kit/testing/api';
     import { query } from '@monkilabs/convex-kit/testing/server';
     import { noSoonerThan } from '@monkilabs/convex-kit/timing';
     import { readShortToken, readToken, signToken } from '@monkilabs/convex-kit/unsubscribe';

     const schema = defineSchema({
       users: defineTable({ name: v.optional(v.string()), photo: v.id('_storage') }),
       orders: defineTable(v.union(v.object({ user: v.id('users') }), v.object({ guest: v.record(v.string(), v.any()) }))),
     });
     const tables: Array<'users' | 'orders'> = tablesHoldingIdOf(schema, '_storage');
     const problems: string[] = tableListProblems(schema, { kept: tables, left: { orders: 'No person.' } }, { personal: ['kept'] });
     // @ts-expect-error -- not one of the lists
     tableListProblems(schema, { kept: tables }, { personal: ['keep'] });

     export async function use(t: FakeConvex): Promise<number> {
       const window: RateWindow = evaluateRateLimit(null, Date.now(), { windowMs: 1, max: 1 }).next;
       const id: string = t.insert('users', { name: 'Ada' });
       const name = await t.run<string>(query, { id }, { userId: id });
       // @ts-expect-error -- the kinds a reader takes are the kinds it answers
       const kind: 'user' | undefined = (await readShortToken('s', 't', ['lead']))?.kind;
       const payload: { id: string } | null = await readToken(['new', 'old'], await signToken('new', { id }), () => ({ id }));
       return noSoonerThan(1, async () => window.count + name.length + problems.length + codedErrorSyntax.length + (payload ? 1 : 0) + (kind ? 1 : 0));
     }
     export const fakeConvex = createFakeConvex({ schema });
     void use(fakeConvex({ seed: { users: [{ name: 'Ada' }] }, functions: { m: { query } } }));
     void [errorCode(new Error('x')), internal, isPublic(query), layOutAlert({ headline: 'h', source: 's' })];
     // @ts-expect-error -- the deployment cannot be forgotten
     assertSeedingAllowed({ flagName: 'SEED', flag: 'true' });\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], strict: true, exactOptionalPropertyTypes: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [path.join(BIN, 'typescript', 'bin', 'tsc'), '-p', '.']);
});

it('runs an app’s functions in a CommonJS Jest suite', () => {
  const files = {
    'jest.config.cjs': `module.exports = {
      testEnvironment: 'node',
      transform: {},
      moduleNameMapper: { '/_generated/server$': '@monkilabs/convex-kit/testing/server', '/_generated/api$': '@monkilabs/convex-kit/testing/api' },
    };`,
    'convex/schema.js': `const { defineSchema, defineTable } = require('convex/server');
      const { v } = require('convex/values');
      module.exports = defineSchema({ orders: defineTable({ user: v.string(), at: v.number() }).index('by_user', ['user', 'at']) });`,
    'convex/orders.js': `const { ConvexError, v } = require('convex/values');
      const { internal } = require('./_generated/api');
      const { action, internalMutation } = require('./_generated/server');
      exports.place = internalMutation({ args: { user: v.string() }, handler: async (ctx, { user }) => {
        const last = await ctx.db.query('orders').withIndex('by_user', (q) => q.eq('user', user)).order('desc').first();
        if (last) throw new ConvexError({ code: 'AlreadyOrdered' });
        return ctx.db.insert('orders', { user, at: Date.now() });
      } });
      exports.buy = action({ args: { user: v.string() }, handler: async (ctx, args) => ctx.runMutation(internal.orders.place, args) });`,
    'convex/orders.test.js': `const { ConvexError } = require('convex/values');
      const { errorCode } = require('@monkilabs/convex-kit/errors');
      const { createFakeConvex, isPublic } = require('@monkilabs/convex-kit/testing');
      const orders = require('./orders');
      const fakeConvex = createFakeConvex({ schema: require('./schema') });
      it('places one order', async () => {
        const t = fakeConvex({ functions: { orders } });
        const id = await t.run(orders.buy, { user: 'ada' });
        expect(t.rows('orders')).toStrictEqual([{ _id: id, _creationTime: expect.any(Number), user: 'ada', at: expect.any(Number) }]);
        const refusal = await t.run(orders.buy, { user: 'ada' }).catch((error) => error);
        expect(refusal).toBeInstanceOf(ConvexError);
        expect(errorCode(refusal)).toBe('AlreadyOrdered');
        await expect(t.run(orders.buy, { user: 1 })).rejects.toThrow(/ArgumentValidationError in orders\\/buy: args\\.user/);
        expect([isPublic(orders.buy), isPublic(orders.place)]).toEqual([true, false]);
      });`,
  };
  mkdirSync(path.join(app, 'convex'));
  for (const [file, source] of Object.entries(files)) writeFileSync(path.join(app, file), source);
  expect(run(process.execPath, [path.join(BIN, 'jest', 'bin', 'jest.js'), '--ci', '--no-cache', '--runInBand'])).toContain('Tests:       1 passed, 1 total');
});
