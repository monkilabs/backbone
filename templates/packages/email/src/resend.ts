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
function logInstead(to: string, subject: string, html: string): boolean {
  if (process.env.EMAIL_LOG_ONLY !== 'true' || !isLocalDeployment()) return false;
  const text = html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  console.log(`[email] not sent (EMAIL_LOG_ONLY), to ${to}: ${subject}\n${text}`);
  return true;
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
  apiKey,
  from,
  timeoutMs = DEFAULT_SEND_TIMEOUT_MS,
}: {
  to: string;
  subject: string;
  html: string;
  apiKey: string;
  from: string;
  timeoutMs?: number;
}): Promise<void> {
  if (logInstead(to, subject, html)) return;
  const controller = new AbortController();
  const request = (async () => {
    const res = await fetch(`${emailApiUrl()}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html }),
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
