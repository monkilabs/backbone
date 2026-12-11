import { ConvexError } from 'convex/values';
import { convexAuth, retrieveAccount } from '@convex-dev/auth/server';
import { Password } from '@convex-dev/auth/providers/Password';
import { internal } from './_generated/api';
import { normalizeAuthEmail } from './authEmail';
import { MAX_EMAIL_LENGTH } from './emailLocale';
import { ResendOTP } from './ResendOTP';
import { RESET_SEND_TIMEOUT_MS, ResendOTPPasswordReset } from './ResendOTPPasswordReset';

// The auth library throws these as plain Errors: an unknown email, a wrong
// password, an account locked after failed attempts. A production deployment
// turns any plain error into "Server Error", so the client couldn't tell them
// from an outage, and a lockout only ever happens to an account that exists.
// All of them become one ConvexError, which reaches the client intact, so
// sign-in never tells a caller whether an account exists. (Sign-up does, by
// design: it says when an address is taken.)
const CREDENTIAL_ERRORS = new Set(['InvalidAccountId', 'InvalidSecret', 'TooManyFailedAttempts', 'Invalid credentials']);

// The library's plain errors for an emailed code that doesn't verify: wrong,
// expired or already used. Redacted to "Server Error" too, a typo would read
// as an outage. Since 0.0.100 email-verification refuses an address whose
// account is already verified before it looks at the code. Answered as it
// is, that would tell a caller which addresses have a verified account.
const CODE_ERRORS = new Set(['Invalid code', 'Could not verify code', 'Email is already verified']);

// The library's plain errors when two sign-ups for one address race each
// other and the second finds the first's account: the address is taken, and
// since 0.0.99 a locked-out account gets the second. Both answer as any taken
// address does, so a sign-up tells nothing about the lockout.
const RACING_SIGN_UP_ERRORS = [/^Account .* already exists$/, /^Sign-up refused for existing account .*: too many failed attempts$/];

/** The flows that check an emailed code. */
const CODE_FLOWS = new Set(['email-verification', 'reset-verification']);

/**
 * A password reset answers no sooner than this, whatever happened. A reset for
 * an existing account sends an email first (bounded by RESET_SEND_TIMEOUT_MS),
 * so without it the answer for an unknown email would come back measurably
 * sooner. The cost: every reset holds an action this long, which a flood of
 * resets turns into load on the deployment's concurrent actions.
 */
export const RESET_MIN_DURATION_MS = RESET_SEND_TIMEOUT_MS + 500;

/** Reset emails per address per day, counted before the library runs. */
const RESET_EMAILS_PER_DAY = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const codeOf = (e: unknown) => (e instanceof ConvexError ? (e.data as { code?: unknown } | null)?.code : undefined);
const isRateLimited = (e: unknown) => codeOf(e) === 'RateLimited';

/**
 * The error the client gets for one a code flow threw: a wrong, expired or
 * used code, another account's code and an unknown address all answer
 * InvalidCode, so the code step can't tell anyone who has an account.
 */
function toCodeFlowError(e: unknown): unknown {
  const clientError = toClientAuthError(e);
  if (CODE_ERRORS.has(messageOf(e)) || codeOf(clientError) === 'InvalidCredentials') {
    return new ConvexError({ code: 'InvalidCode' });
  }
  return clientError;
}

/** The error the client gets for one the Password provider threw. */
export function toClientAuthError(e: unknown): unknown {
  const message = messageOf(e);
  if (CREDENTIAL_ERRORS.has(message)) return new ConvexError({ code: 'InvalidCredentials' });
  if (RACING_SIGN_UP_ERRORS.some((pattern) => pattern.test(message))) return new ConvexError({ code: 'AccountExists' });
  return e;
}

type Params = Record<string, unknown>;
type Authorize = (params: Params, ctx: unknown, ...rest: unknown[]) => Promise<unknown>;
type PasswordConfig = NonNullable<Parameters<typeof Password>[0]>;
type ActionCtxLike = { runMutation: (ref: unknown, args: unknown) => Promise<unknown> };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The provider id and account id the library itself uses for these params
 * (Password.js: `config.id ?? 'password'`, `config.profile?.(params, ctx) ??
 * params`), so a project that adds a normalising `profile` keeps the checks
 * below looking up the same account the library would.
 */
async function accountOf(config: PasswordConfig, params: Params, ctx: unknown) {
  const profile = config.profile ? await config.profile(params as never, ctx as never) : undefined;
  const email = profile ? profile.email : params.email;
  return { provider: config.id ?? 'password', id: typeof email === 'string' ? email : undefined };
}

/** Whether a password account exists, read without checking any password. */
async function accountExists(ctx: unknown, provider: string, id: string): Promise<boolean> {
  try {
    const found = await retrieveAccount(ctx as Parameters<typeof retrieveAccount>[0], { provider, account: { id } });
    return found !== null && found !== undefined;
  } catch (e) {
    if (messageOf(e) === 'InvalidAccountId') return false;
    throw e;
  }
}

/**
 * A reset answers the same way whatever happened: no account, the per-address
 * limit, a failed send. A sent code makes the library return null, so every
 * failure does too, after the same minimum time; real failures go to the logs.
 *
 * The limit is counted here, before the library runs, and for unknown
 * addresses too: the library replaces the account's stored code before it
 * sends, so a refusal inside the sender would void the code already emailed.
 */
async function resetWithoutTells(ctx: unknown, email: string | undefined, reset: () => Promise<unknown>): Promise<unknown> {
  const started = Date.now();
  try {
    // No mailbox has a longer address, so no account does: there is nothing
    // to count or send, and counting it would store any text a caller sends.
    if (email !== undefined && email.length > MAX_EMAIL_LENGTH) return null;
    if (email !== undefined) {
      await (ctx as ActionCtxLike).runMutation(internal.rateLimit.guard, {
        identifier: `otp-reset:${normalizeAuthEmail(email)}`,
        maxAttempts: RESET_EMAILS_PER_DAY,
        windowMs: DAY_MS,
      });
    }
    return await reset();
  } catch (e) {
    if (messageOf(e) !== 'InvalidAccountId' && !isRateLimited(e)) console.error('[auth] password reset failed:', e);
    return null;
  } finally {
    const left = RESET_MIN_DURATION_MS - (Date.now() - started);
    if (left > 0) await sleep(left);
  }
}

/**
 * Whether a request names one account by one address. Without an address the
 * library counts no wrong codes, and given `phone` it sends the code to that
 * value instead; a string longer than any mailbox can have no account.
 */
function namesOneAddress(params: Params): params is Params & { email: string } {
  const { email, phone } = params;
  return typeof email === 'string' && email.trim() !== '' && email.length <= MAX_EMAIL_LENGTH && phone === undefined;
}

/**
 * Refuses a code provider without an `authorize`: the library looks a code up
 * by its hash alone, so such a provider would accept a code emailed to any
 * account, and a reset would change the password of whichever address the
 * request names. See codeMustBelongToEmail in ResendOTP.ts.
 */
function requireCodeCheck(name: string, codeProvider: unknown): void {
  if (codeProvider === undefined) return;
  const resolved: unknown = typeof codeProvider === 'function' ? (codeProvider as () => unknown)() : codeProvider;
  // The library calls the provider with its `options` assigned over it
  // (providerDefaults), so `Email({ authorize: undefined })`, which keeps a
  // check at the top and removes it in `options`, has none. Check that shape.
  const options = (resolved as { options?: unknown } | null)?.options;
  const called = { ...(resolved as object | null), ...(typeof options === 'object' && options !== null ? options : {}) };
  if (typeof (called as { authorize?: unknown }).authorize !== 'function') {
    throw new Error(`convex/auth.ts: the ${name} code provider has no authorize, so it would accept a code sent to any account`);
  }
}

/**
 * The Password provider, hardened. The library merges `provider.options` over
 * the provider when it sets providers up, so `options.authorize` is the one
 * every sign-in, sign-up and reset calls.
 */
export function passwordWithSafeErrors(config: PasswordConfig): ReturnType<typeof Password> {
  requireCodeCheck('reset', config.reset);
  requireCodeCheck('verify', config.verify);
  const provider = Password(config);
  const options = (provider as unknown as { options?: { authorize?: Authorize } }).options;
  const authorize = options?.authorize;
  if (!options || typeof authorize !== 'function') {
    throw new Error('@convex-dev/auth changed: Password() has no options.authorize to wrap');
  }
  options.authorize = async (given: Params, ctx: unknown, ...rest: unknown[]) => {
    const request: Params = given !== null && typeof given === 'object' ? given : {};
    const flow = request.flow;
    if (!namesOneAddress(request)) {
      // A reset answers as every reset does; nothing is counted or sent.
      if (flow === 'reset') return resetWithoutTells(ctx, undefined, async () => null);
      throw new ConvexError({ code: typeof flow === 'string' && CODE_FLOWS.has(flow) ? 'InvalidCode' : 'InvalidCredentials' });
    }
    // Every flow goes on with the address in its one spelling. The library
    // counts wrong codes per address exactly as it is given, so another
    // spelling of the same account would start a fresh count.
    const params: Params = { ...request, email: normalizeAuthEmail(request.email) };
    if (flow === 'reset') {
      const { id } = await accountOf(config, params, ctx);
      // A reset only sends a code. Given one, the library would redeem it and
      // sign the account in, with no new password and none of the code
      // flows' checks: it gets every reset's null, and the library never runs.
      const reset = params.code === undefined ? () => authorize(params, ctx, ...rest) : async () => null;
      return resetWithoutTells(ctx, id, reset);
    }
    if (typeof flow === 'string' && CODE_FLOWS.has(flow)) {
      // A code flow takes a code and the address it was sent to. Without a
      // code the library emails a fresh one instead: for reset-verification,
      // to any address, past the reset limit, creating a user for an unknown
      // one; for email-verification, replacing the code already sent. No
      // client of the template asks for that.
      // The library changes the password of the address the profile derives,
      // while the code providers check params.email (codeMustBelongToEmail):
      // a profile that derived another address would let a code change it.
      const { id } = await accountOf(config, params, ctx);
      if (typeof params.code !== 'string' || typeof params.email !== 'string' || id !== params.email) {
        throw new ConvexError({ code: 'InvalidCode' });
      }
      try {
        return await authorize(params, ctx, ...rest);
      } catch (e) {
        throw toCodeFlowError(e);
      }
    }
    // The library's sign-up for an existing address signs that account in when
    // the password matches: a second sign-in, which before 0.0.99 didn't count
    // a wrong password toward the lockout either. Refuse before it compares, so
    // a sign-up for a taken address answers AccountExists whatever the password.
    if (flow === 'signUp') {
      // A sign-up takes no code. Given one, the library creates the account,
      // sends no code and fails to verify the one given, leaving the account
      // waiting for an email that never comes.
      if (params.code !== undefined) throw new ConvexError({ code: 'InvalidCode' });
      const { provider: providerId, id } = await accountOf(config, params, ctx);
      if (id !== undefined && (await accountExists(ctx, providerId, id))) {
        throw new ConvexError({ code: 'AccountExists' });
      }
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
  providers: [
    passwordWithSafeErrors({
      // One account per mailbox, whatever capitals or spaces were typed: the
      // account is stored, and looked up, under the address in one spelling.
      profile: (params) => ({ email: normalizeAuthEmail(String(params.email)) }),
      verify: ResendOTP,
      reset: ResendOTPPasswordReset,
    }),
  ],
});
