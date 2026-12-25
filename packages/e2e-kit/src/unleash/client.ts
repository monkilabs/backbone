import { control, standInUrl } from '../local.js';

export interface UnleashFake {
  /**
   * Switches flags for everybody who asks from now on. An app keeps what it read
   * for a while, and a page already built keeps it for good: start a stand-in of
   * its own for a test that needs a flag the other way round from the start.
   */
  set(flags: Record<string, boolean>): Promise<void>;
  /** How many times the definitions were read. */
  reads(): Promise<number>;
}

/** Drives a stand-in started with `startUnleashFake` or `e2e-kit unleash`. */
export function unleashFake(url: string | undefined): UnleashFake {
  const what = 'The stand-in for Unleash';
  // Its API lives under /api, which is what an app is given.
  const base = standInUrl(what, url).replace(/\/api$/, '');
  return {
    set: async (flags) => void (await control(what, base, 'POST', 'flags', flags)),
    reads: async () => (await control<{ reads: number }>(what, base, 'GET', 'reads')).reads,
  };
}
