import { ConvexError } from 'convex/values';
import * as rateLimit from '../rateLimit';
import { MAX_RATE_LIMIT_WINDOW_MS } from '../rateLimitUtils';
import { fakeConvex } from './fakeConvex';

const NOW = Date.UTC(2026, 0, 15, 12);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

let now = NOW;
beforeEach(() => {
  now = NOW;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  jest.restoreAllMocks();
});

const backend = () => fakeConvex({ functions: { rateLimit } });
const guard = (t: ReturnType<typeof backend>, identifier = 'otp-reset:a@example.com', maxAttempts = 3, windowMs = HOUR) =>
  t.run(rateLimit.guard, { identifier, maxAttempts, windowMs });

describe('guard', () => {
  it('allows the limit, then refuses with a RateLimited ConvexError', async () => {
    const t = backend();
    for (let i = 0; i < 3; i++) await guard(t);

    const refused = await guard(t).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(ConvexError);
    expect((refused as ConvexError<{ code: string }>).data).toEqual(expect.objectContaining({ code: 'RateLimited' }));
  });

  it('opens a fresh window once the old one has passed', async () => {
    const t = backend();
    for (let i = 0; i < 3; i++) await guard(t);
    now = NOW + HOUR;

    await expect(guard(t)).resolves.toBeNull();
    expect(t.rows('rateLimitAttempts')).toEqual([expect.objectContaining({ windowStart: NOW + HOUR, count: 1 })]);
  });

  it('counts each identifier on its own', async () => {
    const t = backend();
    for (let i = 0; i < 3; i++) await guard(t, 'otp-reset:a@example.com');

    await expect(guard(t, 'otp-reset:b@example.com')).resolves.toBeNull();
  });

  it('refuses a window longer than the sweep keeps rows, which would reset the limit early', async () => {
    const t = backend();

    await expect(guard(t, 'x', 3, MAX_RATE_LIMIT_WINDOW_MS + 1)).rejects.toThrow('exceeds MAX_RATE_LIMIT_WINDOW_MS');
  });
});

describe('sweepExpiredAttempts', () => {
  it('deletes counters whose window started more than a day ago', async () => {
    const t = backend();
    t.insert('rateLimitAttempts', { identifier: 'old', windowStart: NOW - MAX_RATE_LIMIT_WINDOW_MS - 1, count: 3 });
    t.insert('rateLimitAttempts', { identifier: 'edge', windowStart: NOW - MAX_RATE_LIMIT_WINDOW_MS, count: 3 });
    t.insert('rateLimitAttempts', { identifier: 'live', windowStart: NOW - HOUR, count: 1 });

    await expect(t.run(rateLimit.sweepExpiredAttempts, {})).resolves.toEqual({ deleted: 1 });

    expect(t.rows('rateLimitAttempts').map((row) => row.identifier).sort()).toEqual(['edge', 'live']);
    expect(t.scheduled).toEqual([]);
  });

  it('runs again straight away after a full batch', async () => {
    const t = backend();
    for (let i = 0; i < 501; i++) {
      t.insert('rateLimitAttempts', { identifier: `old${i}`, windowStart: NOW - 2 * MAX_RATE_LIMIT_WINDOW_MS - i, count: 1 });
    }

    await expect(t.run(rateLimit.sweepExpiredAttempts, {})).resolves.toEqual({ deleted: 500 });
    expect(t.scheduled).toEqual([expect.objectContaining({ name: 'rateLimit/sweepExpiredAttempts', delayMs: 0 })]);
  });
});
