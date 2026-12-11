import { ConvexError } from 'convex/values';
import { convexAuth, retrieveAccount } from '@convex-dev/auth/server';
import * as rateLimit from '../rateLimit';
import { fakeConvex } from './fakeConvex';

// The real provider is ESM-only. This one has the shape @convex-dev/auth 0.0.96
// gives it (unchanged since 0.0.80): a stub `authorize`, and the real one under `options`, which the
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
// The email senders only ride along in the provider config here
// (ResendOTP.test.ts covers their code check).
jest.mock('../ResendOTP', () => ({ ResendOTP: { id: 'resend-otp', authorize: async () => undefined } }));
jest.mock('../ResendOTPPasswordReset', () => ({
  ResendOTPPasswordReset: { id: 'resend-otp-password-reset', authorize: async () => undefined },
  RESET_SEND_TIMEOUT_MS: 1500,
}));

import { Password } from '@convex-dev/auth/providers/Password';
import { passwordWithSafeErrors, RESET_MIN_DURATION_MS, toClientAuthError } from '../auth';

type Authorize = (params: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
type Wrapped = { options: { authorize: Authorize } };

// Captured at import, before clearMocks empties the calls.
const appConfig = jest.mocked(convexAuth).mock.calls[0]?.[0] as unknown as { providers: Wrapped[] };

/** An action context on the fake backend, which is what the library hands authorize. */
const actionCtx = () => fakeConvex({ functions: { rateLimit } }).actionContext();
const authorizeWith = (impl: (...args: unknown[]) => unknown, config: object = {}): Authorize => {
  providerAuthorize.mockImplementation(impl);
  return (passwordWithSafeErrors(config) as unknown as Wrapped).options.authorize;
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

    const caught = await authorize({ email: 'a@example.com', password: 'x', flow: 'signIn' }, actionCtx()).catch((e: unknown) => e);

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

    await expect(authorize({ email: 'a@example.com', password: 'x', flow: 'signIn' }, actionCtx())).rejects.toBe(outage);
  });

  it('passes the arguments and the result through', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));
    const params = { email: 'a@example.com', password: 'hunter2hunter2', flow: 'signIn' };
    const ctx = actionCtx();

    await expect(authorize(params, ctx)).resolves.toEqual({ userId: 'user-1' });
    expect(providerAuthorize).toHaveBeenCalledWith(params, ctx);
  });
});

describe('one address per account', () => {
  // The library counts wrong codes per address exactly as it is given: another
  // spelling of the same account would start a fresh count.
  it.each([
    ['signIn', { password: 'hunter2hunter2' }],
    ['signUp', { password: 'hunter2hunter2' }],
    ['email-verification', { code: '24681357' }],
    ['reset-verification', { code: '24681357', newPassword: 'hunter2hunter2' }],
  ])('%s hands the library the address trimmed and lower-cased', async (flow, rest) => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));
    const ctx = actionCtx();

    await authorize({ ...rest, email: ' Ada@Example.COM ', flow }, ctx);

    expect(providerAuthorize).toHaveBeenCalledWith({ ...rest, email: 'ada@example.com', flow }, ctx);
  });

  it('asks the library to send a reset code to the address in that spelling', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const ctx = actionCtx();

    const answer = authorize({ email: 'Ada@Example.com', flow: 'reset' }, ctx);
    await jest.advanceTimersByTimeAsync(RESET_MIN_DURATION_MS);

    await expect(answer).resolves.toBeNull();
    expect(providerAuthorize).toHaveBeenCalledWith({ email: 'ada@example.com', flow: 'reset' }, ctx);
  });

  const malformed: [string, Record<string, unknown>][] = [
    ['no address', {}],
    ['an address that is not a string', { email: ['a@example.com'] }],
    ['a blank address', { email: '   ' }],
    ['an address over 254 characters', { email: `${'a'.repeat(255 - '@example.com'.length)}@example.com` }],
    // Given a phone, the library would send the code there.
    ['a phone beside the address', { email: 'a@example.com', phone: '+15550100' }],
  ];

  it.each(malformed)('refuses a sign-in or sign-up with %s, without asking the library', async (_case, address) => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));

    for (const flow of ['signIn', 'signUp']) {
      const caught = await authorize({ ...address, password: 'hunter2hunter2', flow }, actionCtx()).catch((e: unknown) => e);

      expect(codeOf(caught)).toEqual({ code: 'InvalidCredentials' });
    }
    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  it.each(malformed)('answers a code flow with %s as a wrong code, without asking the library', async (_case, address) => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));

    for (const flow of ['email-verification', 'reset-verification']) {
      const caught = await authorize({ ...address, code: '24681357', newPassword: 'hunter2hunter2', flow }, actionCtx()).catch((e: unknown) => e);

      expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
    }
    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  it.each(malformed)('answers a reset with %s as every reset, counting and sending nothing', async (_case, address) => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const t = fakeConvex({ functions: { rateLimit } });

    const answer = authorize({ ...address, flow: 'reset' }, t.actionContext());
    await jest.advanceTimersByTimeAsync(RESET_MIN_DURATION_MS);

    await expect(answer).resolves.toBeNull();
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(t.rows('rateLimitAttempts')).toEqual([]);
  });

  it("stores and finds the app's accounts under that spelling", () => {
    const { profile } = appConfig.providers[0]!.options as unknown as { profile: (params: Record<string, unknown>) => unknown };

    expect(profile({ email: ' Ada@Example.COM ', password: 'hunter2hunter2' })).toEqual({ email: 'ada@example.com' });
  });
});

describe('sign-up', () => {
  const signUp = { email: 'ada@example.com', password: 'hunter2hunter2', flow: 'signUp' };

  it('refuses a sign-up that carries a code, before it creates anything', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));

    const caught = await authorize({ email: 'new@example.com', password: 'hunter2hunter2', code: '24681357', flow: 'signUp' }, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(retrieveAccount).not.toHaveBeenCalled();
  });

  it('refuses an address that has an account before the library compares any password', async () => {
    jest.mocked(retrieveAccount).mockResolvedValue({ account: {}, user: {} } as never);
    const authorize = authorizeWith(async () => ({ userId: 'existing-user' }));
    const ctx = actionCtx();

    const caught = await authorize(signUp, ctx).catch((e: unknown) => e);

    // The library would sign the account in with a matching password.
    expect(codeOf(caught)).toEqual({ code: 'AccountExists' });
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(retrieveAccount).toHaveBeenCalledWith(ctx, { provider: 'password', account: { id: 'ada@example.com' } });
  });

  it('looks the account up the way a configured profile and provider id name it', async () => {
    jest.mocked(retrieveAccount).mockResolvedValue({ account: {}, user: {} } as never);
    // A project that normalises addresses, as many do.
    const authorize = authorizeWith(async () => ({ userId: 'existing-user' }), {
      id: 'email-password',
      profile: (params: Record<string, unknown>) => ({ email: String(params.email).trim().toLowerCase() }),
    });
    const ctx = actionCtx();

    const caught = await authorize({ ...signUp, email: ' Ada@Example.com ' }, ctx).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'AccountExists' });
    expect(retrieveAccount).toHaveBeenCalledWith(ctx, { provider: 'email-password', account: { id: 'ada@example.com' } });
  });

  it.each([
    ['throws InvalidAccountId', () => jest.mocked(retrieveAccount).mockRejectedValue(new Error('InvalidAccountId'))],
    ['answers null', () => jest.mocked(retrieveAccount).mockResolvedValue(null as never)],
  ])('creates an account when the lookup %s', async (_case, lookup) => {
    lookup();
    const authorize = authorizeWith(async () => ({ userId: 'new-user' }));
    const ctx = actionCtx();

    await expect(authorize(signUp, ctx)).resolves.toEqual({ userId: 'new-user' });
    expect(providerAuthorize).toHaveBeenCalledWith(signUp, ctx);
  });

  it.each([
    ['"already exists"', 'Account ada@example.com already exists'],
    // 0.0.99 refuses a locked-out account this way.
    ['lockout refusal', 'Sign-up refused for existing account ada@example.com: too many failed attempts'],
  ])('turns the library\'s %s from a racing sign-up into AccountExists', async (_case, message) => {
    const authorize = authorizeWith(throwing(message));

    const caught = await authorize(signUp, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'AccountExists' });
    expect((caught as Error).message).not.toContain('ada@example.com');
  });

  it('fails visibly when the account lookup itself fails', async () => {
    const outage = new Error('Database unavailable');
    jest.mocked(retrieveAccount).mockRejectedValue(outage);
    const authorize = authorizeWith(async () => ({ userId: 'new-user' }));

    await expect(authorize(signUp, actionCtx())).rejects.toBe(outage);
    expect(providerAuthorize).not.toHaveBeenCalled();
  });
});

describe('email verification', () => {
  // Without a code the library emails a fresh one: for reset-verification to
  // any address, past the reset limit, creating a user for an unknown one;
  // for email-verification replacing the code already sent.
  it.each([
    ['email-verification', 'an existing account', async () => null],
    ['email-verification', 'an unknown address', throwing('InvalidAccountId')],
    ['reset-verification', 'an existing account', async () => null],
    ['reset-verification', 'an unknown address', throwing('InvalidAccountId')],
  ])('%s refuses a request without a code the same way for %s, without asking the library', async (flow, _case, impl) => {
    const authorize = authorizeWith(impl);

    const caught = await authorize({ email: 'ada@example.com', newPassword: 'hunter2hunter2', flow }, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  it.each(['email-verification', 'reset-verification'])('%s refuses a code that is not a string, without asking the library', async (flow) => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));

    const caught = await authorize({ email: 'ada@example.com', code: 24681357, newPassword: 'hunter2hunter2', flow }, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  // The library changes the password of the address the profile derives; the
  // code providers check params.email. A profile deriving another address
  // would let one account's code change another's password.
  it.each(['email-verification', 'reset-verification'])('%s refuses a request whose profile derives another address', async (flow) => {
    const profile = (params: Record<string, unknown>) => ({ email: String(params.account) });
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }), { profile });
    const params = { email: 'attacker@example.com', account: 'victim@example.com', code: '24681357', newPassword: 'hunter2hunter2', flow };

    const caught = await authorize(params, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  it('passes a request with a code to the library', async () => {
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));
    const params = { email: 'ada@example.com', code: '24681357', flow: 'email-verification' };

    await expect(authorize(params, actionCtx())).resolves.toEqual({ userId: 'user-1' });
  });
});

describe('a code that does not verify', () => {
  // What @convex-dev/auth 0.0.96 throws. Another account's code fails the code
  // provider's own check (codeMustBelongToEmail), which the library catches
  // and treats as a wrong code: 'Could not verify code', the attempt counted.
  it.each([
    ['email-verification', "a wrong, expired or another account's code", throwing('Could not verify code')],
    ['email-verification', 'an unknown address', throwing('InvalidAccountId')],
    // 0.0.100 refuses an already verified account before it checks the code.
    ['email-verification', 'an address whose account is already verified', throwing('Email is already verified')],
    ['reset-verification', "a wrong, expired or another account's code", throwing('Could not verify code')],
    // The library's own check: the code verified for another user than the address's.
    ['reset-verification', "a code for another address's user", throwing('Invalid code')],
    // The library looks the address's account up before it checks the code.
    ['reset-verification', 'an unknown address', throwing('InvalidAccountId')],
  ])('%s answers %s with the one InvalidCode error', async (flow, _case, impl) => {
    const authorize = authorizeWith(impl);

    const caught = await authorize({ email: 'ada@example.com', code: '24681357', newPassword: 'hunter2hunter2', flow }, actionCtx()).catch((e: unknown) => e);

    // A ConvexError: a production deployment would show a plain one as "Server Error".
    expect(caught).toBeInstanceOf(ConvexError);
    expect(codeOf(caught)).toEqual({ code: 'InvalidCode' });
  });

  it('still says InvalidCredentials outside the code flows', async () => {
    const authorize = authorizeWith(throwing('InvalidAccountId'));

    const caught = await authorize({ email: 'ada@example.com', password: 'x', flow: 'signIn' }, actionCtx()).catch((e: unknown) => e);

    expect(codeOf(caught)).toEqual({ code: 'InvalidCredentials' });
  });

  it("leaves a sign-in's answer as it was when it carries a code", async () => {
    const refused = new Error('Could not verify code');
    const authorize = authorizeWith(async () => {
      throw refused;
    });

    const caught = await authorize({ email: 'ada@example.com', password: 'x', code: '24681357', flow: 'signIn' }, actionCtx()).catch((e: unknown) => e);

    expect(caught).toBe(refused);
  });
});

describe('password reset', () => {
  const reset = { email: 'a@example.com', flow: 'reset' };

  /** Runs a reset under fake timers; resolves to its answer and how long it took. */
  async function timedReset(authorize: Authorize, ctx: unknown, params: Record<string, unknown> = reset) {
    const started = Date.now();
    let settled = false;
    const done = authorize(params, ctx).then((answer) => {
      settled = true;
      return { answer, elapsed: Date.now() - started };
    });
    await jest.advanceTimersByTimeAsync(RESET_MIN_DURATION_MS - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    return done;
  }

  it('waits longer than the send may take', () => {
    expect(RESET_MIN_DURATION_MS).toBeGreaterThan(1500);
  });

  it('asks the library to send the code, and answers what it returns, no sooner than the minimum', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const ctx = actionCtx();

    const { answer, elapsed } = await timedReset(authorize, ctx);

    expect(providerAuthorize).toHaveBeenCalledWith(reset, ctx);
    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
  });

  it.each([
    ['an unknown email', new Error('InvalidAccountId'), false],
    ['a failed send', new Error('Resend API returned 500'), true],
  ])('answers %s exactly the same way, at the same time', async (_case, error, logged) => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => {
      throw error;
    });

    const { answer, elapsed } = await timedReset(authorize, actionCtx());

    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
    expect(jest.mocked(console.error).mock.calls.length > 0).toBe(logged);
  });

  // A reset only sends a code. Given one, the library would redeem it and
  // sign the account in, with no new password.
  it('answers a reset that carries a code like any reset, without asking the library', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => ({ userId: 'user-1' }));

    const { answer, elapsed } = await timedReset(authorize, actionCtx(), { ...reset, code: '24681357' });

    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
  });

  it("refuses a 4th reset a day for an address before the library can replace the user's emailed code", async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const ctx = actionCtx();
    for (let i = 0; i < 3; i++) await timedReset(authorize, ctx, { ...reset, email: i % 2 ? 'A@Example.com ' : 'a@example.com' });
    providerAuthorize.mockClear();

    const { answer, elapsed } = await timedReset(authorize, ctx);

    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('counts unknown addresses too, so the limit behaves the same for every address', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(throwing('InvalidAccountId'));
    const ctx = actionCtx();
    for (let i = 0; i < 3; i++) await timedReset(authorize, ctx);
    providerAuthorize.mockClear();

    await timedReset(authorize, ctx);

    expect(providerAuthorize).not.toHaveBeenCalled();
  });

  it('counts the address a configured profile derives, as the library looks it up', async () => {
    jest.useFakeTimers();
    // A project that drops +tags, so every tagged form is one account.
    const profile = (params: Record<string, unknown>) => ({ email: String(params.email).replace(/\+[^@]*/, '') });
    const authorize = authorizeWith(async () => null, { profile });
    const t = fakeConvex({ functions: { rateLimit } });
    const ctx = t.actionContext();
    for (const tag of ['a', 'b', 'c']) await timedReset(authorize, ctx, { ...reset, email: `a+${tag}@example.com` });
    providerAuthorize.mockClear();

    const { answer } = await timedReset(authorize, ctx, { ...reset, email: 'a+d@example.com' });

    expect(t.rows('rateLimitAttempts')).toEqual([expect.objectContaining({ identifier: 'otp-reset:a@example.com', count: 3 })]);
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(answer).toBeNull();
  });

  // An address longer than any that can receive mail (RFC 5321) has no
  // account; counting it would let a caller store any text in rateLimitAttempts.
  it('neither counts nor asks the library about an address over 254 characters, and answers at the same time', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const t = fakeConvex({ functions: { rateLimit } });
    const email = `${'a'.repeat(255 - '@example.com'.length)}@example.com`;

    const { answer, elapsed } = await timedReset(authorize, t.actionContext(), { ...reset, email });

    expect(t.rows('rateLimitAttempts')).toEqual([]);
    expect(providerAuthorize).not.toHaveBeenCalled();
    expect(answer).toBeNull();
    expect(elapsed).toBe(RESET_MIN_DURATION_MS);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('still counts an address of 254 characters, the longest that can receive mail', async () => {
    jest.useFakeTimers();
    const authorize = authorizeWith(async () => null);
    const t = fakeConvex({ functions: { rateLimit } });
    const email = `${'a'.repeat(254 - '@example.com'.length)}@example.com`;

    await timedReset(authorize, t.actionContext(), { ...reset, email });

    expect(t.rows('rateLimitAttempts')).toHaveLength(1);
    expect(providerAuthorize).toHaveBeenCalledTimes(1);
  });
});

describe('the wrapper', () => {
  it('refuses to build when the provider no longer has options.authorize to wrap', () => {
    jest.mocked(Password).mockImplementationOnce(() => ({ id: 'password' }) as never);

    expect(() => passwordWithSafeErrors({})).toThrow('Password() has no options.authorize');
  });

  // A code provider without one would accept a code emailed to any account:
  // a reset would change the password of whichever address the request names.
  it.each(['reset', 'verify'])('refuses to build when the %s code provider has no authorize', (name) => {
    const codeProvider = { id: 'resend-otp', type: 'email' } as never;
    // What the library's Email({ authorize: undefined }) returns: a check at
    // the top, removed in `options`, which the library assigns over the top.
    const checkRemovedInOptions = { id: 'email', type: 'email', authorize: async () => undefined, options: { authorize: undefined } } as never;

    expect(() => passwordWithSafeErrors({ [name]: codeProvider } as never)).toThrow(`the ${name} code provider has no authorize`);
    expect(() => passwordWithSafeErrors({ [name]: () => codeProvider } as never)).toThrow(`the ${name} code provider has no authorize`);
    expect(() => passwordWithSafeErrors({ [name]: checkRemovedInOptions } as never)).toThrow(`the ${name} code provider has no authorize`);
  });

  it('builds with a code check given in options, which the library assigns over the provider', () => {
    const inOptions = { id: 'email', type: 'email', options: { authorize: async () => undefined } } as never;

    expect(() => passwordWithSafeErrors({ reset: inOptions, verify: inOptions })).not.toThrow();
  });

  it('is the provider the app signs in with', async () => {
    expect(appConfig.providers).toHaveLength(1);
    providerAuthorize.mockRejectedValue(new Error('InvalidAccountId'));

    await expect(appConfig.providers[0]!.options.authorize({ email: 'a@example.com', password: 'x', flow: 'signIn' }, actionCtx())).rejects.toBeInstanceOf(ConvexError);
    expect(providerAuthorize).toHaveBeenCalledTimes(1);
  });

  it('leaves an error that names no credential problem alone', () => {
    const error = new Error('InvalidAccountIdentifierFormat');

    expect(toClientAuthError(error)).toBe(error);
  });
});
