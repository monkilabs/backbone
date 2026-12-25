import { ConvexError } from 'convex/values';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertWindowKept, evaluateRateLimit, rateLimitWaitMs, type RateWindow } from '../rateLimit.js';
import { assertSeedingAllowed, isLoopbackUrl } from '../seeding.js';
import { constantTimeEqual, noSoonerThan } from '../timing.js';

describe('a rate limit', () => {
  const limit = { windowMs: 1_000, max: 2 };

  it('opens a window with the first attempt, and refuses past max until it ends', () => {
    let row: RateWindow | null = null;
    const attempts = [5_000, 5_100, 5_200, 5_999, 6_000, 6_001].map((now) => {
      const wait = rateLimitWaitMs(row, now, limit);
      const { allowed, next } = evaluateRateLimit(row, now, limit);
      row = next;
      return [now, allowed, wait, next.windowStart, next.count];
    });
    expect(attempts).toEqual([
      [5_000, true, 0, 5_000, 1],
      [5_100, true, 0, 5_000, 2],
      [5_200, false, 800, 5_000, 2],
      [5_999, false, 1, 5_000, 2],
      [6_000, true, 0, 6_000, 1],
      [6_001, true, 0, 6_000, 2],
    ]);
  });

  it('waits for nothing while the window has room, and never less than nothing', () => {
    expect(rateLimitWaitMs(null, 0, limit)).toBe(0);
    expect(rateLimitWaitMs({ windowStart: 0, count: 1 }, 500, limit)).toBe(0);
    expect(rateLimitWaitMs({ windowStart: 0, count: 9 }, 5_000, limit)).toBe(0);
  });

  it.each([0, -1, 0.5])('allows no attempt with a max of %s, and there is no waiting for one', (max) => {
    const none = { windowMs: 1_000, max };
    expect(evaluateRateLimit(null, 5_000, none)).toEqual({ allowed: false, next: { windowStart: 5_000, count: 0 } });
    const over = { windowStart: 1_000, count: 0 };
    expect(evaluateRateLimit(over, 5_000, none)).toEqual({ allowed: false, next: over });
    for (const row of [null, over]) expect(rateLimitWaitMs(row, 5_000, none)).toBe(Infinity);
  });

  // A comparison with NaN is false, so a limit that went on with one would never refuse.
  it.each<[string, RateWindow | null, number, typeof limit]>([
    ['now', { windowStart: 0, count: 9 }, Number.NaN, limit],
    ['windowMs', { windowStart: 0, count: 9 }, 5, { windowMs: Number.NaN, max: 2 }],
    ['windowMs', null, 5, { windowMs: Infinity, max: 2 }],
    ['max', { windowStart: 0, count: 9 }, 5, { windowMs: 1_000, max: Number.NaN }],
    ['max', null, 5, { windowMs: 1_000, max: Infinity }],
    ['max', null, 5, { windowMs: 1_000, max: undefined as unknown as number }],
    ['windowStart', { windowStart: Number.NaN, count: 9 }, 5, limit],
    ['count', { windowStart: 0, count: Number.NaN }, 5, limit],
  ])('throws for a bad %s, and lets nobody in', (name, row, now, bad) => {
    const message = new RegExp(`needs a finite number for ${name}, got (NaN|Infinity|undefined)`);
    expect(() => evaluateRateLimit(row, now, bad)).toThrow(message);
    expect(() => rateLimitWaitMs(row, now, bad)).toThrow(message);
  });

  it('throws for a window without a length, which would be over at once', () => {
    for (const windowMs of [0, -1]) expect(() => evaluateRateLimit({ windowStart: 5, count: 9 }, 5, { windowMs, max: 2 })).toThrow(`a window longer than ${windowMs} ms`);
  });

  it('refuses a window the sweep would cut short', () => {
    expect(() => assertWindowKept(1_000, 1_000)).not.toThrow();
    expect(() => assertWindowKept(1_001, 1_000)).toThrow(/1001 ms is longer than the 1000 ms/);
    expect(() => assertWindowKept(Number.NaN, 1_000)).toThrow(/NaN ms/);
  });
});

describe('seeding', () => {
  it.each(['http://127.0.0.1:3210', 'http://localhost:3210', 'https://localhost', 'http://[::1]:3210'])('knows %s as this machine', (address) => {
    expect(isLoopbackUrl(address)).toBe(true);
  });

  it.each([undefined, '', 'localhost:3210', 'not a url', 'https://example.com', 'https://localhost.example.com', 'https://127.0.0.1.example.com', 'https://example.com/?localhost', 'http://localhost@example.com', 'ftp://localhost', 'http://0.0.0.0:3210'])(
    'and %s as not',
    (address) => {
      expect(isLoopbackUrl(address)).toBe(false);
    },
  );

  const local = { flagName: 'SEED_ALLOWED', flag: 'true', deploymentUrl: 'http://127.0.0.1:3210' };
  const refusal = (options: typeof local | { flagName: string; flag: undefined; deploymentUrl: undefined }) => {
    try {
      assertSeedingAllowed(options);
    } catch (error) {
      return error instanceof ConvexError ? (error.data as { code: string; message: string }) : error;
    }
    return null;
  };

  it('is allowed on this machine with the flag', () => {
    expect(refusal(local)).toBeNull();
  });

  it.each([
    ['without the flag', { ...local, flag: 'yes' }, 'SEED_ALLOWED is not "true"'],
    ['on another machine', { ...local, deploymentUrl: 'https://example.com' }, 'at https://example.com'],
    ['on a deployment it cannot tell', { ...local, deploymentUrl: '' }, 'CONVEX_CLOUD_URL is unset'],
  ])('is refused %s, with a code and the reason', (_what, options, reason) => {
    expect(refusal(options)).toEqual({ code: 'SeedingNotAllowed', message: expect.stringContaining(reason) });
  });
});

describe('constantTimeEqual', () => {
  it('compares whole strings', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('', '')).toBe(true);
    for (const other of ['abd', 'xbc', 'ab', 'abcd', '']) expect(constantTimeEqual('abc', other)).toBe(false);
  });
});

describe('noSoonerThan', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** When `promise` settles, in fake milliseconds from now, and how. */
  async function settling(promise: Promise<unknown>) {
    const start = Date.now();
    const settled = promise.then(
      (value) => ({ value, after: Date.now() - start }),
      (error: Error) => ({ error: error.message, after: Date.now() - start }),
    );
    await vi.runAllTimersAsync();
    return settled;
  }
  const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('makes every outcome take the time', async () => {
    expect(await settling(noSoonerThan(500, () => 'at once'))).toEqual({ value: 'at once', after: 500 });
    expect(await settling(noSoonerThan(500, async () => (await after(200), 'later')))).toEqual({ value: 'later', after: 500 });
    expect(await settling(noSoonerThan(500, async () => { await after(100); throw new Error('no such account'); }))).toEqual({ error: 'no such account', after: 500 });
    expect(await settling(noSoonerThan(500, () => { throw new Error('at once'); }))).toEqual({ error: 'at once', after: 500 });
  });

  it('cannot hide work that takes longer', async () => {
    expect(await settling(noSoonerThan(500, async () => (await after(700), 'slow')))).toEqual({ value: 'slow', after: 700 });
  });
});
