import { ConvexError } from 'convex/values';
import { convexAuth, retrieveAccount } from '@convex-dev/auth/server';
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

/**
 * A password reset answers no sooner than this, whatever happened. A reset for
 * an existing account sends an email first, so without it the answer for an
 * unknown email would come back measurably sooner.
 */
export const RESET_MIN_DURATION_MS = 2000;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The error the client gets for one the Password provider threw. */
export function toClientAuthError(e: unknown): unknown {
  const message = messageOf(e);
  if (CREDENTIAL_ERRORS.has(message)) return new ConvexError({ code: 'InvalidCredentials' });
  // The library's refusal when two sign-ups for one address race each other.
  if (/^Account .* already exists$/.test(message)) return new ConvexError({ code: 'AccountExists' });
  return e;
}

type Params = Record<string, unknown>;
type Authorize = (params: Params, ctx: unknown, ...rest: unknown[]) => Promise<unknown>;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Whether a password account exists for the email, read without checking any password. */
async function passwordAccountExists(ctx: unknown, email: string): Promise<boolean> {
  try {
    await retrieveAccount(ctx as Parameters<typeof retrieveAccount>[0], { provider: 'password', account: { id: email } });
    return true;
  } catch (e) {
    if (messageOf(e) === 'InvalidAccountId') return false;
    throw e;
  }
}

/**
 * A reset answers the same way whatever happened: no account, a refused send
 * (the per-address limit in ResendOTPPasswordReset), a failed one. A sent code
 * makes the library return null, so every failure does too, after the same
 * minimum time; the real error goes to the logs.
 */
async function resetWithoutTells(reset: () => Promise<unknown>): Promise<unknown> {
  const started = Date.now();
  try {
    return await reset();
  } catch (e) {
    if (messageOf(e) !== 'InvalidAccountId') console.error('[auth] password reset failed:', e);
    return null;
  } finally {
    const left = RESET_MIN_DURATION_MS - (Date.now() - started);
    if (left > 0) await sleep(left);
  }
}

/**
 * The Password provider, hardened. The library merges `provider.options` over
 * the provider when it sets providers up, so `options.authorize` is the one
 * every sign-in, sign-up and reset calls.
 */
export function passwordWithSafeErrors(config: Parameters<typeof Password>[0]): ReturnType<typeof Password> {
  const provider = Password(config);
  const options = (provider as unknown as { options?: { authorize?: Authorize } }).options;
  const authorize = options?.authorize;
  if (!options || typeof authorize !== 'function') {
    throw new Error('@convex-dev/auth changed: Password() has no options.authorize to wrap');
  }
  options.authorize = async (params: Params, ctx: unknown, ...rest: unknown[]) => {
    if (params?.flow === 'reset') return resetWithoutTells(() => authorize(params, ctx, ...rest));
    // The library's sign-up for an existing address signs that account in when
    // the password matches, and doesn't count a wrong one toward the lockout:
    // a password-guessing endpoint with no limit. Refuse before it compares.
    if (params?.flow === 'signUp' && typeof params.email === 'string' && (await passwordAccountExists(ctx, params.email))) {
      throw new ConvexError({ code: 'AccountExists' });
    }
    try {
      return await authorize(params, ctx, ...rest);
    } catch (e) {
      throw toClientAuthError(e);
    }
  };
  return provider;
}

export const { auth, signIn, signOut, store } = convexAuth({
  providers: [passwordWithSafeErrors({ verify: ResendOTP, reset: ResendOTPPasswordReset })],
});
