import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, beforeAll, expect, it } from 'vitest';

// The packed tarball, installed into an app, and loaded the ways an app loads it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');
const NAMES = ['MODELS', 'costOf', 'findModel', 'priceAt', 'toCents', 'toUsd'];

let temp: string;
let app: string;
let installed: string;

function run(command: string, args: string[], cwd = app): string {
  // Without what an npm script or a git hook around this suite sets.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|NODE_OPTIONS$)/i.test(name)));
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function node(file: string, source: string): unknown {
  writeFileSync(path.join(app, file), source);
  return JSON.parse(run(process.execPath, [file]));
}

beforeAll(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'llm-pricing ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'llm-pricing');
}, 120_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/[a-z-]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
});

it('loads with require, as Jest loads it in a CommonJS app', () => {
  expect(node('app.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/llm-pricing')).sort()));`)).toEqual(NAMES);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${NAMES.join(', ')} } from '@monkilabs/llm-pricing';
       const speech = { provider: 'google', model: 'gemini-3.8-flash-tts' };
       const cost = costOf({ ...speech, at: Date.UTC(2027, 0, 1), usage: { input: 0, output: 250 } });
       console.log(JSON.stringify([toUsd(cost.nanoUsd), toCents(cost.nanoUsd), priceAt(speech, new Date()).ok, MODELS.includes(findModel(speech))]));`,
    ),
  ).toEqual([0.0045, 0.45, true, true]);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { costOf, toCents, type CostProblem, type Provider, type Usage } from '@monkilabs/llm-pricing';
     export function cents(provider: Provider, model: string, usage: Usage | undefined): number | CostProblem {
       const cost = costOf({ provider, model, usage, at: new Date() });
       // @ts-expect-error -- a call without a cost has none to read, so it is read after the check
       void cost.nanoUsd;
       return cost.ok ? toCents(cost.nanoUsd) : cost.reason;
     }
     // @ts-expect-error -- the moment of the call cannot be forgotten
     void costOf({ provider: 'openai', model: 'gpt-6-luna', usage: { input: 1 } });
     // @ts-expect-error -- nor can the vendor's own name for something stand in for one of these
     export const usage: Usage = { prompt_tokens: 1 };\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022'], strict: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

it('does what the README says, by the README\'s own code', () => {
  const blocks = [...readFileSync(path.join(PACKAGE, 'README.md'), 'utf8').matchAll(/```ts\n(.*?)```/gs)].map(([, code]) => code!);
  const [call, usage, sum, prices, ...more] = blocks as [string, string, string, string, ...string[]];
  expect(more).toEqual([]);
  writeFileSync(
    path.join(app, 'readme.mts'),
    `declare const console: { log(...line: unknown[]): void; error(...line: unknown[]): void };
     interface OpenAIUsage { input_tokens: number; input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }; output_tokens: number }
     interface AnthropicUsage { input_tokens: number; cache_read_input_tokens: number | null; cache_creation_input_tokens: number | null; output_tokens: number }
     const startedAt = new Date();
     const calls: { nanoUsd: number }[] = [];
     const save = async (row: { nanoUsd: number }): Promise<void> => void calls.push(row);
     ${[call, usage, sum, prices].join('\n')}
     console.log(JSON.stringify([
       openaiUsage({ input_tokens: 12_000, input_tokens_details: { cached_tokens: 4_000, cache_write_tokens: 7_000 }, output_tokens: 9 }),
       openaiUsage({ input_tokens: 12, output_tokens: 9 }),
       anthropicUsage({ input_tokens: 50, cache_read_input_tokens: 100_000, cache_creation_input_tokens: null, output_tokens: 9 }),
       today.ok, Array.isArray(announced),
     ]));`,
  );
  const compilerOptions = { module: 'nodenext', target: 'es2022', lib: ['es2022'], strict: true, noUncheckedIndexedAccess: true, types: [] };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['readme.mts'] }));
  run(process.execPath, [TSC, '-p', '.']);
  const [dollars, answers] = run(process.execPath, ['readme.mjs']).trim().split('\n');
  // 1,200 × $0.10, 4,000 × $0.01 and 350 × $0.50 a million.
  expect(dollars).toBe('0.000335 0.0335');
  expect(JSON.parse(answers!)).toEqual([
    { input: 1_000, cachedInput: 4_000, cacheWrite30m: 7_000, output: 9 },
    { input: 12, cachedInput: 0, cacheWrite30m: 0, output: 9 },
    { input: 50, cachedInput: 100_000, cacheWrite5m: null, output: 9 },
    true,
    true,
  ]);
});

it('needs the language alone, as in Convex or a browser', () => {
  // An empty realm: no Node module, no `process`, no `Buffer`, no `fetch`.
  const context = vm.createContext({});
  const load = (file: string): Record<string, unknown> => {
    const module = { exports: {} as Record<string, unknown> };
    const require = (id: string) => {
      if (!id.startsWith('./')) throw new Error(`${file} needs ${id}`);
      return load(path.join(path.dirname(file), id));
    };
    vm.runInContext(`(function (exports, require, module) {${readFileSync(file, 'utf8')}\n})`, context)(module.exports, require, module);
    return module.exports;
  };
  const costOf = load(path.join(installed, 'dist', 'index.js'))['costOf'] as (call: object) => object;
  expect(costOf({ provider: 'openai', model: 'gpt-6-luna', at: Date.UTC(2026, 11, 25), usage: { input: 0, output: 2 } })).toMatchObject({ ok: true, nanoUsd: 1_000 });
});
