import { ConvexError } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import { internalMutation } from '../_generated/server';
import * as roles from '../roles';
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

function backend() {
  const t = fakeConvex({ functions: { roles } });
  const ada = t.insert('users', { email: 'ada@example.com', role: 'admin' });
  const bob = t.insert('users', { email: 'bob@example.com' });
  const roleOf = (id: string) => t.doc(id)?.role;
  return { t, ada, bob, roleOf };
}

describe('setRole', () => {
  it('lets an admin make a user an admin, and back', async () => {
    const { t, ada, bob, roleOf } = backend();
    await t.run(roles.setRole, { userId: bob, role: 'admin' }, { userId: ada });
    expect(roleOf(bob)).toBe('admin');
    // Two admins now, so either may step down.
    await t.run(roles.setRole, { userId: ada, role: 'user' }, { userId: bob });
    expect(roleOf(ada)).toBe('user');
  });

  it('never leaves the app without an admin', async () => {
    const { t, ada, roleOf } = backend();
    expect(await codeOf(t.run(roles.setRole, { userId: ada, role: 'user' }, { userId: ada }))).toBe('LastAdmin');
    expect(roleOf(ada)).toBe('admin');
    // Setting the role somebody already has changes nothing, the last admin's included.
    expect(await t.run(roles.setRole, { userId: ada, role: 'admin' }, { userId: ada })).toBeNull();
  });

  it('refuses everybody but an admin', async () => {
    const { t, bob, roleOf } = backend();
    expect(await codeOf(t.run(roles.setRole, { userId: bob, role: 'admin' }))).toBe('NotSignedIn');
    expect(await codeOf(t.run(roles.setRole, { userId: bob, role: 'admin' }, { userId: bob }))).toBe('NotAllowed');
    expect(roleOf(bob)).toBeUndefined();
  });
});

describe('makeAdmin', () => {
  it('makes a signed-up user an admin by their email', async () => {
    const { t, bob, roleOf } = backend();
    await t.run(roles.makeAdmin, { email: ' bob@example.com ' });
    expect(roleOf(bob)).toBe('admin');
  });

  it('refuses an email no user has', async () => {
    const { t } = backend();
    expect(await codeOf(t.run(roles.makeAdmin, { email: 'nobody@example.com' }))).toBe('NoSuchUser');
  });

  it('refuses a user who no longer exists', async () => {
    const { t, ada } = backend();
    const gone = t.insert('users', { email: 'gone@example.com' });
    await t.run(internalMutation({ args: {}, handler: (ctx) => ctx.db.delete(gone as Id<'users'>) }), {});
    expect(await codeOf(t.run(roles.setRole, { userId: gone, role: 'admin' }, { userId: ada }))).toBe('NoSuchUser');
  });
});
