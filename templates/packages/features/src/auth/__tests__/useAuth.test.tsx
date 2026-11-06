/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

const convexSignIn = jest.fn();
const convexSignOut = jest.fn();
jest.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signIn: convexSignIn, signOut: convexSignOut }),
}));
const storeLocale = jest.fn();
jest.mock('convex/react', () => ({ useMutation: () => storeLocale }));

import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { useAuth } from '../useAuth';

// What Convex's client throws for the auth library's rejections: the server
// text, request id and stack all ride along in the message.
const serverError = (reason: string) =>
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
    convexSignIn.mockRejectedValue(serverError('InvalidAccountId'));

    await expect(auth().resetPassword('nobody@example.com')).resolves.toEqual({ error: null });
  });

  it('reports a failed request with a plain message, and logs the real error', async () => {
    const error = serverError('Resend API returned 500');
    convexSignIn.mockRejectedValue(error);

    await expect(auth().resetPassword('ada@example.com')).resolves.toEqual({
      error: 'Password reset failed. Please try again.',
    });
    expect(console.error).toHaveBeenCalledWith('[auth] resetPassword failed:', error);
  });
});

describe('signIn', () => {
  it.each([
    ['an unknown email', 'InvalidAccountId'],
    ['a wrong password', 'InvalidSecret'],
  ])('gives %s the same message', async (_case, reason) => {
    convexSignIn.mockRejectedValue(serverError(reason));

    await expect(auth().signIn('ada@example.com', 'wrong-password')).resolves.toEqual({
      error: 'Invalid email or password',
      signingIn: false,
    });
  });

  it('never passes the server text to the screen', async () => {
    convexSignIn.mockRejectedValue(serverError('TypeError: Cannot read properties of undefined'));

    const result = await auth().signIn('ada@example.com', 'hunter2hunter2');

    expect(result).toEqual({ error: 'Sign in failed. Please try again.', signingIn: false });
    expect(console.error).toHaveBeenCalled();
  });

  it('passes the sign-in result through on success', async () => {
    convexSignIn.mockResolvedValue({ signingIn: true });

    await expect(auth().signIn('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: true });
    expect(storeLocale).toHaveBeenCalledWith({ email: 'ada@example.com', locale: 'en' });
  });
});

describe('the other flows', () => {
  it('tells a sign-up that the account already exists', async () => {
    convexSignIn.mockRejectedValue(serverError('Account ada@example.com already exists'));

    await expect(auth().signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')).resolves.toEqual({
      error: 'An account with this email already exists',
    });
  });

  it.each([
    ['signUp', () => auth().signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace'), 'Sign up failed. Please try again.'],
    ['verifyEmail', () => auth().verifyEmail('ada@example.com', '123456'), 'Verification failed. Check the code and try again.'],
    ['confirmPasswordReset', () => auth().confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2'), 'Password reset failed. Check the code and try again.'],
  ])('%s shows a plain message instead of the server text', async (_flow, act, message) => {
    convexSignIn.mockRejectedValue(serverError('Something internal at line 12'));

    await expect(act()).resolves.toEqual({ error: message });
  });

  it('signOut shows a plain message instead of the client error', async () => {
    convexSignOut.mockRejectedValue(new Error('WebSocket closed with code 1006'));

    await expect(auth().signOut()).resolves.toEqual({ error: 'Sign out failed. Please try again.' });
  });
});
