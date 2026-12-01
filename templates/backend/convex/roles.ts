import { ConvexError, v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import { internalMutation, mutation, type MutationCtx } from './_generated/server';
import { requireAdmin, roleOf, type Role } from './access';
import { role } from './schema';

/*
 * Giving users roles. An admin does it in the app (`setRole`); the first
 * admin, whom nobody can promote yet, is made from the command line
 * (`makeAdmin`).
 */

async function assign(ctx: MutationCtx, userId: Id<'users'>, to: Role): Promise<void> {
  const user = await ctx.db.get(userId);
  if (user === null) throw new ConvexError({ code: 'NoSuchUser' });
  const from = roleOf(user);
  if (from === to) return;
  // Somebody must always be able to make the next admin.
  if (from === 'admin') {
    const admins = await ctx.db
      .query('users')
      .withIndex('by_role', (q) => q.eq('role', 'admin'))
      .take(2);
    if (admins.length < 2) throw new ConvexError({ code: 'LastAdmin' });
  }
  await ctx.db.patch(userId, { role: to });
}

/** Gives a user a role. Refused for the last admin, who would leave nobody to make another. */
export const setRole = mutation({
  args: { userId: v.id('users'), role },
  returns: v.null(),
  handler: async (ctx, { userId, role: to }) => {
    await requireAdmin(ctx);
    await assign(ctx, userId, to);
    return null;
  },
});

/**
 * Makes a signed-up user an admin, from the command line, with the
 * deployment's own key. For the first admin, before there is one to do it in
 * the app:
 *
 *   npx convex run roles:makeAdmin '{"email":"you@example.com"}'
 */
export const makeAdmin = internalMutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const users = await ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', email.trim()))
      .collect();
    if (users.length !== 1) throw new ConvexError({ code: 'NoSuchUser', found: users.length });
    await assign(ctx, users[0]._id, 'admin');
    return null;
  },
});
