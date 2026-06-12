import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { api } from '{{scope}}/api';
import { useLocale } from '{{scope}}/i18n';

// Convex Auth with Password provider + Resend OTP email verification.
// Setup: set NEXT_PUBLIC_CONVEX_URL (web) / VITE_CONVEX_URL (mobile), then
// run npx convex dev. Set AUTH_RESEND_KEY and AUTH_EMAIL_FROM in your Convex
// env vars. See: https://labs.convex.dev/auth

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
      return { error: e instanceof Error ? e.message : 'Sign in failed', signingIn: false };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', {
        email,
        password,
        name: `${firstName} ${lastName}`,
        flow: 'signUp',
      });
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign up failed' };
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
      return { error: e instanceof Error ? e.message : 'Verification failed' };
    }
  }

  async function resetPassword(email: string) {
    try {
      await storeLocaleForEmail({ email, locale });
      await convexSignIn('password', { email, flow: 'reset' });
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Password reset failed' };
    }
  }

  async function confirmPasswordReset(email: string, code: string, newPassword: string) {
    try {
      await convexSignIn('password', { email, code, newPassword, flow: 'reset-verification' });
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Password reset confirmation failed' };
    }
  }

  async function signOut() {
    try {
      await convexSignOut();
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign out failed' };
    }
  }

  return { signIn, signUp, verifyEmail, resetPassword, confirmPasswordReset, signOut };
}
