import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, beforeAll, expect, it } from 'vitest';

// The packed tarball, installed into an app, and loaded the ways an app loads it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');
const NAMES = ['clientIp', 'verifyTurnstile', 'visitorKey'];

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
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'turnstile ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'turnstile');
}, 120_000);

/** React, which an app that shows the widget has. */
function addReact(): void {
  mkdirSync(path.join(app, 'node_modules', '@types'), { recursive: true });
  for (const name of ['react', '@types/react', 'csstype']) {
    symlinkSync(path.join(PACKAGE, 'node_modules', name), path.join(app, 'node_modules', name));
  }
}

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/[a-z]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
});

it('loads with require, as Jest loads it in a CommonJS app', () => {
  expect(node('app.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/turnstile')).sort()));`)).toEqual(NAMES);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${NAMES.join(', ')} } from '@monkilabs/turnstile';
       const headers = new Headers({ 'cf-connecting-ip': '2001:db8:1:2::9' });
       console.log(JSON.stringify([clientIp(headers), visitorKey(headers), (await verifyTurnstile({ token: 'x', secret: '' })).reason]));`,
    ),
  ).toEqual(['2001:db8:1:2::9', '2001:db8:1:2::/64', 'missing-secret']);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { clientIp, verifyTurnstile, visitorKey, type TurnstileFailure } from '@monkilabs/turnstile';
     export async function check(request: Request, secret: string | undefined, token: unknown): Promise<TurnstileFailure | string> {
       const result = await verifyTurnstile({ token, secret, remoteIp: clientIp(request.headers) });
       // @ts-expect-error -- a failure has no hostname, so it is read after the check
       void result.hostname;
       return result.ok ? visitorKey(request.headers) : result.reason;
     }
     // @ts-expect-error -- the secret cannot be forgotten
     void verifyTurnstile({ token: 'x' });\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], strict: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

it('has the widget for an app with React, marked as a client module', () => {
  addReact();
  expect(node('react.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/turnstile/react')).sort()));`)).toEqual(['TurnstileWidget', 'useTurnstile']);
  // A Next.js server component may import it only with this among the first statements.
  expect(readFileSync(path.join(installed, 'dist', 'react.js'), 'utf8')).toMatch(/^("use strict";\s*)?'use client';/);

  writeFileSync(
    path.join(app, 'form.tsx'),
    `import { TurnstileWidget, useTurnstile, type Turnstile } from '@monkilabs/turnstile/react';
     export function Form({ siteKey }: { siteKey: string | undefined }) {
       const check: Turnstile = useTurnstile(siteKey);
       return <form onSubmit={() => check.renew()}><TurnstileWidget check={check} theme="light" /><button disabled={!check.ready}>{check.problem}</button></form>;
     }\n`,
  );
  for (const options of [
    { module: 'esnext', moduleResolution: 'bundler' },
    { module: 'nodenext', moduleResolution: 'nodenext' },
    { module: 'commonjs', moduleResolution: 'node10' },
  ]) {
    const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], jsx: 'react-jsx', strict: true, noEmit: true, types: [], skipLibCheck: true };
    writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['form.tsx'] }));
    run(process.execPath, [TSC, '-p', '.']);
  }
});

it('needs only Web APIs, as in Convex or an edge function', async () => {
  // An empty realm: no Node module, no `process`, no `Buffer`.
  const context = vm.createContext({ fetch: async () => Response.json({ success: true }), AbortSignal });
  const load = (file: string): Record<string, unknown> => {
    const module = { exports: {} as Record<string, unknown> };
    const require = (id: string) => {
      if (!id.startsWith('./')) throw new Error(`${file} needs ${id}`);
      return load(path.join(path.dirname(file), id));
    };
    vm.runInContext(`(function (exports, require, module) {${readFileSync(file, 'utf8')}\n})`, context)(module.exports, require, module);
    return module.exports;
  };
  const verify = load(path.join(installed, 'dist', 'index.js'))['verifyTurnstile'] as (options: object) => Promise<{ ok: boolean }>;
  expect((await verify({ token: 'x', secret: 's' })).ok).toBe(true);
});
