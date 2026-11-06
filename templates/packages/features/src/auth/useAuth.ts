import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '{{scope}}/api';
import { useLocale } from '{{scope}}/i18n';
import type { AuthErrorCode } from './authErrors';

// Convex Auth with Password provider + Resend OTP email verification.
// Setup: set NEXT_PUBLIC_CONVEX_URL (web) / VITE_CONVEX_URL (mobile), then
// run npx convex dev. Set AUTH_RESEND_KEY and AUTH_EMAIL_FROM in your Convex
// env vars. See: https://labs.convex.dev/auth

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
function failure(label: string, e: unknown, code: AuthErrorCode): AuthErrorCode {
  console.error(`[auth] ${label} failed:`, e);
  return code;
}

/** What each flow reports: a code for the screen to put into words, or none. */
type AuthResult = { error: AuthErrorCode | null };
/** A flow that either signs the account in or leaves it waiting for an emailed code. */
type SigningInResult = AuthResult & { signingIn: boolean };

export function useAuth() {
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions();
  const storeLocaleForEmail = useMutation(api.emailLocale.storeLocale);
  const locale = useLocale();

  async function signIn(email: string, password: string): Promise<SigningInResult> {
    try {
      await storeLocaleForEmail({ email, locale });
      const result = await convexSignIn('password', { email, password, flow: 'signIn' });
      return { error: null, signingIn: result.signingIn };
    } catch (e) {
      // One message for an unknown email and a wrong password, so sign-in
      // doesn't reveal who has an account.
      if (isInvalidCredentials(e)) return { error: 'invalidCredentials', signingIn: false };
      if (errorCode(e) === 'RateLimited') return { error: 'rateLimited', signingIn: false };
      return { error: failure('signIn', e, 'signInFailed'), signingIn: false };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string): Promise<AuthResult> {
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
        return { error: 'accountExists' };
      }
      return { error: null };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (errorCode(e) === 'AccountExists' || /already exists/i.test(message)) return { error: 'accountExists' };
      if (errorCode(e) === 'RateLimited') return { error: 'rateLimited' };
      return { error: failure('signUp', e, 'signUpFailed') };
    }
  }

  async function verifyEmail(email: string, code: string): Promise<AuthResult> {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', {
        email,
        code,
        flow: 'email-verification',
      });
      return { error: null };
    } catch (e) {
      // A mistyped or expired code is the user's to fix, not a failure to log.
      if (errorCode(e) === 'InvalidCode') return { error: 'invalidCode' };
      return { error: failure('verifyEmail', e, 'verifyFailed') };
    }
  }

  async function resetPassword(email: string): Promise<AuthResult> {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', { email, flow: 'reset' });
      return { error: null };
    } catch (e) {
      // No account for this address answers exactly like a sent code, so the
      // form can't be used to find out who has an account.
      if (isInvalidCredentials(e)) return { error: null };
      return { error: failure('resetPassword', e, 'resetFailed') };
    }
  }

  async function confirmPasswordReset(email: string, code: string, newPassword: string): Promise<SigningInResult> {
    try {
      // The library signs the account in with its new password; the screen
      // goes into the app then, or to sign-in on a backend that doesn't.
      const result = await convexSignIn('password', { email, code, newPassword, flow: 'reset-verification' });
      return { error: null, signingIn: result.signingIn };
    } catch (e) {
      if (errorCode(e) === 'InvalidCode') return { error: 'invalidCode', signingIn: false };
      return { error: failure('confirmPasswordReset', e, 'resetConfirmFailed'), signingIn: false };
    }
  }

  async function signOut(): Promise<AuthResult> {
    try {
      await convexSignOut();
      return { error: null };
    } catch (e) {
      return { error: failure('signOut', e, 'signOutFailed') };
    }
  }

  return { signIn, signUp, verifyEmail, resetPassword, confirmPasswordReset, signOut };
}
