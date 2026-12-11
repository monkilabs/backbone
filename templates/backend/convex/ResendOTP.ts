import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { normalizeAuthEmail } from './authEmail';
import { DIGIT_ALPHABET, randomString } from './random';
import { verificationCodeEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';

type ActionCtxLike = {
  runQuery: (ref: unknown, args: unknown) => Promise<unknown>;
  runMutation: (ref: unknown, args: unknown) => Promise<unknown>;
};

/**
 * The library looks an emailed code up by its hash alone; this check is what
 * ties the code to the address the request names. Without it, a reset code
 * emailed to your own account changes the password of any address you type
 * (the library's own Email() provider has the same check). Since
 * @convex-dev/auth 0.0.96 the reset flow also checks this itself; this stays
 * as defence in depth, and for whichever version a project moves to. Both
 * code providers use it, and convex/auth.ts refuses to start with one that
 * lacks an `authorize`. Both sides are in one spelling: convex/auth.ts hands
 * every flow the address normalised (authEmail.ts), and its profile stores
 * the account under the same one.
 */
export async function codeMustBelongToEmail(
  params: Record<string, unknown>,
  // The authAccounts row the code was sent for.
  account: Record<string, unknown>,
): Promise<void> {
  if (typeof params.email !== 'string' || params.email !== account.providerAccountId) {
    // 0.0.96 catches this and fails the code as a wrong one ('Could not verify
    // code', the attempt counted); should a version pass it on, it is the
    // answer a wrong code gets, so the check reveals nothing either way.
    throw new ConvexError({ code: 'InvalidCode' });
  }
}

export const ResendOTP = {
  id: 'resend-otp',
  type: 'email' as const,
  name: 'Resend',
  from: 'noreply',
  maxAge: 900,
  options: {},
  authorize: codeMustBelongToEmail,
  async sendVerificationRequest(
    { identifier: email, token }: { identifier: string; token: string; [key: string]: unknown },
    ctx?: ActionCtxLike,
  ) {
    let locale = 'en';
    if (ctx) {
      // At most 5 codes an hour per address, so no one can pump verification mail
      // at someone's inbox or through the email provider's quota.
      // Counted here, although the library has already replaced the address's
      // last code, so the refused 6th request voids the 5th: a sign-in sends
      // only once the library has checked the password, and counting before
      // it would count wrong passwords too, answering RateLimited only for
      // addresses with an unverified account.
      await ctx.runMutation(internal.rateLimit.guard, {
        identifier: `otp-signup:${normalizeAuthEmail(email)}`,
        maxAttempts: 5,
        windowMs: 60 * 60 * 1000,
      });

      locale = (await ctx.runQuery(internal.emailLocale.getLocale, { email })) as string;
      // The row holds the address and is no longer needed. Awaited: a promise
      // still pending when the action returns may never run.
      await ctx.runMutation(internal.emailLocale.deleteLocale, { email });
    }
    const { subject, html, text } = verificationCodeEmail(token, locale);
    await sendEmail({
      to: email,
      subject,
      html,
      text,
      apiKey: process.env.AUTH_RESEND_KEY ?? '',
      from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
    });
  },
  generateVerificationToken() {
    return randomString(8, DIGIT_ALPHABET);
  },
};
