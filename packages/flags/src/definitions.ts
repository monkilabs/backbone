import { getDefinitions } from '@unleash/nextjs';
import { limitedDispatcher } from './dispatcher.js';
import { reasonOf } from './reason.js';

export type GetDefinitionsConfig = NonNullable<Parameters<typeof getDefinitions>[0]>;
/** What `evaluateFlags` of `@unleash/nextjs` takes. */
export type FlagDefinitions = Awaited<ReturnType<typeof getDefinitions>>;

export interface CreateGetDefinitionsOptions {
  /**
   * Reads the snapshot that `sync-unleash-flags` wrote: the JSON, or the module
   * an `import()` of it gives. A snapshot is read once and kept. No snapshot
   * (null, or an error) is asked for again the next time.
   */
  loadSnapshot: () => unknown;
}

/**
 * How long the flag server may take before the snapshot answers in its place.
 * Without a limit, a flag server that is slow or gone holds every page that
 * reads a flag until the proxy in front answers 502.
 */
export const UNLEASH_DEFINITIONS_TIMEOUT_MS = 3000;

function isUsable(value: unknown): value is FlagDefinitions {
  return typeof value === 'object' && value !== null && Array.isArray((value as { features?: unknown }).features);
}

/**
 * Makes the function a server component gets its flag definitions from. It
 * never throws: it answers the live definitions, else the snapshot, else null.
 */
export function createGetDefinitions({
  loadSnapshot,
}: CreateGetDefinitionsOptions): (config?: GetDefinitionsConfig) => Promise<FlagDefinitions | null> {
  let kept: FlagDefinitions | undefined;

  async function snapshot(): Promise<FlagDefinitions | null> {
    if (kept) return kept;
    let loaded: unknown;
    try {
      loaded = await loadSnapshot();
    } catch {
      // The function below says in the log that there is no snapshot.
      return null;
    }
    const content = (loaded as { default?: unknown } | null | undefined)?.default ?? loaded;
    // Only a hit is kept. A miss that was kept would switch the snapshot off
    // for the rest of the process after one failed read.
    if (!isUsable(content)) return null;
    kept = content;
    return kept;
  }

  return async function getDefinitionsWithFallback(config = {}) {
    // Without an address @unleash/nextjs asks localhost, with a token it makes
    // up, and complains in the log on every render. Having no flag server is
    // normal on a developer's machine, so the snapshot answers without a word.
    if (!(config.url ?? process.env.UNLEASH_SERVER_API_URL) && !process.env.NEXT_PUBLIC_UNLEASH_SERVER_API_URL) return snapshot();

    // Added to the caller's signal, not replaced by it: a caller can give up
    // sooner, and none can bring the endless wait back.
    const limit = AbortSignal.timeout(UNLEASH_DEFINITIONS_TIMEOUT_MS);
    const caller = config.fetchOptions?.signal;
    const dispatcher = limitedDispatcher((config.fetchOptions as { dispatcher?: unknown } | undefined)?.dispatcher);
    let reason: string;
    try {
      const live = await getDefinitions({
        ...config,
        fetchOptions: {
          ...config.fetchOptions,
          // The edge runtime of Next.js has no AbortSignal.any. There the limit goes first.
          signal: caller && typeof AbortSignal.any === 'function' ? AbortSignal.any([caller, limit]) : limit,
          ...(dispatcher ? { dispatcher } : {}),
        },
      });
      if (isUsable(live)) return live;
      // @unleash/nextjs hands over the body of a 401 or a 500 as if it were an answer.
      reason = 'non-conformant answer, without a features array; check that the token is still accepted, and that the address ends in /api';
    } catch (error) {
      reason = reasonOf(error, {
        url: config.url ?? (process.env.UNLEASH_SERVER_API_URL || process.env.NEXT_PUBLIC_UNLEASH_SERVER_API_URL),
        token: config.token ?? process.env.UNLEASH_SERVER_API_TOKEN,
        appName: config.appName ?? process.env.UNLEASH_APP_NAME,
      });
    }

    const fallback = await snapshot();
    console.warn(
      fallback
        ? `[unleash] live API unavailable (${reason}); serving bootstrap snapshot with ${fallback.features.length} feature(s).`
        : `[unleash] live API unavailable (${reason}) and no bootstrap snapshot present; treating all flags as off.`,
    );
    return fallback;
  };
}
