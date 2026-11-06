import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions, FrameworkChoice } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'backend',
  'supabase',
);

const SUPABASE_SHIM = `// Auto-generated — do not edit
export { createClient } from '@supabase/supabase-js';
`;

/** Error handling both Supabase useAuth copies share: fixed messages, and answers that tell no accounts apart. */
const SUPABASE_ERROR_HELPERS = `// What the pages show. Supabase's own text never reaches them: it can say
// whether an account exists, and it is in English whatever the page's language.
const AUTH_MESSAGES = {
  invalidCredentials: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
  invalidCode: 'That code is wrong or has expired. Check it, or start again to get a new one.',
  accountExists: 'An account with this email already exists. Sign in to finish, or reset your password.',
  weakPassword: 'Choose a stronger password.',
  samePassword: 'Choose a password different from your current one.',
  codeUsed: 'Your code has been used: wait a minute, then start again to get a new one.',
  signInFailed: 'Sign in failed. Please try again.',
  signUpFailed: 'Sign up failed. Please try again.',
  verifyFailed: 'Verification failed. Check the code and try again.',
  resetFailed: 'Password reset failed. Please try again.',
  resetConfirmFailed: 'Password reset failed. Check the code and try again.',
  signOutFailed: 'Sign out failed. Please try again.',
  rateLimited: 'Too many attempts. Please try again later.',
} as const;

type AuthError = { message: string; code?: string; name?: string; status?: number };

/** Logs the real error for the developer and returns what the page shows. */
function failure(label: string, e: unknown, message: string): string {
  console.error(\`[auth] \${label} failed:\`, e);
  return message;
}

/**
 * The page's words for a refusal Supabase gave, by its error code (or, from a
 * server that sends none, its message). Anything unexpected is logged and
 * gets the flow's own message. Supabase refuses a banned account before it
 * checks the password or the code, so that answers as a wrong one does:
 * \`wrong\`, the invalid-credentials message unless the flow checks a code.
 */
function messageFor(label: string, error: AuthError, fallback: string, wrong: string = AUTH_MESSAGES.invalidCredentials): string {
  switch (error.code) {
    case 'invalid_credentials':
      return AUTH_MESSAGES.invalidCredentials;
    case 'otp_expired':
      return AUTH_MESSAGES.invalidCode;
    case 'user_banned':
      return wrong;
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return AUTH_MESSAGES.rateLimited;
    case 'weak_password':
      return AUTH_MESSAGES.weakPassword;
    case 'same_password':
      return AUTH_MESSAGES.samePassword;
    case 'user_already_exists':
      return AUTH_MESSAGES.accountExists;
  }
  if (/invalid login credentials/i.test(error.message)) return AUTH_MESSAGES.invalidCredentials;
  if (/token has expired or is invalid/i.test(error.message)) return AUTH_MESSAGES.invalidCode;
  return failure(label, error, fallback);
}

/**
 * Whether Supabase answered at all. supabase-js reports a request that got no
 * response with status 0; any HTTP status is Supabase's answer, a 5xx too
 * (auth-js 2.110 and later report a 5xx as AuthRetryableFetchError, with its
 * status). A request that sends email answers an unknown address with
 * success, and refuses (a rate limit, a failed send, a gateway timeout while
 * the email goes out) only for an address with an account: passed on, the
 * refusal would tell the two apart.
 */
function reachedSupabase(error: AuthError): boolean {
  return error.status !== 0;
}
`;

function buildAuthActions(framework: FrameworkChoice): string {
  if (framework === 'astro') {
    return `import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// NOTE: Module-level singleton — acceptable for Astro SSR as the Supabase
// client is stateless (no session data). For per-request auth state, use
// Astro middleware or pass the client via Astro.locals.
let _client: SupabaseClient | null = null;

function getClient() {
  if (_client) return _client;
  // Astro convention: PUBLIC_ prefix exposes vars to the client bundle.
  // The Supabase URL and anon key are safe for client exposure (RLS protects data).
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      'Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY in .env'
    );
  }
  _client = createClient(url, key);
  return _client;
}

${SUPABASE_ERROR_HELPERS}
export async function signIn(email: string, password: string) {
  try {
    const { error } = await getClient().auth.signInWithPassword({ email, password });
    return { error: error ? messageFor('signIn', error, AUTH_MESSAGES.signInFailed) : null };
  } catch (e) {
    return { error: failure('signIn', e, AUTH_MESSAGES.signInFailed) };
  }
}

export async function signUp(
  email: string,
  password: string,
  firstName: string,
  lastName: string,
) {
  try {
    const { error } = await getClient().auth.signUp({
      email,
      password,
      options: { data: { first_name: firstName, last_name: lastName } },
    });
    return { error: error ? messageFor('signUp', error, AUTH_MESSAGES.signUpFailed) : null };
  } catch (e) {
    return { error: failure('signUp', e, AUTH_MESSAGES.signUpFailed) };
  }
}

export async function resetPassword(email: string) {
  try {
    const { error } = await getClient().auth.resetPasswordForEmail(email);
    // As the Next.js copy: every answer from Supabase reads as a sent email.
    if (error && reachedSupabase(error)) {
      console.error('[auth] resetPassword refused:', error);
      return { error: null as string | null };
    }
    return { error: error ? failure('resetPassword', error, AUTH_MESSAGES.resetFailed) : null };
  } catch (e) {
    return { error: failure('resetPassword', e, AUTH_MESSAGES.resetFailed) };
  }
}

export async function signOut() {
  try {
    const { error } = await getClient().auth.signOut();
    return { error: error ? failure('signOut', error, AUTH_MESSAGES.signOutFailed) : null };
  } catch (e) {
    return { error: failure('signOut', e, AUTH_MESSAGES.signOutFailed) };
  }
}
`;
  }

  return `import { createClient } from '@supabase/supabase-js';

function getClient() {
  const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const key = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
  if (!url || !key) {
    throw new Error(
      'Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local'
    );
  }
  return createClient(url, key);
}

/** Supabase's refusal of a password sign-in to an address not yet confirmed. */
function isEmailNotConfirmed(error: { message: string; code?: string }): boolean {
  return error.code === 'email_not_confirmed' || /email not confirmed/i.test(error.message);
}

${SUPABASE_ERROR_HELPERS}
// The same shape as the Convex backend's useAuth, which the shared auth pages
// are written against: signIn and signUp say whether a session opened, and
// the pages confirm the address with the code from the confirmation email
// when none did.
export function useAuth() {
  async function signIn(email: string, password: string) {
    try {
      const client = getClient();
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error && isEmailNotConfirmed(error)) {
        // Supabase says this only once the password matched: an unknown
        // address and a wrong password both get "Invalid login credentials".
        // So, as on the Convex backend, send the owner a fresh code and let
        // the page ask for it, instead of a dead end.
        const { error: resendError } = await client.auth.resend({ type: 'signup', email });
        return { error: resendError ? messageFor('signIn', resendError, AUTH_MESSAGES.signInFailed) : null, signingIn: false };
      }
      if (error) return { error: messageFor('signIn', error, AUTH_MESSAGES.signInFailed), signingIn: false };
      return { error: null, signingIn: Boolean(data.session) };
    } catch (e) {
      return { error: failure('signIn', e, AUTH_MESSAGES.signInFailed), signingIn: false };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
    try {
      const { data, error } = await getClient().auth.signUp({
        email,
        password,
        options: { data: { first_name: firstName, last_name: lastName } },
      });
      // With "Confirm email" off (a hosted project's setting, or
      // enable_confirmations = false in supabase/config.toml) sign-up opens a
      // session and sends no code, so the page must go straight in.
      if (error?.code === 'over_email_send_rate_limit') {
        // An address that signed up but isn't confirmed yet, asking again
        // within max_frequency: a new address would have had its email. The
        // code already sent still works, so the page asks for it.
        console.error('[auth] signUp refused:', error);
        return { error: null as string | null, signingIn: false };
      }
      if (error) return { error: messageFor('signUp', error, AUTH_MESSAGES.signUpFailed), signingIn: false };
      return { error: null, signingIn: Boolean(data.session) };
    } catch (e) {
      return { error: failure('signUp', e, AUTH_MESSAGES.signUpFailed), signingIn: false };
    }
  }

  // The sign-up step's "Send a new code". For an address that already has a
  // confirmed account, Supabase's sign-up answers as for a new one (a user, no
  // session, no email), and resend does the same. Signing in again would undo
  // that: a wrong password for the existing account says so. The password is
  // the Convex backend's way in; it isn't needed here.
  async function resendSignUpCode(email: string, _password: string) {
    try {
      const { error } = await getClient().auth.resend({ type: 'signup', email });
      if (error && reachedSupabase(error)) {
        // Any refusal here comes only for an address that would get an
        // email; the code already sent still works.
        console.error('[auth] resendSignUpCode refused:', error);
        return { error: null as string | null, signingIn: false };
      }
      return { error: error ? failure('resendSignUpCode', error, AUTH_MESSAGES.signUpFailed) : null, signingIn: false };
    } catch (e) {
      return { error: failure('resendSignUpCode', e, AUTH_MESSAGES.signUpFailed), signingIn: false };
    }
  }

  async function resetPassword(email: string) {
    try {
      const { error } = await getClient().auth.resetPasswordForEmail(email);
      // Supabase answers an unknown address with success, and refuses only
      // for an existing account (within max_frequency, a failed send, an
      // address the project's SMTP won't mail): every API answer is success
      // here, and only a request that never reached Supabase is reported.
      // Within max_frequency the earlier email's code still works.
      if (error && reachedSupabase(error)) {
        console.error('[auth] resetPassword refused:', error);
        return { error: null as string | null };
      }
      return { error: error ? failure('resetPassword', error, AUTH_MESSAGES.resetFailed) : null };
    } catch (e) {
      return { error: failure('resetPassword', e, AUTH_MESSAGES.resetFailed) };
    }
  }

  async function signOut() {
    try {
      const { error } = await getClient().auth.signOut();
      return { error: error ? failure('signOut', error, AUTH_MESSAGES.signOutFailed) : null };
    } catch (e) {
      return { error: failure('signOut', e, AUTH_MESSAGES.signOutFailed) };
    }
  }

  async function verifyEmail(email: string, code: string) {
    try {
      // Supabase's default "Confirm signup" email carries a link only: put
      // {{ .Token }} in that template (Authentication > Email Templates) so it
      // also sends the code this page asks for.
      const { error } = await getClient().auth.verifyOtp({ email, token: code, type: 'email' });
      return { error: error ? messageFor('verifyEmail', error, AUTH_MESSAGES.verifyFailed, AUTH_MESSAGES.invalidCode) : null };
    } catch (e) {
      return { error: failure('verifyEmail', e, AUTH_MESSAGES.verifyFailed) };
    }
  }

  async function confirmPasswordReset(email: string, code: string, newPassword: string) {
    try {
      // One client for both calls: the code opens the session that is
      // allowed to set the new password. Like "Confirm signup", the default
      // "Reset Password" email has a link only: put {{ .Token }} in it.
      const client = getClient();
      const { data, error } = await client.auth.verifyOtp({ email, token: code, type: 'recovery' });
      if (error) return { error: messageFor('confirmPasswordReset', error, AUTH_MESSAGES.resetConfirmFailed, AUTH_MESSAGES.invalidCode), signingIn: false };
      const { error: updateError } = await client.auth.updateUser({ password: newPassword });
      if (updateError) {
        // The code is spent and opened a session that could still set a
        // password: close it, so a refused password leaves no half-done reset
        // signed in, and say a new code is needed. This session only: the
        // user's other devices stay signed in.
        const { error: signOutError } = await client.auth.signOut({ scope: 'local' });
        if (signOutError) console.error('[auth] confirmPasswordReset could not end the reset session:', signOutError);
        const reason = messageFor('confirmPasswordReset', updateError, AUTH_MESSAGES.resetConfirmFailed);
        return { error: reason + ' ' + AUTH_MESSAGES.codeUsed, signingIn: false };
      }
      return { error: null, signingIn: Boolean(data.session) };
    } catch (e) {
      return { error: failure('confirmPasswordReset', e, AUTH_MESSAGES.resetConfirmFailed), signingIn: false };
    }
  }

  return { signIn, signUp, resendSignUpCode, verifyEmail, resetPassword, confirmPasswordReset, signOut };
}
`;
}

function buildAuthNav(framework: FrameworkChoice): string {
  if (framework === 'astro') {
    return `---
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.PUBLIC_SUPABASE_URL;
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
let isAuthenticated = false;

if (url && key) {
  const client = createClient(url, key);
  const { data } = await client.auth.getSession();
  isAuthenticated = !!data.session;
}
---

<nav>
  {isAuthenticated ? (
    <form method="POST" action="/api/auth/signout">
      <button type="submit">Sign Out</button>
    </form>
  ) : (
    <div>
      <a href="/sign-in">Sign In</a>
      <a href="/sign-up">Sign Up</a>
    </div>
  )}
</nav>
`;
  }

  return `'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useAuth } from '../lib/auth-actions';

export function AuthNav() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const { signOut } = useAuth();

  useEffect(() => {
    const url = process.env['NEXT_PUBLIC_SUPABASE_URL'];
    const key = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
    if (!url || !key) {
      setIsLoading(false);
      return;
    }

    const client = createClient(url, key);
    client.auth.getSession().then(({ data }) => {
      setIsAuthenticated(!!data.session);
      setIsLoading(false);
    });

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, session) => {
      setIsAuthenticated(!!session);
    });

    return () => subscription.unsubscribe();
  }, []);

  if (isLoading) return null;

  if (isAuthenticated) {
    return (
      <nav>
        <button type="button" onClick={() => signOut()}>
          Sign Out
        </button>
      </nav>
    );
  }

  return (
    <nav>
      <Link href="/sign-in">Sign In</Link>
      <Link href="/sign-up">Sign Up</Link>
    </nav>
  );
}
`;
}

function interpolate(content: string, projectName: string): string {
  return content.replaceAll('{{projectName}}', projectName);
}

async function copyInterpolated(
  src: string,
  dest: string,
  projectName: string,
): Promise<void> {
  await mkdir(dest, { recursive: true });

  const entries = await readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      await copyInterpolated(srcPath, destPath, projectName);
    } else {
      const resolvedDest = destPath.endsWith('.tpl')
        ? destPath.slice(0, -4)
        : destPath;
      // Read as buffer first to detect binary files (images, fonts, etc.)
      const buf = await readFile(srcPath);
      if (buf.includes(0)) {
        // Binary file — copy as-is without interpolation
        await writeFile(resolvedDest, buf);
      } else {
        const raw = buf.toString('utf8');
        await writeFile(resolvedDest, interpolate(raw, projectName), 'utf8');
      }
    }
  }
}

/**
 * Generates a Supabase backend and injects the Supabase client shim into
 * `outDir/apps/web/src/lib/backend.ts`.
 *
 * The template at `templates/backend/supabase/` contains a `supabase/` subfolder
 * with `config.toml` and `migrations/`, so we copy into `outDir` directly to
 * avoid double-nesting.
 *
 * Also adds `@supabase/supabase-js` to `outDir/package.json` dependencies.
 */
export async function generateSupabase(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `[Supabase] backend template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  // Verify the template contains the expected supabase/ subfolder
  const supabaseSubdir = join(TEMPLATE_DIR, 'supabase');
  const subdirStat = await stat(supabaseSubdir).catch(() => null);
  if (!subdirStat?.isDirectory()) {
    throw new Error(
      `[Supabase] template must contain a supabase/ subfolder: ${supabaseSubdir}`,
    );
  }

  // Copy only the supabase/ subfolder contents into outDir/supabase/.
  await copyInterpolated(supabaseSubdir, join(outDir, 'supabase'), projectName);

  const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
  await mkdir(libDir, { recursive: true });
  await writeFile(join(libDir, 'backend.ts'), SUPABASE_SHIM, 'utf8');
  await writeFile(join(libDir, 'auth-actions.ts'), buildAuthActions(options.framework), 'utf8');

  if (options.framework === 'astro') {
    const componentsDir = join(outDir, 'apps', 'web', 'src', 'components');
    await mkdir(componentsDir, { recursive: true });
    await writeFile(
      join(componentsDir, 'AuthNav.astro'),
      buildAuthNav(options.framework),
      'utf8',
    );
  } else {
    const appDir = join(outDir, 'apps', 'web', 'src', 'app');
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, 'AuthNav.tsx'), buildAuthNav(options.framework), 'utf8');
  }

  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = {
    ...pkg.dependencies,
    '@supabase/supabase-js': TEMPLATE_VERSIONS.supabaseJs,
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
