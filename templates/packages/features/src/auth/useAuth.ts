import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '{{scope}}/api';
import { useLocale } from '{{scope}}/i18n';

// Convex Auth with Password provider + Resend OTP email verification.
// Setup: set NEXT_PUBLIC_CONVEX_URL (web) / VITE_CONVEX_URL (mobile), then
// run npx convex dev. Set AUTH_RESEND_KEY and AUTH_EMAIL_FROM in your Convex
// env vars. See: https://labs.convex.dev/auth

// What the screens show. The server's own text never reaches them: it can
// carry a stack trace, internals, or whether an account exists.
const AUTH_MESSAGES = {
  invalidCredentials: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
  // Also what a half-finished sign-up hears: signing in sends a new code.
  accountExists: 'An account with this email already exists. Sign in to finish, or reset your password.',
  signInFailed: 'Sign in failed. Please try again.',
  signUpFailed: 'Sign up failed. Please try again.',
  verifyFailed: 'Verification failed. Check the code and try again.',
  resetFailed: 'Password reset failed. Please try again.',
  resetConfirmFailed: 'Password reset failed. Check the code and try again.',
  signOutFailed: 'Sign out failed. Please try again.',
  rateLimited: 'Too many attempts. Please try again later.',
} as const;

/** The code a ConvexError from convex/auth.ts carries, if it is one. */
function errorCode(e: unknown): unknown {
  if (!(e instanceof ConvexError)) return undefined;
  const data: unknown = e.data;
  return typeof data === 'object' && data !== null ? (data as { code?: unknown }).code : undefined;
}

/**
 * An unknown email, a wrong password or a locked account. convex/auth.ts sends
 * them all as one ConvexError, the only kind a production deployment doesn't
 * redact; the message test covers a dev deployment without that translation.
 */
function isInvalidCredentials(e: unknown): boolean {
  if (errorCode(e) === 'InvalidCredentials') return true;
  const message = e instanceof Error ? e.message : String(e);
  return /\b(?:InvalidAccountId|InvalidSecret|TooManyFailedAttempts)\b/.test(message);
}

/** Logs the real error for the developer and returns what the user sees. */
function failure(label: string, e: unknown, message: string): string {
  console.error(`[auth] ${label} failed:`, e);
  return message;
}

export function useAuth() {
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions();
  const storeLocaleForEmail = useMutation(api.emailLocale.storeLocale);
  const locale = useLocale();

  async function signIn(email: string, password: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      const result = await convexSignIn('password', { email, password, flow: 'signIn' });
      return { error: null as string | null, signingIn: result.signingIn };
    } catch (e) {
      // One message for an unknown email and a wrong password, so sign-in
      // doesn't reveal who has an account.
      if (isInvalidCredentials(e)) return { error: AUTH_MESSAGES.invalidCredentials, signingIn: false };
      if (errorCode(e) === 'RateLimited') return { error: AUTH_MESSAGES.rateLimited, signingIn: false };
      return { error: failure('signIn', e, AUTH_MESSAGES.signInFailed), signingIn: false };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      const result = await convexSignIn('password', {
        email,
        password,
        name: `${firstName} ${lastName}`,
        flow: 'signUp',
      });
      if (result.signingIn) {
        // A sign-up that matched an existing account and its password signed
        // that account in: undo it, so the form never works as a sign-in.
        // convex/auth.ts refuses that sign-up first; this covers a backend
        // without it. A new account isn't signed in until its email code is
        // verified; drop `verify` from convex/auth.ts and remove this too, or
        // every new account is signed straight out.
        await convexSignOut();
        return { error: AUTH_MESSAGES.accountExists };
      }
      return { error: null as string | null };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (errorCode(e) === 'AccountExists' || /already exists/i.test(message)) return { error: AUTH_MESSAGES.accountExists };
      if (errorCode(e) === 'RateLimited') return { error: AUTH_MESSAGES.rateLimited };
      return { error: failure('signUp', e, AUTH_MESSAGES.signUpFailed) };
    }
  }

  async function verifyEmail(email: string, code: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', {
        email,
        code,
        flow: 'email-verification',
      });
      return { error: null as string | null };
    } catch (e) {
      return { error: failure('verifyEmail', e, AUTH_MESSAGES.verifyFailed) };
    }
  }

  async function resetPassword(email: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', { email, flow: 'reset' });
      return { error: null as string | null };
    } catch (e) {
      // No account for this address answers exactly like a sent code, so the
      // form can't be used to find out who has an account.
      if (isInvalidCredentials(e)) return { error: null as string | null };
      return { error: failure('resetPassword', e, AUTH_MESSAGES.resetFailed) };
    }
  }

  async function confirmPasswordReset(email: string, code: string, newPassword: string) {
    try {
      await convexSignIn('password', { email, code, newPassword, flow: 'reset-verification' });
      return { error: null as string | null };
    } catch (e) {
      return { error: failure('confirmPasswordReset', e, AUTH_MESSAGES.resetConfirmFailed) };
    }
  }

  async function signOut() {
    try {
      await convexSignOut();
      return { error: null as string | null };
    } catch (e) {
      return { error: failure('signOut', e, AUTH_MESSAGES.signOutFailed) };
    }
  }

  return { signIn, signUp, verifyEmail, resetPassword, confirmPasswordReset, signOut };
}
