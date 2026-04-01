"use node";

import { scrypt } from "node:crypto";
import { ConvexError, v } from 'convex/values';
import { action } from './_generated/server';
import { internal } from './_generated/api';
import { getAuthUserId } from '@convex-dev/auth/server';
import { alphabet, generateRandomString } from 'oslo/crypto';
import { passwordResetEmail } from '../packages/email/src/templates';
import { sendEmail } from '../packages/email/src/resend';

/** Hash a password using the same Scrypt params as oslo/password (matches @convex-dev/auth). */
function hashPassword(password: string): Promise<string> {
  const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex');
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 }, (err, key) => {
      if (err) return reject(err);
      resolve(`${salt}:${key.toString('hex')}`);
    });
  });
}

/** Request a password change — generates OTP and sends email. Requires authenticated user. */
export const requestPasswordChange = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const email = await ctx.runQuery(internal.email.getUserEmailInternal, { userId });
    if (!email) throw new ConvexError('No email found');

    const locale = await ctx.runQuery(internal.email.getUserLocale, { userId });

    const code = generateRandomString(8, alphabet('0-9'));
    const expiresAt = Date.now() + 15 * 60 * 1000; // 15 minutes

    await ctx.runMutation(internal.userSettings.storePasswordChangeCode, { userId, code, expiresAt });

    const { subject, html } = passwordResetEmail(code, locale);
    await sendEmail({
      to: email,
      subject,
      html,
      apiKey: process.env.AUTH_RESEND_KEY ?? '',
      from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
    });
  },
});

/** Verify password change code and set new password. Requires authenticated user. */
export const confirmPasswordChange = action({
  args: { code: v.string(), newPassword: v.string() },
  handler: async (ctx, { code, newPassword }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Not authenticated');

    const stored = await ctx.runQuery(internal.userSettings.getPasswordChangeCode, { userId });
    if (!stored.code || stored.expiresAt < Date.now()) {
      throw new ConvexError('Code expired or not found');
    }
    if (stored.code !== code) {
      throw new ConvexError('Invalid code');
    }

    const email = await ctx.runQuery(internal.email.getUserEmailInternal, { userId });
    if (!email) throw new ConvexError('No email found');

    const newSecret = await hashPassword(newPassword);

    await ctx.runMutation(internal.userSettings.updatePasswordHash, { email, newSecret });
    await ctx.runMutation(internal.userSettings.clearPasswordChangeCode, { userId });
  },
});
