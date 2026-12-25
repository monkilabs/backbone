import { createServer } from 'node:http';
import { type AddressInfo, createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  emailSink,
  type Fake,
  revenueCatFake,
  revenueCatWebhook,
  startEmailSink,
  startPlainHttp,
  startRevenueCatFake,
  startStripeFake,
  startUnleashFake,
  stripeFake,
  stripeWebhook,
  unleashFake,
} from '../index.js';
import { stop } from '../detach.js';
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

// `localhost` can lead there, so 127.0.0.1 alone being free is not enough. macOS
// gives it away even beside a server on all addresses.
it.each(['0.0.0.0', '::', '::1'])('says when its port is taken on %s', async (host) => {
  const old = createServer((_req, res) => res.end('the old app'));
  await new Promise<void>((resolve) => old.listen(0, host, resolve));
  await expect(startEmailSink({ port: (old.address() as AddressInfo).port })).rejects.toThrow('EADDRINUSE');
  await new Promise((resolve) => old.close(resolve));
});

describe('a redirect', () => {
  const close: (() => unknown)[] = [];
  afterEach(() => void close.splice(0).forEach((one) => one()));
  const listen = async (answer: (seen: string) => { status: number; location?: string }) => {
    const seen: string[] = [];
    const server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      const { status, location } = answer(req.url!);
      res.writeHead(status, location ? { location } : {}).end('{}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    close.push(() => (server.closeAllConnections(), server.close()));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
  };
  /** An app that sends everything on to another host. 308 keeps the method and the body. */
  const redirecting = async (status = 308) => {
    const other = await listen(() => ({ status: 200 }));
    const app = await listen((at) => ({ status, location: `${other.url}${at}` }));
    return { app, other };
  };

  it.each([
    ['stripeWebhook', (url: string, expected?: number) => stripeWebhook({ url, secret: 'whsec_x' }).send('invoice.paid', { id: 'in_1' }, { ...(expected ? { expected } : {}) })],
    ['revenueCatWebhook', (url: string, expected?: number) => revenueCatWebhook({ url, authorization: 'Bearer hook', secret: 's' }).send('TEST', { appUserId: 'u1' }, { ...(expected ? { expected } : {}) })],
  ])('does not take an event of %s to another host', async (_name, send) => {
    const { app, other } = await redirecting();
    await expect(send(`${app.url}/hook`)).rejects.toThrow(`The app answered 308 to`);
    await expect(send(`${app.url}/hook`)).rejects.toThrow(`a redirect to ${other.url}/hook, which is not followed`);
    // A test can wait for one, and it stays where it is all the same.
    expect((await send(`${app.url}/hook`, 308)).status).toBe(308);
    expect(app.seen).toHaveLength(3);
    expect(other.seen).toEqual([]);
  });

  it.each<[string, (url: string) => Promise<unknown>]>([
    ['stripeFake', (url) => stripeFake(url).pay('cs_1')],
    ['revenueCatFake', (url) => revenueCatFake(url).set('u1', {})],
    ['unleashFake', (url) => unleashFake(url).set({ sale: true })],
    ['emailSink', (url) => emailSink(url).last('a@example.com')],
  ])('does not take %s to another host', async (_name, ask) => {
    const { app, other } = await redirecting(307);
    await expect(ask(app.url)).rejects.toThrow(/answered 307 to (GET|POST) .*: a redirect to http:.*, which is not followed/);
    expect(other.seen).toEqual([]);
  });

  it('does not take `stop` to another host', async () => {
    const { app, other } = await redirecting();
    await expect(stop(app.url)).rejects.toThrow('no stand-in of e2e-kit answers');
    expect(other.seen).toEqual([]);
  });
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
    ['ftp://127.0.0.1:1234', 'must be on this machine'],
    // Nothing of this package listens there, so it would wait for nothing.
    ['http://[::1]:1234', 'listens on 127.0.0.1, and never on [::1]'],
    ['localhost', 'is no address'],
    [undefined, 'has no address. Is the variable set that should carry it?'],
    ['', 'has no address'],
  ])('refuses %s', (url, message) => {
    expect(() => helper(url)).toThrow(message);
  });

  it.each(['http://127.0.0.1:1234', 'http://localhost:1234/'])('takes %s', (url) => {
    expect(() => helper(url)).not.toThrow();
  });
});

it('sends events to an app on [::1]', () => {
  expect(() => stripeWebhook({ url: 'http://[::1]:4200/hook', secret: 'whsec_x' })).not.toThrow();
  expect(() => revenueCatWebhook({ url: 'http://[::1]:4200/hook', secret: 's' })).not.toThrow();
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
  const broken = await fetch(`${fake.url}/v1/prices/%E0%A4%A`, { headers: { authorization: 'Bearer sk_test_e2e' } });
  expect(broken.status).toBe(500);
  expect((await ask('GET', 'ready')).status).toBe(200);
  await fake.close();
});
