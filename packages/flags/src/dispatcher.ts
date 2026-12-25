/** The part of undici's Dispatcher that fetch calls. */
interface Dispatcher {
  dispatch: (options: object, handler: unknown) => boolean;
}

/** Where undici, the fetch in Node.js, keeps the dispatcher that every request goes through. */
const USUAL = Symbol.for('undici.globalDispatcher.1');

/**
 * How long a request that has lost its signal may wait for the next byte.
 * Longer than a page waits: nobody waits for this one, and a flag server that
 * needs 5 seconds could otherwise never renew a cached answer. Shorter than the
 * 10 seconds that Docker gives a container to end.
 */
const RENEWAL_TIMEOUT_MS = 8000;

/**
 * A time limit that is not a signal.
 *
 * Next.js shows a cached answer that is too old, and asks for a new one behind
 * the page. It takes the signal off that request. To a flag server that hangs,
 * each visit would then leave a request open for the 5 minutes fetch waits by
 * itself, and `next start` waits for them before it ends. It passes the other
 * options on, `dispatcher` among them.
 *
 * Undefined where fetch has no dispatcher in sight: on another runtime, and in
 * Jest, whose globals are not those of Node.js.
 */
export function limitedDispatcher(own: unknown): Dispatcher | undefined {
  // Node.js loads undici, which sets the usual one, when something first uses it.
  void globalThis.Headers;
  const dispatcher = (own ?? (globalThis as unknown as Record<symbol, unknown>)[USUAL]) as Partial<Dispatcher> | undefined;
  if (typeof dispatcher?.dispatch !== 'function') return undefined;
  const { dispatch } = dispatcher;
  const limits = { headersTimeout: RENEWAL_TIMEOUT_MS, bodyTimeout: RENEWAL_TIMEOUT_MS };
  return { dispatch: (options, handler) => dispatch.call(dispatcher, { ...options, ...limits }, handler) };
}
