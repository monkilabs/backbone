import crons from '../crons';

const jobs = (crons as unknown as { crons: Record<string, { name: string; schedule: unknown }> }).crons;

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
});
