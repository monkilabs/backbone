/**
 * How long a send may take when the caller names no deadline. An unbounded
 * fetch in a Convex action holds the action, and its quota, for as long as
 * the API hangs; upstream bounds every send at 10 s for that reason.
 */
export const DEFAULT_SEND_TIMEOUT_MS = 10_000;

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
  const controller = new AbortController();
  const request = (async () => {
    const res = await fetch('https://api.resend.com/emails', {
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
