/**
 * How long a send may take when the caller names no deadline. An unbounded
 * fetch in a Convex action holds the action, and its quota, for as long as
 * the API hangs; upstream bounds every send at 10 s for that reason.
 */
export const DEFAULT_SEND_TIMEOUT_MS = 10_000;

/** Hosts a local Convex deployment answers on (`npx convex dev` without an account, the E2E backend). */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Whether this runs on a local deployment. Convex sets `CONVEX_CLOUD_URL` in
 * every function to the deployment's own address, so a variable copied onto
 * a real deployment by mistake cannot make it log instead of send.
 */
export function isLocalDeployment(url = process.env.CONVEX_CLOUD_URL): boolean {
  if (!url) return false;
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

const RESEND_API_URL = 'https://api.resend.com';

/**
 * Where `sendEmail` posts. The throwaway E2E backend (scripts/e2e-backend.sh)
 * points it at a local catcher (scripts/e2e-email-sink.mjs), so the specs can
 * read the codes. Honoured only together with SEED_ALLOWED, on a local
 * deployment, so a stray variable can't reroute real mail.
 */
export function emailApiUrl(): string {
  const sink = process.env.E2E_EMAIL_SINK_URL;
  if (sink && process.env.SEED_ALLOWED === 'true' && isLocalDeployment()) return sink.replace(/\/+$/, '');
  return RESEND_API_URL;
}

/**
 * Local development needs the codes, not a Resend account: with
 * `EMAIL_LOG_ONLY=true` on a local deployment (`npm run db:setup` sets it),
 * a message goes to the function log, which `npx convex dev` prints, instead
 * of to Resend. Anywhere else the variable changes nothing.
 */
function logInstead(to: string, subject: string, html: string, text: string | undefined): boolean {
  if (process.env.EMAIL_LOG_ONLY !== 'true' || !isLocalDeployment()) return false;
  const body =
    text ??
    html
      .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  console.log(`[email] not sent (EMAIL_LOG_ONLY), to ${to}: ${subject}\n${body}`);
  return true;
}

/**
 * The longest `idempotencyKey` a caller may give. Resend takes keys of 1 to 256
 * characters (https://resend.com/docs/dashboard/emails/idempotency-keys), and
 * `sendEmail` adds a slash and the 64-character digest of the email.
 */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 191;

/**
 * What a key may be made of: ids, timestamps and the separators between them.
 * Resend sets no rule, but the key travels in an HTTP header, and a key that
 * can't hold an `@` can't hold an email address either.
 */
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_.:/-]+$/;

/** SHA-256 of the text, in lower-case hex. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The `Idempotency-Key` header for one email: the caller's key, then the
 * digest of the exact body sent. Resend answers a key it has seen in the last
 * 24 hours with the first answer, and sends nothing, but only for the same
 * body; another body gets a 409 `invalid_idempotent_request`. A retry builds
 * the email again, and its body can change between tries (a fixed
 * AUTH_EMAIL_FROM, a renamed user). With the digest such a retry is a new
 * email, sent as it would be without a key, and only a byte-identical retry
 * is held back.
 */
async function idempotencyHeader(key: string, body: string): Promise<string> {
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
    // The key is not quoted: it is the caller's bug, and may be what holds an address.
    throw new Error(
      `sendEmail: an idempotency key is 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} characters of letters, digits and _.:/- (this one has ${key.length})`,
    );
  }
  return `${key}/${await sha256Hex(body)}`;
}

/**
 * Unified email sender via Resend HTTP API.
 * Used by both @convex-dev/auth OTP providers and transactional emails.
 *
 * `timeoutMs` (DEFAULT_SEND_TIMEOUT_MS when not given) bounds the whole send,
 * so a caller that has to answer within a known time (the password reset)
 * isn't held up by a slow API. The request is aborted at the deadline, and the
 * send fails then even if `fetch` ignores the abort: Convex's runtime does
 * forward the signal, but the bound must not rest on every runtime doing so.
 */
export async function sendEmail({
  to,
  subject,
  html,
  text,
  apiKey,
  from,
  timeoutMs = DEFAULT_SEND_TIMEOUT_MS,
  idempotencyKey,
}: {
  to: string;
  subject: string;
  html: string;
  /**
   * The plain-text part. Without it Resend derives one from `html`, which puts
   * a code email's code below the heading and the body.
   */
  text?: string;
  apiKey: string;
  from: string;
  timeoutMs?: number;
  /**
   * Which email this is, the same on every retry of it and on no other email,
   * so Resend sends it once however often it is tried. Ids and timestamps
   * only: never an address, a name or a code. Resend keeps a key for 24 hours;
   * a retry after that sends again. A caller that never retries needs none.
   * See `idempotencyHeader`.
   */
  idempotencyKey?: string;
}): Promise<void> {
  const body: Record<string, unknown> = { from, to: [to], subject, html };
  if (text) body.text = text;
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = await idempotencyHeader(idempotencyKey, payload);
  // After the key check, so a bad key fails locally as it would in production.
  if (logInstead(to, subject, html, text)) return;
  const controller = new AbortController();
  const request = (async () => {
    const res = await fetch(`${emailApiUrl()}/emails`, {
      method: 'POST',
      headers,
      body: payload,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Resend error: ${res.status} ${await res.text()}`);
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      // Rejected before the abort, so the caller gets this error, not the
      // AbortError the abort may cause.
      reject(new Error(`Resend request timed out after ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });
  // Whatever the request does once the deadline has passed reaches no caller:
  // the AbortError the abort causes is expected, anything else is logged.
  request.catch((error: unknown) => {
    if (!timedOut) return; // The race below hands it to the caller.
    if ((error as { name?: unknown } | null)?.name === 'AbortError') return;
    console.error('[email] Resend request failed after its deadline:', error);
  });
  try {
    await Promise.race([request, deadline]);
  } finally {
    clearTimeout(timer);
  }
}
