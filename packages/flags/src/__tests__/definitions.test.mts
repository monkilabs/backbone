import { evaluateFlags } from '@unleash/nextjs';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { createGetDefinitions, UNLEASH_DEFINITIONS_TIMEOUT_MS, type GetDefinitionsConfig } from '../index.js';
import { closeFlagServers, endlessAnswer, flagServer, halfAnAnswer, json, silentFlagServer } from './flag-server.mjs';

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
    const ask = using((await flagServer(endlessAnswer)).url);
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

  it('is given up as well where signals cannot be joined, as in the edge runtime of Next.js', async () => {
    const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
    Object.defineProperty(AbortSignal, 'any', { ...any, value: undefined });
    try {
      const own = { fetchOptions: { signal: new AbortController().signal } };
      await expect(using((await flagServer(json(LIVE))).url)(own)).resolves.toEqual(LIVE);
      const hangs = using((await silentFlagServer()).url);
      const { result, ms } = await timed(() => hangs(own));
      expect(result).toEqual(SNAPSHOT);
      expect(ms).toBeLessThan(LATE);
    } finally {
      Object.defineProperty(AbortSignal, 'any', any);
    }
  });
});

it('does not throw at a signal that is none', async () => {
  const ask = using((await flagServer(json(LIVE))).url);
  await expect(ask({ fetchOptions: { signal: 'none' as unknown as AbortSignal } })).resolves.toEqual(SNAPSHOT);
});

describe('the time limit when the signal gets lost', () => {
  // As in Next.js, which takes it off the request that renews a cached answer.
  const { fetch } = globalThis;
  let inits: (RequestInit & { dispatcher?: { dispatch: (...args: unknown[]) => boolean } })[];
  beforeEach(() => {
    inits = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      inits.push(init as (typeof inits)[number]);
      return fetch(url, { ...init, signal: null });
    });
  });

  it('still ends the request to a server that never answers, or stops halfway', async () => {
    const silent = await silentFlagServer();
    const started = performance.now();
    const answers = await Promise.all([using(silent.url)(), using((await flagServer(halfAnAnswer)).url)()]);
    expect(answers).toEqual([SNAPSHOT, SNAPSHOT]);
    // 8 seconds, and room for a busy machine.
    expect(performance.now() - started).toBeLessThan(20_000);
    expect(logged()).toContain('(TypeError, UND_ERR_HEADERS_TIMEOUT: no full answer in time; ');
    await silent.gone;
  });

  it("goes through the caller's own dispatcher, such as one for a proxy", async () => {
    const { url } = await flagServer(json(LIVE));
    await using(url)();
    const usual = inits[0]!.dispatcher!;
    const dispatch = vi.fn((...args: unknown[]) => usual.dispatch(...args));
    await expect(using(url)({ fetchOptions: { dispatcher: { dispatch } } as object })).resolves.toEqual(LIVE);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]![0]).toMatchObject({ headersTimeout: 8_000, bodyTimeout: 8_000 });
  });

  it('adds nothing to the request where fetch shows no dispatcher, as in Jest', async () => {
    const key = Symbol.for('undici.globalDispatcher.1');
    const all = globalThis as unknown as Record<symbol, unknown>;
    const usual = all[key];
    vi.mocked(globalThis.fetch).mockImplementation(async (_url, init) => {
      inits.push(init as (typeof inits)[number]);
      return Response.json(LIVE);
    });
    all[key] = undefined;
    try {
      await expect(using(NOBODY)()).resolves.toEqual(LIVE);
    } finally {
      all[key] = usual;
    }
    expect(inits[0]).not.toHaveProperty('dispatcher');
  });
});

describe('a flag server without a usable answer', () => {
  it.each([
    ['cannot be reached', () => NOBODY, /\(TypeError, ECONNREFUSED: nothing listens at the address; /],
    ['refuses the token', async () => (await flagServer(json({ name: 'AuthError', message: 'Token abc is wrong' }, 401))).url, /non-conformant/],
    ['has no features array', async () => (await flagServer(json({ version: 2 }))).url, /non-conformant/],
    ['answers null', async () => (await flagServer(json(null))).url, /non-conformant/],
    ['answers with a web page', async () => (await flagServer((_request, response) => response.end('<html>'))).url, /SyntaxError: the answer is not JSON; /],
    ['has no real address', () => 'flags', /TypeError: the address is not one; /],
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
