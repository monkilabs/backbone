import { createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  emailSink,
  type Fake,
  revenueCatFake,
  startEmailSink,
  startPlainHttp,
  startRevenueCatFake,
  startStripeFake,
  startUnleashFake,
  stripeFake,
  unleashFake,
} from '../index.js';
import { quiet } from './quiet.mjs';

// A stand-in hears nobody but this machine, and a helper talks to nobody else.

quiet();

const STAND_INS: [string, () => Promise<Fake>][] = [
  ['email', () => startEmailSink()],
  ['stripe', () => startStripeFake({ prices: [] })],
  ['revenuecat', () => startRevenueCatFake()],
  ['unleash', () => startUnleashFake({ flags: {} })],
  ['plain-http', () => startPlainHttp({ target: 9 })],
];

function connects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port, timeout: 2000 });
    const answer = (yes: boolean) => () => (socket.destroy(), resolve(yes));
    socket.once('connect', answer(true)).once('error', answer(false)).once('timeout', answer(false));
  });
}

describe.each(STAND_INS)('the stand-in %s', (_name, start) => {
  it('listens on 127.0.0.1 and on no other address of this machine', async () => {
    const fake = await start();
    const others = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((one) => !one.internal && one.family === 'IPv4');
    expect(await connects('127.0.0.1', fake.port)).toBe(true);
    for (const { address } of others) expect(await connects(address, fake.port), address).toBe(false);
    expect(await connects('::1', fake.port)).toBe(false);
    await fake.close();
    expect(await connects('127.0.0.1', fake.port)).toBe(false);
  });
});

it('says when its port is taken', async () => {
  const first = await startEmailSink();
  await expect(startStripeFake({ prices: [], port: first.port })).rejects.toThrow('EADDRINUSE');
  await first.close();
});

describe.each<[string, (url: string | undefined) => unknown]>([
  ['emailSink', emailSink],
  ['stripeFake', stripeFake],
  ['revenueCatFake', revenueCatFake],
  ['unleashFake', unleashFake],
])('%s', (_name, helper) => {
  it.each([
    ['https://api.stripe.com', 'must be on this machine (127.0.0.1, localhost or [::1]), not on api.stripe.com'],
    ['http://127.0.0.1.example.com:1234', 'not on 127.0.0.1.example.com:1234'],
    ['http://localhost@example.com', 'not on example.com'],
    ['http://10.0.0.5:1234', 'not on 10.0.0.5:1234'],
    ['http://0.0.0.0:1234', 'not on 0.0.0.0:1234'],
    ['file://localhost/etc', 'must be on this machine'],
    ['localhost', 'is no address'],
    [undefined, 'has no address. Is the variable set that should carry it?'],
    ['', 'has no address'],
  ])('refuses %s', (url, message) => {
    expect(() => helper(url)).toThrow(message);
  });

  it.each(['http://127.0.0.1:1234', 'http://localhost:1234/', 'http://[::1]:1234'])('takes %s', (url) => {
    expect(() => helper(url)).not.toThrow();
  });
});

it('answers a control path nobody has with an error, and an internal error too', async () => {
  const fake = await startStripeFake({ prices: [] });
  const ask = async (method: string, path: string) => {
    const response = await fetch(`${fake.url}/__e2e/${path}`, { method });
    return { status: response.status, body: await response.json() };
  };
  expect(await ask('GET', 'ready')).toEqual({ status: 200, body: { name: 'stripe', pid: process.pid } });
  expect(await ask('GET', 'nothing')).toEqual({
    status: 404,
    body: { error: { type: 'invalid_request_error', message: 'there is no GET /__e2e/nothing' } },
  });
  // Only what was started with `onStop` can be stopped from outside.
  expect((await ask('POST', 'stop')).status).toBe(404);
  // An address that is no address: the stand-in says so and goes on.
  const broken = await fetch(`${fake.url}/v1/prices/%E0%A4%A`, { headers: { authorization: 'Bearer sk_test' } });
  expect(broken.status).toBe(500);
  expect((await ask('GET', 'ready')).status).toBe(200);
  await fake.close();
});
