import { ConvexError } from 'convex/values';
import { convexAuth } from '@convex-dev/auth/server';

// The real provider is ESM-only. This one has the shape @convex-dev/auth 0.0.80
// gives it: a stub `authorize`, and the real one under `options`, which the
// library merges over the stub. When you upgrade @convex-dev/auth, check that
// Password() still carries options.authorize; passwordWithSafeErrors throws at
// startup if it doesn't, so a deploy fails before sign-in silently loses the
// translation.
const providerAuthorize = jest.fn();
jest.mock('@convex-dev/auth/providers/Password', () => ({
  Password: jest.fn((config: object) => ({
    id: 'password',
    type: 'credentials',
    authorize: async () => null,
    options: { ...config, authorize: (...args: unknown[]) => providerAuthorize(...args) },
  })),
}));
// The email senders only ride along in the provider config here.
jest.mock('../ResendOTP', () => ({ ResendOTP: { id: 'resend-otp' } }));
jest.mock('../ResendOTPPasswordReset', () => ({ ResendOTPPasswordReset: { id: 'resend-otp-password-reset' } }));

import { Password } from '@convex-dev/auth/providers/Password';
import { passwordWithSafeErrors, toClientAuthError } from '../auth';

type Wrapped = { options: { authorize: (...args: unknown[]) => Promise<unknown> } };

// Captured at import, before clearMocks empties the calls.
const appConfig = jest.mocked(convexAuth).mock.calls[0]?.[0] as unknown as { providers: Wrapped[] };

const authorizeWith = (impl: (...args: unknown[]) => unknown) => {
  providerAuthorize.mockImplementation(impl);
  return (passwordWithSafeErrors({}) as unknown as Wrapped).options.authorize;
};

describe('passwordWithSafeErrors', () => {
  it.each([
    ['an unknown email', 'InvalidAccountId'],
    ['a wrong password', 'InvalidSecret'],
    ['an account locked after failed attempts', 'TooManyFailedAttempts'],
    ['missing credentials', 'Invalid credentials'],
  ])('sends %s to the client as the one InvalidCredentials error', async (_case, thrown) => {
    const authorize = authorizeWith(async () => {
      throw new Error(thrown);
    });

    const caught = await authorize({ email: 'a@example.com', flow: 'reset' }, {}).catch((e: unknown) => e);

    // A ConvexError survives a production deployment's redaction; a plain one doesn't.
    expect(caught).toBeInstanceOf(ConvexError);
    expect((caught as ConvexError<{ code: string }>).data).toEqual({ code: 'InvalidCredentials' });
    expect((caught as Error).message).not.toContain(thrown);
  });

  it('passes any other error on unchanged', async () => {
    const outage = new Error('Resend API returned 500');
    const authorize = authorizeWith(async () => {
      throw outage;
    });

    await expect(authorize({}, {})).rejects.toBe(outage);
  });

  it('passes the arguments and the result through', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));
    const params = { email: 'a@example.com', password: 'hunter2hunter2', flow: 'signIn' };
    const ctx = { db: 'ctx' };

    await expect(authorize(params, ctx)).resolves.toEqual({ userId: 'user-1' });
    expect(providerAuthorize).toHaveBeenCalledWith(params, ctx);
  });

  it('refuses to build when the provider no longer has options.authorize to wrap', () => {
    jest.mocked(Password).mockImplementationOnce(() => ({ id: 'password' }) as never);

    expect(() => passwordWithSafeErrors({})).toThrow('Password() has no options.authorize');
  });

  it('is the provider the app signs in with', async () => {
    expect(appConfig.providers).toHaveLength(1);
    providerAuthorize.mockRejectedValue(new Error('InvalidAccountId'));

    await expect(appConfig.providers[0]!.options.authorize({}, {})).rejects.toBeInstanceOf(ConvexError);
  });
});

describe('toClientAuthError', () => {
  it('leaves an error that names no credential problem alone', () => {
    const error = new Error('InvalidAccountIdentifierFormat');

    expect(toClientAuthError(error)).toBe(error);
  });
});
