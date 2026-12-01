import { createAccount } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { isLocalDeployment } from '../packages/email/src/resend';
import { role } from './schema';

/*
 * Accounts made by a script rather than a sign-up: the first admin of a local
 * backend (`npm run db:setup -- --admin you@example.com`), and test users.
 *
 * These are internal, so only the deployment's own key reaches them, and they
 * refuse to run unless SEED_ALLOWED is "true" on a local deployment as well:
 * a seeded account skips the emailed code that proves an address.
 */

function assertSeedingAllowed(): void {
  if (process.env.SEED_ALLOWED !== 'true' || !isLocalDeployment()) {
    throw new ConvexError({ code: 'SeedingNotAllowed' });
  }
}

/** A password nobody chose: 24 characters from 18 random bytes. */
function newPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

export const userByEmail = internalQuery({
  args: { email: v.string() },
  returns: v.union(v.id('users'), v.null()),
  handler: async (ctx, { email }) => {
    const user = await ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', email))
      .first();
    return user?._id ?? null;
  },
});

/** What confirming the emailed code would have done: the account and the user marked verified. */
export const markVerified = internalMutation({
  args: { userId: v.id('users'), email: v.string(), role },
  returns: v.null(),
  handler: async (ctx, { userId, email, role: given }) => {
    assertSeedingAllowed();
    const account = await ctx.db
      .query('authAccounts')
      .withIndex('providerAndAccountId', (q) => q.eq('provider', 'password').eq('providerAccountId', email))
      .unique();
    if (account === null) throw new ConvexError({ code: 'NoPasswordAccount' });
    await ctx.db.patch(account._id, { emailVerified: email });
    await ctx.db.patch(userId, { emailVerificationTime: Date.now(), role: given });
    return null;
  },
});

/**
 * Makes a verified password account with a role, and returns its password,
 * once. An email that already has a user keeps its password and gets the
 * role: a second run of the setup changes nothing else.
 *
 *   npx convex run seed:user '{"email":"you@example.com","role":"admin"}'
 */
export const user = internalAction({
  args: { email: v.string(), role, password: v.optional(v.string()) },
  returns: v.object({ created: v.boolean(), password: v.union(v.string(), v.null()) }),
  handler: async (ctx, { email, role: given, password }) => {
    assertSeedingAllowed();
    const existing = await ctx.runQuery(internal.seed.userByEmail, { email });
    if (existing !== null) {
      if (given === 'admin') await ctx.runMutation(internal.roles.makeAdmin, { email });
      return { created: false, password: null };
    }
    const secret = password ?? newPassword();
    // The Password provider's own path, so the secret is hashed exactly as a
    // real sign-up would hash it.
    const { user: created } = await createAccount(ctx, {
      provider: 'password',
      account: { id: email, secret },
      profile: { email },
    });
    await ctx.runMutation(internal.seed.markVerified, { userId: created._id, email, role: given });
    return { created: true, password: secret };
  },
});
