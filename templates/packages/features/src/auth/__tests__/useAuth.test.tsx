/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ConvexError } from 'convex/values';

const convexSignIn = jest.fn();
const convexSignOut = jest.fn();
jest.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signIn: convexSignIn, signOut: convexSignOut }),
}));
const storeLocale = jest.fn();
jest.mock('convex/react', () => ({ useMutation: () => storeLocale }));

import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { useAuth } from '../useAuth';

// What convex/auth.ts sends for an unknown email, a wrong password or a locked
// account: a ConvexError, which reaches the client on any deployment.
const invalidCredentials = () => new ConvexError({ code: 'InvalidCredentials' });
// Any other error a function throws, as a production deployment delivers it.
const productionError = () => new Error('[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\n  Called by client');
// A dev deployment's plain error: the server text and stack ride along.
const devError = (reason: string) =>
  new Error(`[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\nUncaught Error: ${reason}\n    at handler (../convex/auth.ts:8:3)`);

function auth() {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider adapter={createCatalogAdapter({})}>{children}</I18nProvider>
  );
  return renderHook(() => useAuth(), { wrapper }).result.current;
}

beforeEach(() => {
  jest.clearAllMocks();
  storeLocale.mockResolvedValue(null);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.mocked(console.error).mockRestore();
});

describe('resetPassword', () => {
  it('reports success for an email with an account', async () => {
    convexSignIn.mockResolvedValue({ signingIn: false });

    await expect(auth().resetPassword('ada@example.com')).resolves.toEqual({ error: null });
  });

  it('reports the same success for an email without one, so the form reveals no accounts', async () => {
    convexSignIn.mockRejectedValue(invalidCredentials());

    await expect(auth().resetPassword('nobody@example.com')).resolves.toEqual({ error: null });
  });

  it('does the same against a dev deployment without the server translation', async () => {
    convexSignIn.mockRejectedValue(devError('InvalidAccountId'));

    await expect(auth().resetPassword('nobody@example.com')).resolves.toEqual({ error: null });
  });

  it('reports a request that failed with a plain message, and logs the real error', async () => {
    const error = productionError();
    convexSignIn.mockRejectedValue(error);

    await expect(auth().resetPassword('ada@example.com')).resolves.toEqual({
      error: 'resetFailed',
    });
    expect(console.error).toHaveBeenCalledWith('[auth] resetPassword failed:', error);
  });
});

describe('signIn', () => {
  it('says the email or password is wrong, without saying which', async () => {
    convexSignIn.mockRejectedValue(invalidCredentials());

    await expect(auth().signIn('ada@example.com', 'wrong-password')).resolves.toEqual({
      error: 'invalidCredentials',
      signingIn: false,
    });
  });

  it.each([
    ['an unknown email', 'InvalidAccountId'],
    ['a wrong password', 'InvalidSecret'],
    ['a locked account', 'TooManyFailedAttempts'],
  ])('gives %s the same message on a dev deployment without the server translation', async (_case, reason) => {
    convexSignIn.mockRejectedValue(devError(reason));

    await expect(auth().signIn('ada@example.com', 'wrong-password')).resolves.toEqual({
      error: 'invalidCredentials',
      signingIn: false,
    });
  });

  it('never passes the server text to the screen', async () => {
    convexSignIn.mockRejectedValue(devError('TypeError: Cannot read properties of undefined'));

    const result = await auth().signIn('ada@example.com', 'hunter2hunter2');

    expect(result).toEqual({ error: 'signInFailed', signingIn: false });
    expect(console.error).toHaveBeenCalled();
  });

  it('passes the sign-in result through on success', async () => {
    convexSignIn.mockResolvedValue({ signingIn: true });

    await expect(auth().signIn('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: true });
    expect(storeLocale).toHaveBeenCalledWith({ email: 'ada@example.com', locale: 'en' });
  });
});

describe('signUp', () => {
  const signUp = () => auth().signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace');

  it.each([
    ['convex/auth.ts refuses an existing address', new ConvexError({ code: 'AccountExists' })],
    ['a dev deployment reports a racing sign-up', devError('Account ada@example.com already exists')],
  ])('says the account already exists when %s', async (_case, error) => {
    convexSignIn.mockRejectedValue(error);

    await expect(signUp()).resolves.toEqual({ error: 'accountExists' });
  });

  it('signs straight out again if a sign-up signed an existing account in, so the form is never a sign-in', async () => {
    // What the library does for an existing address and its right password,
    // on a backend without convex/auth.ts's refusal.
    convexSignIn.mockResolvedValue({ signingIn: true });

    await expect(signUp()).resolves.toEqual({ error: 'accountExists' });
    expect(convexSignOut).toHaveBeenCalledTimes(1);
  });

  it('succeeds for a new account, which waits for its verification code', async () => {
    convexSignIn.mockResolvedValue({ signingIn: false });

    await expect(signUp()).resolves.toEqual({ error: null });
    expect(convexSignOut).not.toHaveBeenCalled();
  });

  it('says to wait when the address has had too many codes', async () => {
    convexSignIn.mockRejectedValue(new ConvexError({ code: 'RateLimited', message: 'Too many attempts. Please try again later.' }));

    await expect(signUp()).resolves.toEqual({ error: 'rateLimited' });
  });
});

describe('the other flows', () => {
  it('says to wait when sign-in hits the code-email limit', async () => {
    convexSignIn.mockRejectedValue(new ConvexError({ code: 'RateLimited', message: 'Too many attempts. Please try again later.' }));

    await expect(auth().signIn('ada@example.com', 'hunter2hunter2')).resolves.toEqual({
      error: 'rateLimited',
      signingIn: false,
    });
  });

  it.each([
    ['signUp', () => auth().signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace'), { error: 'signUpFailed' }],
    ['verifyEmail', () => auth().verifyEmail('ada@example.com', '123456'), { error: 'verifyFailed' }],
    [
      'confirmPasswordReset',
      () => auth().confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2'),
      { error: 'resetConfirmFailed', signingIn: false },
    ],
  ])('%s shows a plain message instead of the server text', async (_flow, act, expected) => {
    convexSignIn.mockRejectedValue(devError('Something internal at line 12'));

    await expect(act()).resolves.toEqual(expected);
  });

  it.each([
    ['verifyEmail', () => auth().verifyEmail('ada@example.com', '123456'), { error: 'invalidCode' }],
    [
      'confirmPasswordReset',
      () => auth().confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2'),
      { error: 'invalidCode', signingIn: false },
    ],
  ])('%s says the code is wrong or expired, without logging it as a failure', async (_flow, act, expected) => {
    convexSignIn.mockRejectedValue(new ConvexError({ code: 'InvalidCode' }));

    await expect(act()).resolves.toEqual(expected);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([true, false])('confirmPasswordReset says whether setting the password signed the account in (%s)', async (signingIn) => {
    convexSignIn.mockResolvedValue({ signingIn });

    await expect(auth().confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2')).resolves.toEqual({
      error: null,
      signingIn,
    });
    expect(convexSignIn).toHaveBeenCalledWith('password', {
      email: 'ada@example.com',
      code: '123456',
      newPassword: 'hunter2hunter2',
      flow: 'reset-verification',
    });
  });

  it('signOut shows a plain message instead of the client error', async () => {
    convexSignOut.mockRejectedValue(new Error('WebSocket closed with code 1006'));

    await expect(auth().signOut()).resolves.toEqual({ error: 'signOutFailed' });
  });
});
