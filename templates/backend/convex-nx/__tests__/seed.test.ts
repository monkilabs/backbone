import { ConvexError } from 'convex/values';
import { createAccount } from '@convex-dev/auth/server';
import * as roles from '../roles';
import * as seed from '../seed';
import { fakeConvex, type FakeConvex } from './fakeConvex';

const codeOf = async (call: Promise<unknown>): Promise<unknown> => {
  try {
    await call;
  } catch (e) {
    if (e instanceof ConvexError) return (e.data as { code?: unknown }).code;
    throw e;
  }
  throw new Error('expected a refusal, and the call succeeded');
};

const saved = { allowed: process.env.SEED_ALLOWED, url: process.env.CONVEX_CLOUD_URL };
afterEach(() => {
  for (const [name, value] of [['SEED_ALLOWED', saved.allowed], ['CONVEX_CLOUD_URL', saved.url]] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function backend({ allowed = 'true', url = 'http://127.0.0.1:3210' } = {}) {
  process.env.SEED_ALLOWED = allowed;
  process.env.CONVEX_CLOUD_URL = url;
  const t = fakeConvex({ functions: { seed, roles } });
  // The library's createAccount, as far as these functions see it: a user and
  // its password account. The real one hashes the secret with the provider's own code.
  (createAccount as jest.Mock).mockImplementation(async (_ctx: unknown, { account, profile }: { account: { id: string }; profile: { email: string } }) => {
    const userId = t.insert('users', { email: profile.email });
    t.insert('authAccounts', { userId, provider: 'password', providerAccountId: account.id, secret: 'hashed' });
    return { user: { _id: userId } };
  });
  return t;
}

const userRow = (t: FakeConvex, email: string) => t.rows('users').find((row) => row.email === email);

describe('seed:user', () => {
  it('makes a verified account with the role, and returns its new password once', async () => {
    const t = backend();
    const result = (await t.run(seed.user, { email: 'ada@example.com', role: 'admin' })) as { created: boolean; password: string };
    expect(result.created).toBe(true);
    expect(result.password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(createAccount).toHaveBeenCalledWith(expect.anything(), {
      provider: 'password',
      account: { id: 'ada@example.com', secret: result.password },
      profile: { email: 'ada@example.com' },
    });
    expect(userRow(t, 'ada@example.com')).toMatchObject({ role: 'admin', emailVerificationTime: expect.any(Number) });
    expect(t.rows('authAccounts')[0].emailVerified).toBe('ada@example.com');
  });

  it('uses a password it is given', async () => {
    const t = backend();
    const result = await t.run(seed.user, { email: 'bob@example.com', role: 'user', password: 'given-password' });
    expect(result).toEqual({ created: true, password: 'given-password' });
    expect(userRow(t, 'bob@example.com')?.role).toBe('user');
  });

  it('leaves an existing account its password, and makes it an admin when asked', async () => {
    const t = backend();
    t.insert('users', { email: 'ada@example.com' });
    expect(await t.run(seed.user, { email: 'ada@example.com', role: 'admin' })).toEqual({ created: false, password: null });
    expect(createAccount).not.toHaveBeenCalled();
    expect(userRow(t, 'ada@example.com')?.role).toBe('admin');
    // Asked for a plain user, an existing one is left as it is.
    t.insert('users', { email: 'bob@example.com', role: 'admin' });
    expect(await t.run(seed.user, { email: 'bob@example.com', role: 'user' })).toEqual({ created: false, password: null });
    expect(userRow(t, 'bob@example.com')?.role).toBe('admin');
  });

  // A seeded account skips the emailed code that proves an address.
  it('refuses to run unless allowed, on a local deployment', async () => {
    expect(await codeOf(backend({ allowed: 'false' }).run(seed.user, { email: 'ada@example.com', role: 'admin' }))).toBe('SeedingNotAllowed');
    expect(
      await codeOf(backend({ url: 'https://db.example.com' }).run(seed.user, { email: 'ada@example.com', role: 'admin' })),
    ).toBe('SeedingNotAllowed');
    const t = backend({ allowed: 'false' });
    const userId = t.insert('users', { email: 'ada@example.com' });
    expect(await codeOf(t.run(seed.markVerified, { userId, email: 'ada@example.com', role: 'admin' }))).toBe('SeedingNotAllowed');
    expect(createAccount).not.toHaveBeenCalled();
  });

  it('refuses to verify a user with no password account', async () => {
    const t = backend();
    const userId = t.insert('users', { email: 'ada@example.com' });
    expect(await codeOf(t.run(seed.markVerified, { userId, email: 'ada@example.com', role: 'user' }))).toBe('NoPasswordAccount');
  });
});
