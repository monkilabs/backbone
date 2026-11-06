import { alphabet, generateRandomString } from 'oslo/crypto';
import { internal } from './_generated/api';
import { verificationCodeEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';

type ActionCtxLike = {
  runQuery: (ref: unknown, args: unknown) => Promise<unknown>;
  runMutation: (ref: unknown, args: unknown) => Promise<unknown>;
};

export const ResendOTP = {
  id: 'resend-otp',
  type: 'email' as const,
  name: 'Resend',
  from: 'noreply',
  maxAge: 900,
  options: {},
  async sendVerificationRequest(
    { identifier: email, token }: { identifier: string; token: string; [key: string]: unknown },
    ctx?: ActionCtxLike,
  ) {
    let locale = 'en';
    if (ctx) {
      // At most 5 codes an hour per address, so no one can pump verification mail
      // at someone's inbox or through the email provider's quota.
      await ctx.runMutation(internal.rateLimit.guard, {
        identifier: `otp-signup:${email.trim().toLowerCase()}`,
        maxAttempts: 5,
        windowMs: 60 * 60 * 1000,
      });

      locale = (await ctx.runQuery(internal.emailLocale.getLocale, { email })) as string;
      // The row holds the address and is no longer needed. Awaited: a promise
      // still pending when the action returns may never run.
      await ctx.runMutation(internal.emailLocale.deleteLocale, { email });
    }
    const { subject, html } = verificationCodeEmail(token, locale);
    await sendEmail({
      to: email,
      subject,
      html,
      apiKey: process.env.AUTH_RESEND_KEY ?? '',
      from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
    });
  },
  generateVerificationToken() {
    return generateRandomString(8, alphabet('0-9'));
  },
};
