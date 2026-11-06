import crons from '../crons';

describe('crons', () => {
  it('sweeps abandoned sign-in locale rows every hour', () => {
    const jobs = (crons as unknown as { crons: Record<string, { name: string; schedule: unknown }> }).crons;

    expect(jobs['sweepStaleEmailLocales']).toEqual(
      expect.objectContaining({
        name: 'emailLocale/sweepStaleLocales',
        schedule: expect.objectContaining({ type: 'interval', hours: 1 }),
      }),
    );
  });
});
