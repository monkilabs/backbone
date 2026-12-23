import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rateLimitCases } from '../../specs/rate-limit/index.cjs';
import type { RateLimiter } from '../../specs/rate-limit/index.cjs';
import { database, handlerOf, type Tables } from '../convex-auth/harness.js';
import { DAY, MemoryLimiter, permitted, wrongLimiters } from './rate-limiters.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('the rate-limit spec and its cases', () => {
  const spec = readFileSync(join(ROOT, 'src/specs/rate-limit/SPEC.md'), 'utf8');
  const required = [...spec.matchAll(/^- (RATE-A?\d+) {2}/gm)].map((match) => match[1]!);

  it('has a case for every requirement, and a requirement for every case', () => {
    expect(required.length).toBeGreaterThan(0);
    expect(new Set(rateLimitCases.map(({ id }) => id))).toEqual(new Set(required));
  });

  it('starts every title with the ID, and uses no title twice', () => {
    const titles = rateLimitCases.map(({ title }) => title);
    expect(rateLimitCases.filter(({ id, title }) => !title.startsWith(`${id} `))).toEqual([]);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('has no open question', () => {
    expect(spec).not.toMatch(/^\W*OPEN:/m);
  });
});

// A test that can't fail proves nothing: each of these breaks one requirement,
// and a case named after that requirement has to notice.
describe('the cases on deliberately wrong limiters', () => {
  const failing = async (make: () => RateLimiter): Promise<string[]> => {
    const ids: string[] = [];
    for (const { id, run } of rateLimitCases) {
      await run(make()).catch(() => ids.push(id));
    }
    return ids;
  };

  it('pass on a correct one', async () => {
    expect(await failing(() => new MemoryLimiter(DAY))).toEqual([]);
  });

  it.each(Object.entries(permitted))('pass on one the spec permits: %s', async (_name, Limiter) => {
    expect(await failing(() => new Limiter(DAY))).toEqual([]);
  });

  it.each(wrongLimiters.map((wrong) => [wrong.breaks, wrong.name, wrong.Limiter] as const))('%s catches: %s', async (breaks, _name, Limiter) => {
    expect(await failing(() => new Limiter(DAY))).toContain(breaks);
  });
});

// The generated app's own limiter, templates/backend/convex/rateLimit.ts.
describe('the Convex template follows the spec', () => {
  let utils: typeof import('../../../templates/backend/convex/rateLimitUtils.js');
  let functions: Record<string, unknown>;

  beforeAll(async () => {
    utils = await import(join(ROOT, 'templates/backend/convex/rateLimitUtils.ts'));
    functions = await import(join(ROOT, 'templates/backend/convex/rateLimit.ts'));
  });
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function templateLimiter(): RateLimiter {
    const world = { tables: {} as Tables, seq: 0 };
    const db = database(world);
    const guard = handlerOf('rateLimit:guard', functions.guard);
    const sweep = handlerOf('rateLimit:sweepExpiredAttempts', functions.sweepExpiredAttempts);
    return {
      longestWindowMs: utils.MAX_RATE_LIMIT_WINDOW_MS,
      setTime: (ms) => vi.setSystemTime(ms),
      async attempt(identifier, { max, windowMs }) {
        try {
          await guard({ db }, { identifier, maxAttempts: max, windowMs });
          return true;
        } catch (error) {
          if (error instanceof ConvexError && error.data.code === 'RateLimited') return false;
          throw error;
        }
      },
      wait: (identifier, { max, windowMs }) => utils.rateLimitWaitMs(db as never, identifier, max, windowMs),
      async cleanUp() {
        for (let runs = 1; runs > 0; runs -= 1) {
          await sweep({ db, scheduler: { runAfter: async () => void (runs += 1) } }, {});
        }
      },
      async store(counters) {
        for (const { key, openedAt, count } of counters) {
          await db.insert('rateLimitAttempts', { identifier: key, windowStart: openedAt, count });
        }
      },
      storedKeys: async () => Object.values(world.tables.rateLimitAttempts ?? {}).map((row) => row.identifier as string),
    };
  }

  it.each(rateLimitCases.map((test) => [test.title, test] as const))('%s', (_title, test) => test.run(templateLimiter()));
});
