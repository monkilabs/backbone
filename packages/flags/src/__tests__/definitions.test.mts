import { evaluateFlags } from '@unleash/nextjs';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createGetDefinitions, UNLEASH_DEFINITIONS_TIMEOUT_MS, type GetDefinitionsConfig } from '../index.js';
import { closeFlagServers, flagServer, halfAnAnswer, json, silentFlagServer } from './flag-server.mjs';

// The real @unleash/nextjs, asking a real server on this machine.

const definitions = (name: string) => ({ version: 2, features: [{ name, enabled: true, strategies: [] }] });
const LIVE = definitions('live');
const SNAPSHOT = definitions('from-the-snapshot');
/** Nothing listens there. */
const NOBODY = 'http://127.0.0.1:2/api';

let warn: MockInstance<typeof console.warn>;
const logged = () => warn.mock.calls.flat().map(String).join('\n');

/** The function under test, with a snapshot, and with the address and token in the environment. */
function using(url: string | undefined, loadSnapshot: () => unknown = () => SNAPSHOT) {
  vi.stubEnv('UNLEASH_SERVER_API_URL', url);
  return createGetDefinitions({ loadSnapshot });
}

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('UNLEASH_SERVER_API_TOKEN', 'a-token');
  vi.stubEnv('NEXT_PUBLIC_UNLEASH_SERVER_API_URL', undefined);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeFlagServers();
});

describe('a flag server that answers', () => {
  it('gives the live definitions, and the snapshot is not read', async () => {
    const server = await flagServer(json(LIVE));
    const loadSnapshot = vi.fn();
    const result = await using(server.url, loadSnapshot)();
    expect(result).toEqual(LIVE);
    expect(evaluateFlags(result!).toggles).toMatchObject([{ name: 'live', enabled: true }]);
    expect(server.requests.map(({ url, headers }) => [url, headers.authorization])).toEqual([['/api/client/features', 'a-token']]);
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("passes the caller's options on, Next.js's caching among them", async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(LIVE));
    await using(NOBODY)({ appName: 'an-app', fetchOptions: { next: { revalidate: 30 }, headers: { 'x-extra': '1' } } });
    const [, init] = fetch.mock.calls[0]!;
    expect(init).toMatchObject({ next: { revalidate: 30 }, headers: { 'x-extra': '1', 'unleash-appname': 'an-app' } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe('a flag server that hangs', () => {
  /** What the function answered, and after how long. */
  async function timed(ask: () => Promise<unknown>): Promise<{ result: unknown; ms: number }> {
    const started = performance.now();
    const result = await ask();
    return { result, ms: performance.now() - started };
  }
  // Room for a busy machine. fetch by itself gives up after 5 minutes.
  const LATE = 10_000;

  it('is given up after 3 seconds, and the snapshot answers', async () => {
    expect(UNLEASH_DEFINITIONS_TIMEOUT_MS).toBe(3_000);
    const server = await silentFlagServer();
    const { result, ms } = await timed(using(server.url));
    expect(result).toEqual(SNAPSHOT);
    expect(ms).toBeGreaterThan(UNLEASH_DEFINITIONS_TIMEOUT_MS - 100);
    expect(ms).toBeLessThan(LATE);
    expect(logged()).toContain('live API unavailable (TimeoutError: ');
    expect(logged()).toContain('serving bootstrap snapshot with 1 feature(s)');
    // Hung up on, not left open behind the answer.
    await server.gone;
    expect(server.connections()).toBe(1);
  });

  it('is given up as well when it stops halfway through its answer', async () => {
    const { result, ms } = await timed(using((await flagServer(halfAnAnswer)).url));
    expect(result).toEqual(SNAPSHOT);
    expect(ms).toBeLessThan(LATE);
  });

  it('cannot be waited for longer, whatever the caller leaves out or passes', async () => {
    const calls: Record<string, GetDefinitionsConfig | undefined> = {
      'no options': undefined,
      'no signal': { fetchOptions: { next: { revalidate: 30 } } },
      'a signal of undefined': { fetchOptions: { signal: undefined } },
      'a signal of null': { fetchOptions: { signal: null } },
      'a signal that never fires': { fetchOptions: { signal: new AbortController().signal } },
      'a signal that fires much later': { fetchOptions: { signal: AbortSignal.timeout(600_000) } },
    };
    const ask = using((await silentFlagServer()).url);
    const tooLate = await Promise.all(
      Object.entries(calls).map(async ([what, config]) => {
        const { result, ms } = await timed(() => ask(config));
        expect(result).toEqual(SNAPSHOT);
        return ms > LATE ? [what] : [];
      }),
    );
    expect(tooLate.flat()).toEqual([]);
  });

  it("is given up sooner when the caller's signal says so", async () => {
    const ask = using((await silentFlagServer()).url);
    const { result, ms } = await timed(() => ask({ fetchOptions: { signal: AbortSignal.timeout(50) } }));
    expect(result).toEqual(SNAPSHOT);
    expect(ms).toBeLessThan(UNLEASH_DEFINITIONS_TIMEOUT_MS - 500);
  });
});

describe('a flag server without a usable answer', () => {
  it.each([
    ['cannot be reached', () => NOBODY, /TypeError: fetch failed \(ECONNREFUSED\)/],
    ['refuses the token', async () => (await flagServer(json({ name: 'AuthError', message: 'Token abc is wrong' }, 401))).url, /non-conformant/],
    ['has no features array', async () => (await flagServer(json({ version: 2 }))).url, /non-conformant/],
    ['answers null', async () => (await flagServer(json(null))).url, /non-conformant/],
    ['answers with a web page', async () => (await flagServer((_request, response) => response.end('<html>'))).url, /SyntaxError/],
    ['has no real address', () => 'flags', /TypeError/],
  ])('that %s: the snapshot answers, and the log says why', async (_what, url, reason) => {
    await expect(using(await url())()).resolves.toEqual(SNAPSHOT);
    expect(logged()).toMatch(reason);
    expect(logged()).not.toContain('Token abc');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('answers null without a snapshot, and says that every flag is off', async () => {
    await expect(using(NOBODY, () => null)()).resolves.toBeNull();
    expect(logged()).toContain('no bootstrap snapshot present; treating all flags as off');
  });
});

describe('the snapshot', () => {
  it.each([
    ['the JSON', SNAPSHOT],
    ['a module with a default export', { default: SNAPSHOT }],
    ['a JSON module, which has both', { default: SNAPSHOT, ...SNAPSHOT }],
    ['a promise', Promise.resolve(SNAPSHOT)],
  ])('can be %s', async (_what, loaded) => {
    await expect(using(NOBODY, () => loaded)()).resolves.toEqual(SNAPSHOT);
  });

  it('is read once', async () => {
    const loadSnapshot = vi.fn(async () => SNAPSHOT);
    const ask = using(NOBODY, loadSnapshot);
    await ask();
    await ask();
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => unknown]>([
    ['is null', () => null],
    ['is undefined', () => undefined],
    ['is not a snapshot', () => ({ version: 2 })],
    ['does not load', async () => Promise.reject(new Error('Cannot find module'))],
    [
      'throws',
      () => {
        throw new Error('Cannot find module');
      },
    ],
  ])('that %s is a miss, and a miss is not remembered', async (_what, miss) => {
    const loadSnapshot = vi.fn(miss);
    const ask = using(NOBODY, loadSnapshot);
    await expect(ask()).resolves.toBeNull();
    loadSnapshot.mockImplementation(() => SNAPSHOT);
    await expect(ask()).resolves.toEqual(SNAPSHOT);
    expect(loadSnapshot).toHaveBeenCalledTimes(2);
  });
});

describe('an app without a flag server', () => {
  it.each([undefined, ''])('(%j) gets the snapshot, asks nobody and logs nothing', async (url) => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const error = vi.spyOn(console, 'error');
    await expect(using(url)()).resolves.toEqual(SNAPSHOT);
    await expect(using(url, () => null)()).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('is not one that names its address in the call, or in the public variable', async () => {
    const { url, requests } = await flagServer(json(LIVE));
    await expect(using(undefined)({ url: `${url}/client/features` })).resolves.toEqual(LIVE);
    vi.stubEnv('NEXT_PUBLIC_UNLEASH_SERVER_API_URL', url);
    await expect(using(undefined)()).resolves.toEqual(LIVE);
    expect(requests).toHaveLength(2);
  });
});

describe('the log', () => {
  const HASH = '0123456789abcdef0123456789abcdef';

  it.each([
    ['a token in a URL', 'fetch failed: https://flags.example.com/?token=SECRET-1&x=1'],
    ['a header written as an assignment', 'fetch failed: Authorization=SECRET-1'],
    ['a Bearer header', 'fetch failed: Bearer SECRET-1'],
    ['a personal access key', 'fetch failed: tgpak_SECRET-1'],
    ['a token of one project', `fetch failed: a-project:production.${HASH}`],
    ['a token of every project', `fetch failed: *:production.${HASH}`],
    ['a token of several projects', `fetch failed: []:production.${HASH}`],
    ['a project and an environment with a dot', `fetch failed: a.project:eu.production.${HASH}`],
  ])('does not repeat %s', async (_what, message) => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError(message));
    await using(NOBODY)();
    expect(logged()).toContain('TypeError: fetch failed: ');
    expect(logged()).toContain('[REDACTED]');
    expect(logged()).not.toMatch(/SECRET|a-project|a\.project|0123456789/);
  });

  it('does not repeat the token itself, whatever it looks like', async () => {
    // fetch quotes a header it cannot send, here for the line break that came along with a pasted token.
    vi.stubEnv('UNLEASH_SERVER_API_TOKEN', 'my secret\nfrom-the-environment');
    await using(NOBODY)();
    await using(NOBODY)({ token: 'my secret\nfrom-the-call' });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(logged()).toContain('[REDACTED]');
    expect(logged()).not.toMatch(/my secret|from-the/);
  });

  it('does not write out what is thrown and is not an error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue({ url: 'https://flags.example.com/?token=SECRET-1' });
    await using(NOBODY)();
    expect(logged()).toContain('live API unavailable (unknown)');
    expect(logged()).not.toContain('SECRET');
  });
});
