import { ConvexError } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import * as access from '../access';
import { requireAdmin, requireRole, requireRoleInAction, requireUser } from '../access';
import { action, internalMutation, query } from '../_generated/server';
import { fakeConvex } from './fakeConvex';

const codeOf = async (call: Promise<unknown>): Promise<unknown> => {
  try {
    await call;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code?: unknown }).code;
    throw e;
  }
  throw new Error('expected a refusal, and the call succeeded');
};

// What a function built on each helper sees: the caller, or a refusal.
const asUser = query({ args: {}, handler: async (ctx) => (await requireUser(ctx)).role });
const asAdmin = query({ args: {}, handler: async (ctx) => (await requireAdmin(ctx)).role });
const asAnyRole = query({ args: {}, handler: async (ctx) => (await requireRole(ctx, 'user', 'admin')).role });
const asAdminAction = action({ args: {}, handler: (ctx) => requireRoleInAction(ctx, 'admin') });

function backend() {
  const t = fakeConvex({ functions: { access } });
  const ada = t.insert('users', { email: 'ada@example.com' });
  const bob = t.insert('users', { email: 'bob@example.com', role: 'admin' });
  // A session can outlive its user: deleted, the user is nobody.
  const gone = t.insert('users', { email: 'gone@example.com' });
  t.insert('users', { email: 'other@example.com', role: 'admin' });
  return { t, ada, bob, gone };
}

describe('requireUser and requireRole', () => {
  it('refuse the signed out, and a session whose user is gone', async () => {
    const { t, gone } = backend();
    for (const fn of [asUser, asAdmin, asAnyRole]) expect(await codeOf(t.run(fn, {}))).toBe('NotSignedIn');
    await t.run(internalMutation({ args: {}, handler: (ctx) => ctx.db.delete(gone as Id<'users'>) }), {});
    expect(await codeOf(t.run(asUser, {}, { userId: gone }))).toBe('NotSignedIn');
  });

  it('give a user written before roles the role `user`', async () => {
    const { t, ada, bob } = backend();
    expect(await t.run(asUser, {}, { userId: ada })).toBe('user');
    expect(await t.run(asAnyRole, {}, { userId: ada })).toBe('user');
    expect(await t.run(asUser, {}, { userId: bob })).toBe('admin');
  });

  it('refuse a role the function does not take', async () => {
    const { t, ada, bob } = backend();
    expect(await codeOf(t.run(asAdmin, {}, { userId: ada }))).toBe('NotAllowed');
    expect(await t.run(asAdmin, {}, { userId: bob })).toBe('admin');
  });
});

describe('requireRoleInAction', () => {
  it('checks the caller through a query, as an action has no db', async () => {
    const { t, ada, bob } = backend();
    expect(await codeOf(t.run(asAdminAction, {}))).toBe('NotSignedIn');
    expect(await codeOf(t.run(asAdminAction, {}, { userId: ada }))).toBe('NotAllowed');
    expect(await t.run(asAdminAction, {}, { userId: bob })).toBe('admin');
  });
});

describe('viewer', () => {
  it('tells the caller only about themselves', async () => {
    const { t, ada, bob } = backend();
    expect(await t.run(access.viewer, {})).toEqual({ signedIn: false, role: null });
    expect(await t.run(access.viewer, {}, { userId: ada })).toEqual({ signedIn: true, role: 'user' });
    expect(await t.run(access.viewer, {}, { userId: bob })).toEqual({ signedIn: true, role: 'admin' });
  });
});
