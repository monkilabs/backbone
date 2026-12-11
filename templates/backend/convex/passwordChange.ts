"use node";

import { ConvexError, v } from 'convex/values';
import { action } from './_generated/server';
import { internal } from './_generated/api';
import { getAuthSessionId, getAuthUserId, invalidateSessions, modifyAccountCredentials } from '@convex-dev/auth/server';
import { passwordResetEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';
import { DIGIT_ALPHABET, randomString } from './random';

const HOUR_MS = 60 * 60 * 1000;
const CODE_LIFETIME_MS = 15 * 60 * 1000;

// The rule sign-up and the reset code enforce: @convex-dev/auth's Password
// provider refuses a shorter password, but only inside its own flows, and
// `modifyAccountCredentials` below is not one of them.
const MIN_PASSWORD_LENGTH = 8;

/** SHA-256 of the text's UTF-8 bytes, in lower-case hex: what the row keeps of a code. */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Compares two digests in time that doesn't depend on where they first differ. */
function timingSafeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Request a password change — generates OTP and sends email. Requires authenticated user. */
export const requestPasswordChange = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const email = await ctx.runQuery(internal.email.getUserEmailInternal, { userId });
    if (!email) throw new ConvexError('No email found');

    // No pumping mail at the inbox or the email provider's quota.
    await ctx.runMutation(internal.rateLimit.guard, {
      identifier: `password-change:${userId}`,
      maxAttempts: 5,
      windowMs: HOUR_MS,
    });

    const locale = await ctx.runQuery(internal.email.getUserLocale, { userId });

    const code = randomString(8, DIGIT_ALPHABET);
    const expiresAt = Date.now() + CODE_LIFETIME_MS;

    // Only the email carries the code: it proves the caller holds the inbox,
    // which a stolen session does not give.
    const codeHash = await sha256Hex(code);
    await ctx.runMutation(internal.userSettings.storePasswordChangeCode, { userId, codeHash, expiresAt });

    const { subject, html, text } = passwordResetEmail(code, locale);
    await sendEmail({
      to: email,
      subject,
      html,
      text,
      apiKey: process.env.AUTH_RESEND_KEY ?? '',
      from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
    });
  },
});

/**
 * Cancel an in-flight password change. Clears the stored code so the email
 * can't be used after the user backs out. No-op when no code is pending.
 */
export const cancelPasswordChange = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');
    await ctx.runMutation(internal.userSettings.clearPasswordChangeCode, { userId });
  },
});

/** Verify password change code and set new password. Requires authenticated user. */
export const confirmPasswordChange = action({
  args: { code: v.string(), newPassword: v.string() },
  handler: async (ctx, { code, newPassword }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');
    if (newPassword.length < MIN_PASSWORD_LENGTH) throw new ConvexError('Invalid password');

    // Counted in its own mutation before the check, so a wrong guess counts
    // too. Ten per code lifetime keeps an 8-digit code out of reach.
    await ctx.runMutation(internal.rateLimit.guard, {
      identifier: `password-change-code:${userId}`,
      maxAttempts: 10,
      windowMs: CODE_LIFETIME_MS,
    });

    const stored = await ctx.runQuery(internal.userSettings.getPasswordChangeCode, { userId });
    if (!stored.codeHash || stored.expiresAt < Date.now()) {
      throw new ConvexError('Code expired or not found');
    }
    // A code stored in plain text by an earlier version never matches a
    // digest; its holder asks for a new one.
    if (!timingSafeStringEqual(stored.codeHash, await sha256Hex(code))) {
      throw new ConvexError('Invalid code');
    }

    const email = await ctx.runQuery(internal.email.getUserEmailInternal, { userId });
    if (!email) throw new ConvexError('No email found');

    // The library hashes the password the way its own sign-in checks it.
    await modifyAccountCredentials(ctx, {
      provider: 'password',
      account: { id: email, secret: newPassword },
    });
    await ctx.runMutation(internal.userSettings.clearPasswordChangeCode, { userId });
    // Every other session ends, as the library's own reset does: a session
    // someone stole must not outlive the change it was meant to survive.
    const sessionId = await getAuthSessionId(ctx);
    await invalidateSessions(ctx, { userId, except: sessionId ? [sessionId] : [] });
  },
});
