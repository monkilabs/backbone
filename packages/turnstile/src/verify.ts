const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Cloudflare's own limit. Anything longer is not a token, and is not worth sending. */
const MAX_TOKEN_LENGTH = 2048;
const DEFAULT_TIMEOUT_MS = 5_000;

export interface VerifyTurnstileOptions {
  /** What the browser sent. Any value is safe to pass, as it comes out of a request body. */
  token: unknown;
  /** The widget's secret key, from the caller's environment. */
  secret: string | undefined;
  /** The visitor's address (`clientIp`), which Cloudflare weighs. */
  remoteIp?: string | undefined;
  /** The hostname, or hostnames, the widget must have been solved on: no scheme and no port. */
  expectedHostname?: string | readonly string[] | undefined;
  /** The `action` the widget was rendered with. */
  expectedAction?: string | undefined;
  /** How long to wait for Cloudflare. 5 seconds by default. */
  timeoutMs?: number | undefined;
  /** In place of the global `fetch`. */
  fetch?: typeof fetch | undefined;
}

/**
 * Why a token was not accepted.
 *
 * About the visitor: `missing-token`, `rejected` (forged, expired or used
 * before), `wrong-hostname` and `wrong-action` (a real token, solved on another
 * site or for another form).
 *
 * About the server, whoever the visitor is: `missing-secret` (nothing was
 * checked), `invalid-secret` (Cloudflare does not know the secret) and
 * `unavailable` (Cloudflare could not be reached, or gave no verdict).
 */
export type TurnstileFailure =
  | 'missing-token'
  | 'rejected'
  | 'wrong-hostname'
  | 'wrong-action'
  | 'missing-secret'
  | 'invalid-secret'
  | 'unavailable';

export type TurnstileResult =
  | { ok: true; hostname: string | null; action: string | null }
  /** `detail` is for the server's log, not for the visitor. */
  | { ok: false; reason: TurnstileFailure; detail: string };

const failure = (reason: TurnstileFailure, detail: string): TurnstileResult => ({ ok: false, reason, detail });

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** Node's fetch calls every fault of the network "fetch failed". Which one it was is in the error's cause. */
function describeError(error: unknown): string {
  // A caller's own fetch can throw anything, and this function never throws.
  try {
    if (!(error instanceof Error)) return String(error);
    const cause = error.cause as { code?: unknown; message?: unknown } | null | undefined;
    const why = text(cause?.code) || text(cause?.message);
    return why ? `${error.message} (${why})` : error.message;
  } catch {
    return 'an error without a description';
  }
}

/**
 * Asks Cloudflare whether a Turnstile token is good.
 *
 * Never throws and never logs: every outcome is an answer, and what to do with
 * one is the caller's decision. In particular a server without a secret says
 * so, where a check that passed in silence would leave a form unprotected.
 * A token can be checked once, so after any failure the widget needs a reset.
 */
export async function verifyTurnstile(options: VerifyTurnstileOptions): Promise<TurnstileResult> {
  const { token, secret, remoteIp, expectedHostname, expectedAction, timeoutMs = DEFAULT_TIMEOUT_MS, fetch: fetchImpl = fetch } = options;
  if (!secret) return failure('missing-secret', 'no Turnstile secret is set');
  if (typeof token !== 'string' || !token) return failure('missing-token', 'the request has no Turnstile token');
  if (token.length > MAX_TOKEN_LENGTH) return failure('rejected', `longer than ${MAX_TOKEN_LENGTH} characters`);

  let status: number | undefined;
  let answer: { success?: unknown; 'error-codes'?: unknown; hostname?: unknown; action?: unknown } | null;
  try {
    const response = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token, ...(remoteIp ? { remoteip: remoteIp } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    answer = (await response.json()) as typeof answer;
  } catch (error) {
    const message = describeError(error);
    return failure('unavailable', status === undefined ? message : `HTTP ${status}: ${message}`);
  }

  // Cloudflare says no with HTTP 200 or 400, so the status decides nothing.
  if (answer?.success !== true) {
    const codes = Array.isArray(answer?.['error-codes']) ? answer['error-codes'].map(String) : [];
    const detail = codes.join(', ') || 'no error code';
    if (codes.includes('invalid-input-secret') || codes.includes('missing-input-secret')) return failure('invalid-secret', detail);
    if (answer?.success !== false || codes.includes('internal-error')) return failure('unavailable', `HTTP ${status}: ${detail}`);
    return failure('rejected', detail);
  }

  const hostname = text(answer.hostname);
  const action = text(answer.action);
  if (expectedHostname !== undefined && !(hostname !== null && [expectedHostname].flat().includes(hostname))) {
    return failure('wrong-hostname', `solved on ${JSON.stringify(hostname)}`);
  }
  if (expectedAction !== undefined && action !== expectedAction) {
    return failure('wrong-action', `solved for the action ${JSON.stringify(action)}`);
  }
  return { ok: true, hostname, action };
}
