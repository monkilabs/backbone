import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { internalQuery, query, type ActionCtx, type QueryCtx } from './_generated/server';
import { role, type ROLES } from './schema';

/*
 * Who may call what. A public function is callable by anyone who has the
 * deployment's URL, so each one that reads or changes something starts with a
 * check here; hiding a button in the app is not security.
 *
 * Refusals are ConvexErrors with a `code`, the only kind of error a production
 * deployment passes to the client intact instead of as "Server Error".
 *
 * Every user has a role (schema.ts, ROLES), `user` until an admin or the
 * command line says otherwise (roles.ts).
 */

export type Role = (typeof ROLES)[number];

export type Refusal = 'NotSignedIn' | 'NotAllowed';

export const refuse = (code: Refusal): ConvexError<{ code: Refusal }> => new ConvexError({ code });

/** A user's role. A user written before roles existed has none: `user`. */
export const roleOf = (user: Doc<'users'>): Role => user.role ?? 'user';

export interface Caller {
  userId: Id<'users'>;
  user: Doc<'users'>;
  role: Role;
}

/** The signed-in caller, or null. A session whose user was deleted counts as signed out. */
export async function callerOf(ctx: QueryCtx): Promise<Caller | null> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) return null;
  const user = await ctx.db.get(userId);
  return user === null ? null : { userId, user, role: roleOf(user) };
}

/** The caller, who must be signed in. */
export async function requireUser(ctx: QueryCtx): Promise<Caller> {
  const caller = await callerOf(ctx);
  if (caller === null) throw refuse('NotSignedIn');
  return caller;
}

/** The caller, who must be signed in with one of `roles`. */
export async function requireRole(ctx: QueryCtx, ...roles: Role[]): Promise<Caller> {
  const caller = await requireUser(ctx);
  if (!roles.includes(caller.role)) throw refuse('NotAllowed');
  return caller;
}

/** The caller, who must be an admin. */
export const requireAdmin = (ctx: QueryCtx): Promise<Caller> => requireRole(ctx, 'admin');

/** The caller's role, for an action, which has no `db` to read it with. */
export const callerRole = internalQuery({
  args: {},
  returns: v.union(role, v.null()),
  handler: async (ctx) => (await callerOf(ctx))?.role ?? null,
});

/** `requireRole` for an action: the same check, run as a query with the caller's identity. */
export async function requireRoleInAction(ctx: Pick<ActionCtx, 'runQuery'>, ...roles: Role[]): Promise<Role> {
  const found = await ctx.runQuery(internal.access.callerRole, {});
  if (found === null) throw refuse('NotSignedIn');
  if (!roles.includes(found)) throw refuse('NotAllowed');
  return found;
}

/**
 * Whether the caller is signed in, and their role: what the app needs to show
 * or hide an admin's tools. Open to anybody, since it tells the caller only
 * about themselves. Hiding a tool is for the eye only: the function behind it
 * still checks.
 */
export const viewer = query({
  args: {},
  returns: v.object({ signedIn: v.boolean(), role: v.union(role, v.null()) }),
  handler: async (ctx) => {
    const caller = await callerOf(ctx);
    return { signedIn: caller !== null, role: caller?.role ?? null };
  },
});
