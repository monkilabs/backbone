import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

// The packed tarball in an app, with the config the README shows, run by
// ESLint's own command.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');
const NAMES = ['accessibility', 'ignores', 'javascript', 'reactHooks', 'testFiles', 'tests', 'typescript'];

let app: string;

function run(command: string, args: string[], cwd = app) {
  // Without what an npm script or a git hook around this suite sets.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|NODE_OPTIONS$)/i.test(name)));
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env });
  if (r.error) throw r.error;
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
function ok(...args: Parameters<typeof run>): string {
  const { code, out } = run(...args);
  if (code !== 0) throw new Error(`${args[0]} ${args[1].join(' ')} exited ${code}\n${out}`);
  return out;
}
function write(files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    writeFileSync(path.join(app, file), content);
  }
}

beforeAll(() => {
  // Inside the package, so that the app finds ESLint and the plugins in the
  // package's node_modules, and the test needs no network.
  app = mkdtempSync(path.join(PACKAGE, '.installed-'));
  ok('npm', ['run', 'build'], PACKAGE);
  ok('npm', ['pack', '--ignore-scripts', '--pack-destination', app], PACKAGE);
  const installed = path.join(app, 'node_modules', '@monkilabs', 'eslint-config');
  mkdirSync(installed, { recursive: true });
  ok('tar', ['-xzf', readdirSync(app).find((name) => name.endsWith('.tgz'))!, '-C', installed, '--strip-components', '1']);
  write({ 'package.json': '{ "name": "app", "private": true }' });
}, 120_000);

afterAll(() => {
  if (app) rmSync(app, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence', () => {
  const files = readdirSync(path.join(app, 'node_modules/@monkilabs/eslint-config'), { recursive: true, encoding: 'utf8' });
  expect(files.sort()).toEqual(['LICENSE', 'README.md', 'dist', 'dist/index.d.ts', 'dist/index.js', 'package.json']);
});

it('depends on every module it loads', () => {
  const code = readFileSync(path.join(app, 'node_modules/@monkilabs/eslint-config/dist/index.js'), 'utf8');
  const { dependencies } = JSON.parse(readFileSync(path.join(PACKAGE, 'package.json'), 'utf8')) as { dependencies: object };
  expect([...code.matchAll(/require\("([^"]+)"\)/g)].map((found) => found[1]).sort()).toEqual(Object.keys(dependencies).sort());
});

// npm's latest TypeScript is newer than typescript-eslint takes. Beyond that
// range npm would install this package, and ESLint would stop at its first file.
it('asks for a TypeScript that typescript-eslint works with', () => {
  const peers = (file: string) => (JSON.parse(readFileSync(path.join(PACKAGE, file), 'utf8')) as { peerDependencies: Record<string, string> }).peerDependencies;
  const below = (range: string) => /<\S+$/.exec(range)?.[0];
  const { typescript } = peers('node_modules/@typescript-eslint/eslint-plugin/package.json');
  expect(below(typescript!)).toBeDefined();
  expect(below(peers('package.json').typescript!)).toBe(below(typescript!));
});

it('loads with require and, by name, with import', () => {
  write({
    'app.cjs': "console.log(JSON.stringify(Object.keys(require('@monkilabs/eslint-config')).sort()));",
    'app.mjs': `import { ${NAMES.join(', ')} } from '@monkilabs/eslint-config'; console.log(JSON.stringify([${NAMES.join(', ')}].map((part) => typeof part)));`,
  });
  expect(JSON.parse(ok(process.execPath, ['app.cjs']))).toEqual(NAMES);
  expect(JSON.parse(ok(process.execPath, ['app.mjs']))).toEqual(NAMES.map(() => 'object'));
});

it.each(['eslint', 'eslint-9'])('works as the README sets it up: %s', (eslint) => {
  const readme = readFileSync(path.join(PACKAGE, 'README.md'), 'utf8');
  const config = /```js\n(\/\/ eslint\.config\.mjs\n[\s\S]*?)```/.exec(readme)![1]!;
  write({
    'eslint.config.mjs': config,
    'src/page.tsx': 'export const Page = () => <img src="/a.png" />;\n',
    'src/page.jsx': 'export const Page = () => <img src="/a.png" />;\n',
    'src/page.test.tsx': "jest.mock('./a', () => require('./b'));\n",
    'src/fine.ts': 'export const one = 1;\n',
    'dist/built.ts': 'var a: any;\n',
    'data/export.ts': 'var a: any;\n',
  });
  const { code, out } = run(process.execPath, [path.join(PACKAGE, 'node_modules', eslint, 'bin/eslint.js'), 'src', 'data', 'dist', '--no-error-on-unmatched-pattern', '--no-warn-ignored', '--format', 'json']);
  expect(code, out).toBe(1);
  const results = JSON.parse(out) as { filePath: string; messages: { ruleId: string }[] }[];
  expect(Object.fromEntries(results.map((r) => [path.relative(app, r.filePath), r.messages.map((m) => m.ruleId)]))).toEqual({
    'src/fine.ts': [],
    'src/page.jsx': ['jsx-a11y/alt-text'],
    'src/page.test.tsx': [],
    'src/page.tsx': ['jsx-a11y/alt-text'],
  });
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  write({
    [file]: `import type { Linter } from 'eslint';
     import { accessibility, ignores, testFiles, typescript } from '@monkilabs/eslint-config';
     const config: Linter.Config[] = [
       ignores,
       typescript,
       { ...accessibility, rules: { ...accessibility.rules, 'jsx-a11y/no-autofocus': 'off' } },
       { files: testFiles, rules: { '@typescript-eslint/no-explicit-any': 'off' } },
     ];
     export default config;
     // @ts-expect-error -- a part is one object, not a list to spread
     export const wrong = [...typescript];\n`,
    'tsconfig.json': JSON.stringify({ compilerOptions: { ...options, target: 'es2022', lib: ['es2022'], strict: true, noEmit: true, types: [], skipLibCheck: true }, files: [file] }),
  });
  ok(process.execPath, [TSC, '-p', '.']);
});
