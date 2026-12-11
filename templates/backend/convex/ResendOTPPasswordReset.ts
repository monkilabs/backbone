import { internal } from './_generated/api';
import { passwordResetEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';
import { codeMustBelongToEmail } from './ResendOTP';
import { DIGIT_ALPHABET, randomString } from './random';

type ActionCtxLike = {
  runQuery: (ref: unknown, args: unknown) => Promise<unknown>;
  runMutation: (ref: unknown, args: unknown) => Promise<unknown>;
};

/**
 * The longest the reset email may take to send. convex/auth.ts answers every
 * reset after a floor above this, so a slow send can't make the answer for an
 * existing account measurably later than for an unknown one.
 */
export const RESET_SEND_TIMEOUT_MS = 1500;

// The per-address limit on reset emails is counted in convex/auth.ts, before
// the library runs: by the time this is called the library has already
// replaced the account's previous code, so refusing here would void the code
// in the user's inbox and send nothing.
export const ResendOTPPasswordReset = {
  id: 'resend-otp-password-reset',
  type: 'email' as const,
  name: 'Resend',
  from: 'noreply',
  maxAge: 900,
  options: {},
  // Without it, any account's reset code would change any other's password.
  authorize: codeMustBelongToEmail,
  async sendVerificationRequest(
    { identifier: email, token }: { identifier: string; token: string; [key: string]: unknown },
    ctx?: ActionCtxLike,
  ) {
    let locale = 'en';
    if (ctx) {
      locale = (await ctx.runQuery(internal.emailLocale.getLocale, { email })) as string;
      // The row holds the address and is no longer needed. Awaited: a promise
      // still pending when the action returns may never run.
      await ctx.runMutation(internal.emailLocale.deleteLocale, { email });
    }
    const { subject, html, text } = passwordResetEmail(token, locale);
    await sendEmail({
      to: email,
      subject,
      html,
      text,
      apiKey: process.env.AUTH_RESEND_KEY ?? '',
      from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
      timeoutMs: RESET_SEND_TIMEOUT_MS,
    });
  },
  generateVerificationToken() {
    return randomString(8, DIGIT_ALPHABET);
  },
};
