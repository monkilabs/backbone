/**
 * Unified email sender via Resend HTTP API.
 * Used by both @convex-dev/auth OTP providers and transactional emails.
 *
 * `timeoutMs` aborts a request that takes longer, so a caller that has to
 * answer within a known time (the password reset) isn't held up by a slow API.
 */
export async function sendEmail({
  to,
  subject,
  html,
  apiKey,
  from,
  timeoutMs,
}: {
  to: string;
  subject: string;
  html: string;
  apiKey: string;
  from: string;
  timeoutMs?: number;
}): Promise<void> {
  const controller = timeoutMs === undefined ? undefined : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html }),
      signal: controller?.signal,
    });
    if (!res.ok) {
      throw new Error(`Resend error: ${res.status} ${await res.text()}`);
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
