import { ConvexError } from 'convex/values';
import { convexAuth } from '@convex-dev/auth/server';
import { Password } from '@convex-dev/auth/providers/Password';
import { ResendOTP } from './ResendOTP';
import { ResendOTPPasswordReset } from './ResendOTPPasswordReset';

// The auth library throws these as plain Errors: an unknown email, a wrong
// password, an account locked after failed attempts. A production deployment
// turns any plain error into "Server Error", so the client couldn't tell them
// from an outage, and a lockout only ever happens to an account that exists.
// All of them become one ConvexError, which reaches the client intact, so no
// answer tells a caller whether an account exists.
const CREDENTIAL_ERRORS = new Set(['InvalidAccountId', 'InvalidSecret', 'TooManyFailedAttempts', 'Invalid credentials']);

/** The error the client gets for one the Password provider threw. */
export function toClientAuthError(e: unknown): unknown {
  const message = e instanceof Error ? e.message : String(e);
  return CREDENTIAL_ERRORS.has(message) ? new ConvexError({ code: 'InvalidCredentials' }) : e;
}

type Authorize = (...args: unknown[]) => Promise<unknown>;

/**
 * The Password provider, its errors passed through toClientAuthError. The
 * library merges `provider.options` over the provider when it sets providers
 * up, so `options.authorize` is the one every sign-in, sign-up and reset calls.
 */
export function passwordWithSafeErrors(config: Parameters<typeof Password>[0]): ReturnType<typeof Password> {
  const provider = Password(config);
  const options = (provider as unknown as { options?: { authorize?: Authorize } }).options;
  const authorize = options?.authorize;
  if (!options || typeof authorize !== 'function') {
    throw new Error('@convex-dev/auth changed: Password() has no options.authorize to wrap');
  }
  options.authorize = async (...args: unknown[]) => {
    try {
      return await authorize(...args);
    } catch (e) {
      throw toClientAuthError(e);
    }
  };
  return provider;
}

export const { auth, signIn, signOut, store } = convexAuth({
  providers: [passwordWithSafeErrors({ verify: ResendOTP, reset: ResendOTPPasswordReset })],
});
