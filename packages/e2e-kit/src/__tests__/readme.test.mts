import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { expect, it } from 'vitest';

// The guard is the reader's to copy, so what the README prints has to work.

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
const source = /```ts\n(\/\/ standIn\.ts\n[\s\S]*?)```/.exec(readme)![1]!;
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { standIn } = (await import(`data:text/javascript,${encodeURIComponent(outputText)}`)) as {
  standIn: (name: string, address: string | undefined, env: { switch: string | undefined; deployment: string | undefined }) => string | undefined;
};

const LOCAL = { switch: 'true', deployment: 'http://127.0.0.1:3210' };

it('uses the stand-in in a test on this machine', () => {
  expect(standIn('URL', 'http://127.0.0.1:4602/', LOCAL)).toBe('http://127.0.0.1:4602');
  expect(standIn('URL', 'http://localhost:4602', { ...LOCAL, deployment: 'http://localhost:3000' })).toBe('http://localhost:4602');
});

it('uses the service where nothing is set', () => {
  expect(standIn('URL', undefined, { switch: undefined, deployment: 'https://db.example.com' })).toBeUndefined();
  expect(standIn('URL', '', { ...LOCAL, switch: undefined })).toBeUndefined();
  expect(standIn('URL', undefined, { ...LOCAL, switch: 'false' })).toBeUndefined();
});

it.each([
  ['without the switch', 'http://127.0.0.1:4602', { ...LOCAL, switch: undefined }, 'E2E_STAND_INS is not "true"'],
  ['with the switch off', 'http://127.0.0.1:4602', { ...LOCAL, switch: 'false' }, 'E2E_STAND_INS is not "true"'],
  ['with a switch that is almost on', undefined, { ...LOCAL, switch: '1' }, 'must be "true", "false" or nothing'],
  // The app would call the real service in the middle of a test.
  ['without an address', undefined, LOCAL, 'URL must be an address on this machine'],
  ['with the empty address of a stand-in that did not start', '', LOCAL, 'URL must be an address on this machine'],
  ['on a real deployment', 'http://127.0.0.1:4602', { ...LOCAL, deployment: 'https://db.example.com' }, 'not on this machine'],
  ['on a real deployment with only the switch', undefined, { ...LOCAL, deployment: 'https://db.example.com' }, 'not on this machine'],
  ['on a deployment that does not say where it is', 'http://127.0.0.1:4602', { ...LOCAL, deployment: undefined }, 'not on this machine'],
  ['with a stand-in elsewhere', 'http://10.0.0.5:4602', LOCAL, 'must be an address on this machine'],
  ['with something that is no address', '127.0.0.1', LOCAL, 'must be an address on this machine'],
])('throws %s', (_what, address, env, message) => {
  expect(() => standIn('URL', address, env)).toThrow(message);
});
