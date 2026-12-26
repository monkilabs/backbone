import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstile } from '../index.js';

/** Cloudflare, answering this. */
const cloudflare = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const good = { success: true, 'error-codes': [], hostname: 'www.example.com', action: 'sign-up' };

const verify = (fetch: typeof globalThis.fetch, options: Partial<Parameters<typeof verifyTurnstile>[0]> = {}) =>
  verifyTurnstile({ token: 'a-token', secret: 'the-secret', fetch, ...options });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what Cloudflare is asked', () => {
  const sent = (fetch: ReturnType<typeof cloudflare>) => {
    const [url, init] = fetch.mock.calls[0]!;
    return { url, method: init?.method, type: new Headers(init?.headers).get('content-type'), body: JSON.parse(String(init?.body)) as unknown };
  };

  it('is the secret and the token', async () => {
    const fetch = cloudflare(good);
    await expect(verify(fetch)).resolves.toEqual({ ok: true, hostname: 'www.example.com', action: 'sign-up' });
    expect(sent(fetch)).toEqual({
      url: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      method: 'POST',
      type: 'application/json',
      body: { secret: 'the-secret', response: 'a-token' },
    });
  });

  it("includes the visitor's address when there is one", async () => {
    const fetch = cloudflare(good);
    await verify(fetch, { remoteIp: '203.0.113.7' });
    expect(sent(fetch).body).toEqual({ secret: 'the-secret', response: 'a-token', remoteip: '203.0.113.7' });
  });

  it('goes through the global fetch unless the caller brings one', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(good));
    await expect(verifyTurnstile({ token: 'a-token', secret: 'the-secret' })).resolves.toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('without asking Cloudflare', () => {
  it.each([undefined, ''])('says that the secret is missing (%j), before it looks at the token', async (secret) => {
    const fetch = cloudflare(good);
    await expect(verify(fetch, { secret })).resolves.toMatchObject({ ok: false, reason: 'missing-secret' });
    await expect(verify(fetch, { secret, token: null })).resolves.toMatchObject({ ok: false, reason: 'missing-secret' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', 42, { token: 'x' }, ['a-token']])('says that the token is missing: %j', async (token) => {
    const fetch = cloudflare(good);
    await expect(verify(fetch, { token })).resolves.toMatchObject({ ok: false, reason: 'missing-token' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects what is too long to be a token', async () => {
    const fetch = cloudflare(good);
    await expect(verify(fetch, { token: 'x'.repeat(2049) })).resolves.toMatchObject({ ok: false, reason: 'rejected' });
    expect(fetch).not.toHaveBeenCalled();
    await expect(verify(fetch, { token: 'x'.repeat(2048) })).resolves.toMatchObject({ ok: true });
  });
});

describe('a no from Cloudflare', () => {
  it.each([
    ['a forged token', { success: false, 'error-codes': ['invalid-input-response'] }, 200, 'rejected', 'invalid-input-response'],
    ['a used token', { success: false, 'error-codes': ['timeout-or-duplicate'] }, 200, 'rejected', 'timeout-or-duplicate'],
    ['no reason', { success: false }, 200, 'rejected', 'no error code'],
    ['a wrong secret', { success: false, 'error-codes': ['invalid-input-secret'] }, 400, 'invalid-secret', 'invalid-input-secret'],
    ['a fault of its own', { success: false, 'error-codes': ['internal-error'] }, 200, 'unavailable', 'HTTP 200: internal-error'],
  ])('for %s', async (_what, body, status, reason, detail) => {
    await expect(verify(cloudflare(body, status))).resolves.toEqual({ ok: false, reason, detail });
  });
});

describe('no verdict from Cloudflare', () => {
  it.each([
    ['the network is down', async () => { throw new TypeError('fetch failed'); }, 'fetch failed'],
    ["the caller's fetch throws before it answers a promise", () => { throw new Error('no network here'); }, 'no network here'],
    ['the answer is a web page', async () => new Response('<html>', { status: 502 }), 'HTTP 502: '],
    ['the answer is empty', async () => new Response(null, { status: 200 }), 'HTTP 200: '],
    ['the answer is null', async () => Response.json(null), 'HTTP 200: '],
    ['the answer has no verdict', async () => Response.json({ hello: 'world' }), 'HTTP 200: '],
    // Only `true` is a yes.
    ['the verdict is a word', async () => Response.json({ success: 'true' }), 'HTTP 200: '],
  ])('when %s', async (_what, fetch, detail) => {
    await expect(verify(fetch)).resolves.toEqual({ ok: false, reason: 'unavailable', detail: expect.stringContaining(detail) });
  });

  // Node's fetch says "fetch failed" for every fault of the network, and puts which one in the cause.
  it.each([
    ['its code', Object.assign(new Error('getaddrinfo ENOTFOUND challenges.cloudflare.com'), { code: 'ENOTFOUND' }), 'fetch failed (ENOTFOUND)'],
    ['its message when it has no code', new Error('bad port'), 'fetch failed (bad port)'],
    ['nothing more when it says nothing', new Error(''), 'fetch failed'],
    ['nothing more when it is no error', 'a word', 'fetch failed'],
    ['its message when the code is empty', Object.assign(new Error('bad port'), { code: '' }), 'fetch failed (bad port)'],
    ['its message when the code is no text', Object.assign(new Error('bad port'), { code: { a: 1 } }), 'fetch failed (bad port)'],
  ])('and gives, of the cause, %s', async (_what, cause, detail) => {
    const down = async () => { throw new TypeError('fetch failed', { cause }); };
    await expect(verify(down)).resolves.toEqual({ ok: false, reason: 'unavailable', detail });
  });

  it.each([
    ['whose cause cannot be read', Object.assign(new TypeError('fetch failed'), { cause: { get code() { throw new Error('no'); } } })],
    ['that has no text', Object.create(null)],
  ])('and still answers for an error %s', async (_what, error) => {
    await expect(verify(async () => { throw error; })).resolves.toEqual({ ok: false, reason: 'unavailable', detail: 'an error without a description' });
  });

  it('names what the real fetch ran into', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, 'close');
    const closed: typeof fetch = (_url, init) => fetch(`http://127.0.0.1:${port}/`, init);
    await expect(verify(closed)).resolves.toEqual({ ok: false, reason: 'unavailable', detail: 'fetch failed (ECONNREFUSED)' });
  });

  it('when it takes too long', async () => {
    const never: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error)));
    const started = Date.now();
    await expect(verify(never, { timeoutMs: 50 })).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
      detail: expect.stringContaining('timeout'),
    });
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it('sets a time limit without being asked', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetch = cloudflare(good);
    await verify(fetch);
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(timeout.mock.results[0]?.value);
  });

  it('never tells the secret', async () => {
    const result = await verify(async () => { throw new Error('refused'); });
    expect(JSON.stringify(result)).not.toContain('the-secret');
  });
});

describe('a real token from another place', () => {
  it('is refused on the hostname', async () => {
    const answer = (expectedHostname: string | string[]) => verify(cloudflare(good), { expectedHostname });
    await expect(answer('www.example.com')).resolves.toMatchObject({ ok: true });
    await expect(answer(['example.com', 'www.example.com'])).resolves.toMatchObject({ ok: true });
    // Not a suffix, and an empty list allows nothing.
    for (const other of ['example.com', []]) {
      await expect(answer(other)).resolves.toEqual({ ok: false, reason: 'wrong-hostname', detail: 'solved on "www.example.com"' });
    }
  });

  it('is refused on the action', async () => {
    await expect(verify(cloudflare(good), { expectedAction: 'sign-up' })).resolves.toMatchObject({ ok: true });
    await expect(verify(cloudflare(good), { expectedAction: 'contact' })).resolves.toEqual({
      ok: false,
      reason: 'wrong-action',
      detail: 'solved for the action "sign-up"',
    });
  });

  it('is refused when Cloudflare names neither', async () => {
    const bare = { success: true };
    await expect(verify(cloudflare(bare), { expectedHostname: 'www.example.com' })).resolves.toMatchObject({ reason: 'wrong-hostname' });
    await expect(verify(cloudflare(bare), { expectedAction: 'sign-up' })).resolves.toMatchObject({ reason: 'wrong-action' });
    await expect(verify(cloudflare(bare))).resolves.toEqual({ ok: true, hostname: null, action: null });
  });
});
