import { ConvexError } from 'convex/values';
import { convexAuth, retrieveAccount } from '@convex-dev/auth/server';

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
import { passwordWithSafeErrors, RESET_MIN_DURATION_MS, toClientAuthError } from '../auth';

type Authorize = (params: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
type Wrapped = { options: { authorize: Authorize } };

// Captured at import, before clearMocks empties the calls.
const appConfig = jest.mocked(convexAuth).mock.calls[0]?.[0] as unknown as { providers: Wrapped[] };

const CTX = { auth: 'action ctx' };
const authorizeWith = (impl: (...args: unknown[]) => unknown): Authorize => {
  providerAuthorize.mockImplementation(impl);
  return (passwordWithSafeErrors({}) as unknown as Wrapped).options.authorize;
};
const throwing = (message: string) => async () => {
  throw new Error(message);
};
const codeOf = (e: unknown) => (e as ConvexError<{ code: string }>).data;

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  // No account unless a test says otherwise.
  jest.mocked(retrieveAccount).mockRejectedValue(new Error('InvalidAccountId'));
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('sign-in', () => {
  it.each([
    ['an unknown email', 'InvalidAccountId'],
    ['a wrong password', 'InvalidSecret'],
    ['an account locked after failed attempts', 'TooManyFailedAttempts'],
    ['missing credentials', 'Invalid credentials'],
  ])('sends %s to the client as the one InvalidCredentials error', async (_case, thrown) => {
    const authorize = authorizeWith(throwing(thrown));

    const caught = await authorize({ email: 'a@example.com', password: 'x', flow: 'signIn' }, CTX).catch((e: unknown) => e);

    // A ConvexError survives a production deployment's redaction; a plain one doesn't.
    expect(caught).toBeInstanceOf(ConvexError);
    expect(codeOf(caught)).toEqual({ code: 'InvalidCredentials' });
    expect((caught as Error).message).not.toContain(thrown);
  });

  it('passes any other error on unchanged', async () => {
    const outage = new Error('Resend API returned 500');
    const authorize = authorizeWith(async () => {
      throw outage;
    });

    await expect(authorize({ flow: 'signIn' }, CTX)).rejects.toBe(outage);
  });

  it('passes the arguments and the result through', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));
    const params = { email: 'a@example.com', password: 'hunter2hunter2', flow: 'signIn' };

    await expect(authorize(params, CTX)).resolves.toEqual({ userId: 'user-1' });
    expect(providerAuthorize).toHaveBeenCalledWith(params, CTX);
  });
});

describe('sign-up', () => {
  const signUp = { email: 'ada@example.com', password: 'hunter2hunter2', flow: 'signUp' };

  it('refuses an address that has an account before the library compares any password', async () => {
    jest.mocked(retrieveAccount).mockResolvedValue({ account: {}, user: {} } as never);
    const authorize = authorizeWith(async () => ({ userId: 'existing-user' }));

    const caught = await authorize(signUp, CTX).catch((e: unknown) => e);

    // The library would sign the account in with a matching password, and not
    // count a wrong one toward the lockout.
    expect(codeOf(caught)).toEqual({ code: 'AccountExists' });
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(retrieveAccount).toHaveBeenCalledWith(CTX, { provider: 'password', account: { id: 'ada@example.com' } });
  });

  it('creates an account for an address without one', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'new-user' }));

    await expect(authorize(signUp, CTX)).resolves.toEqual({ userId: 'new-user' });
    expect(providerAuthorize).toHaveBeenCalledWith(signUp, CTX);
  });

  it('turns the library\'s "already exists" from a racing sign-up into AccountExists', async () => {
    const authorize = authorizeWith(throwing('Account ada@example.com already exists'));

    const caught = await authorize(signUp, CTX).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'AccountExists' });
    expect((caught as Error).message).not.toContain('ada@example.com');
  });

  it('fails visibly when the account lookup itself fails', async () => {
    const outage = new Error('Database unavailable');
    jest.mocked(retrieveAccount).mockRejectedValue(outage);
    const authorize = authorizeWith(async () => ({ userId: 'new-user' }));

    await expect(authorize(signUp, CTX)).rejects.toBe(outage);
    expect(providerAuthorize).not.toHaveBeenCalled();
  });
});

describe('password reset', () => {
  const reset = { email: 'a@example.com', flow: 'reset' };

  /** Runs a reset under fake timers; resolves to its answer and how long it took. */
  async function timedReset(impl: (...args: unknown[]) => unknown) {
    jest.useFakeTimers();
    const authorize = authorizeWith(impl);
    const started = Date.now();
    let settled = false;
    const done = authorize(reset, CTX).then((answer) => {
      settled = true;
      return { answer, elapsed: Date.now() - started };
    });
    await jest.advanceTimersByTimeAsync(RESET_MIN_DURATION_MS - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    return done;
  }

  it('answers a sent code with what the library returns, no sooner than the minimum', async () => {
    const { answer, elapsed } = await timedReset(async () => null);

    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
  });

  it.each([
    ['an unknown email', new Error('InvalidAccountId'), false],
    ['a refused send (the per-address limit)', new ConvexError({ code: 'RateLimited' }), true],
    ['a failed send', new Error('Resend API returned 500'), true],
  ])('answers %s exactly the same way, at the same time', async (_case, error, logged) => {
    const { answer, elapsed } = await timedReset(async () => {
      throw error;
    });

    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
    expect(jest.mocked(console.error).mock.calls.length > 0).toBe(logged);
  });
});

describe('the wrapper', () => {
  it('refuses to build when the provider no longer has options.authorize to wrap', () => {
    jest.mocked(Password).mockImplementationOnce(() => ({ id: 'password' }) as never);

    expect(() => passwordWithSafeErrors({})).toThrow('Password() has no options.authorize');
  });

  it('is the provider the app signs in with', async () => {
    expect(appConfig.providers).toHaveLength(1);
    providerAuthorize.mockRejectedValue(new Error('InvalidAccountId'));

    await expect(appConfig.providers[0]!.options.authorize({ flow: 'signIn' }, CTX)).rejects.toBeInstanceOf(ConvexError);
  });

  it('leaves an error that names no credential problem alone', () => {
    const error = new Error('InvalidAccountIdentifierFormat');

    expect(toClientAuthError(error)).toBe(error);
  });
});
