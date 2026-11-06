import crons from '../crons';

/**
 * Only what the type system cannot see. That every cron targets a function
 * that exists is not tested here: `internal` is derived from the source at
 * type-check time, so a renamed target already fails `nx typecheck convex`.
 */
type CronEntry = { name: string; args: unknown[]; schedule: { type: string; hours?: number; minutes?: number } };

const jobs = (crons as unknown as { crons: Record<string, CronEntry> }).crons;

/**
 * Jobs that run more often than hourly, in minutes. Each needs a reason, next
 * to its entry: a sub-hourly job runs at least 48 times a day on every
 * deployment. None does yet.
 */
const SUB_HOURLY: Record<string, number> = {};

describe('crons', () => {
  it.each([
    ['abandoned sign-in locale rows', 'sweepStaleEmailLocales', 'emailLocale/sweepStaleLocales'],
    ['expired rate-limit counters', 'sweepExpiredRateLimits', 'rateLimit/sweepExpiredAttempts'],
  ])('sweeps %s every hour', (_what, job, fn) => {
    expect(jobs[job]).toEqual(
      expect.objectContaining({
        name: fn,
        schedule: expect.objectContaining({ type: 'interval', hours: 1 }),
      }),
    );
  });

  it('registers exactly this set of jobs', () => {
    // Deleting a crons.interval(...) call is valid TypeScript and breaks no
    // other test. The table it swept just grows, and the first symptom is a
    // disk or a bill. This list is what notices.
    expect(Object.keys(jobs).sort()).toEqual(['sweepExpiredRateLimits', 'sweepStaleEmailLocales']);
  });

  it('schedules every job in whole, positive hours, except the listed sub-hourly ones', () => {
    // `{ seconds: 6 }` instead of `{ hours: 6 }` is a valid schedule and a typed
    // way to run a sweep 600 times an hour. (Convex itself refuses a zero or
    // fractional interval when crons.ts loads; the unit is what it lets by.)
    for (const [name, entry] of Object.entries(jobs)) {
      if (name in SUB_HOURLY) {
        expect({ name, ...entry.schedule }).toEqual({ name, type: 'interval', minutes: SUB_HOURLY[name] });
        continue;
      }
      expect({ name, ...entry.schedule }).toEqual({ name, type: 'interval', hours: expect.any(Number) });
      expect(Number.isInteger(entry.schedule.hours)).toBe(true);
      expect(entry.schedule.hours).toBeGreaterThan(0);
    }
  });

  it('gives each job its own target', () => {
    // Two crons on one function is legal and doubles that job's rate.
    // Copy-paste is how it happens: each entry starts as a copy of the one
    // above it.
    const targets = Object.values(jobs).map((job) => job.name);
    expect(new Set(targets).size).toBe(targets.length);
  });
});
