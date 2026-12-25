import { afterAll, beforeAll, expect, it } from 'vitest';
import { initialize, type Unleash } from 'unleash-client';
import { type Fake, flagDefinitions, startUnleashFake, unleashFake } from '../index.js';
import { quiet } from './quiet.mjs';

quiet();

let fake: Fake;
let sdk: Unleash;
beforeAll(async () => {
  fake = await startUnleashFake({ flags: { 'new-page': true, sale: false } });
  sdk = initialize({ url: `${fake.url}/api`, appName: 'e2e', customHeaders: { authorization: 'e2e' }, refreshInterval: 50, metricsInterval: 60 });
  await new Promise<void>((resolve, reject) => sdk.once('synchronized', resolve).once('error', reject));
});
afterAll(async () => {
  sdk.destroy();
  await fake.close();
});

it('answers the SDK of Unleash with each flag on or off', () => {
  expect(sdk.isEnabled('new-page')).toBe(true);
  expect(sdk.isEnabled('sale')).toBe(false);
  // Not one of its flags: the app's own default.
  expect(sdk.isEnabled('other', {}, true)).toBe(true);
});

it('switches a flag for whoever asks next', async () => {
  const flags = unleashFake(`${fake.url}/api`);
  const changed = new Promise((resolve) => sdk.once('changed', resolve));
  await flags.set({ sale: true });
  await changed;
  expect(sdk.isEnabled('sale')).toBe(true);
  expect(sdk.isEnabled('new-page')).toBe(true);
  expect(await flags.reads()).toBeGreaterThan(1);
  await expect(flags.set({ slae: true })).rejects.toThrow('no such flag: slae. It was started with new-page, sale');
});

it('refuses a caller without a token, and any other path', async () => {
  const ask = (path: string, headers: Record<string, string> = { authorization: 'e2e' }) => fetch(`${fake.url}${path}`, { headers });
  expect((await ask('/api/client/features', {})).status).toBe(401);
  expect((await ask('/api/client/features', { authorization: 'Bearer ' })).status).toBe(401);
  expect((await ask('/api/client/features/sale')).status).toBe(404);
  // Forgotten `/api`, or another API of Unleash.
  expect((await ask('/client/features')).status).toBe(404);
  expect((await ask('/api/frontend')).status).toBe(404);
});

it('takes one token only, when it was given one', async () => {
  const strict = await startUnleashFake({ flags: {}, key: '*:development.mine' });
  const ask = async (authorization: string) => (await fetch(`${strict.url}/api/client/features`, { headers: { authorization } })).status;
  expect(await ask('*:development.mine')).toBe(200);
  // Unleash takes it with the word before it too.
  expect(await ask('Bearer *:development.mine')).toBe(200);
  expect(await ask('*:development.other')).toBe(401);
  await strict.close();
});

it('writes the same definitions for a snapshot', () => {
  expect(flagDefinitions({ sale: true })).toMatchObject({ version: 2, features: [{ name: 'sale', enabled: true, strategies: [{ name: 'default' }] }] });
});
