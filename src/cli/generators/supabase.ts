import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions, FrameworkChoice } from '../types.js';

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

export async function signIn(email: string, password: string) {
  try {
    const { error } = await getClient().auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Sign in failed' };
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
    return { error: error?.message ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Sign up failed' };
  }
}

export async function resetPassword(email: string) {
  try {
    const { error } = await getClient().auth.resetPasswordForEmail(email);
    return { error: error?.message ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Password reset failed' };
  }
}

export async function signOut() {
  try {
    const { error } = await getClient().auth.signOut();
    return { error: error?.message ?? null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Sign out failed' };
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
        return { error: resendError?.message ?? null, signingIn: false };
      }
      return { error: error?.message ?? null, signingIn: !error && Boolean(data.session) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign in failed', signingIn: false };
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
      return { error: error?.message ?? null, signingIn: !error && Boolean(data.session) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign up failed', signingIn: false };
    }
  }

  async function resetPassword(email: string) {
    try {
      const { error } = await getClient().auth.resetPasswordForEmail(email);
      // Supabase refuses a second reset email to an existing account within
      // max_frequency, but answers an unknown address with success: passed
      // on, the refusal would tell the two apart. The earlier email's code
      // still works, so the page's answer stays true.
      if (error?.code === 'over_email_send_rate_limit') return { error: null };
      return { error: error?.message ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Password reset failed' };
    }
  }

  async function signOut() {
    try {
      const { error } = await getClient().auth.signOut();
      return { error: error?.message ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign out failed' };
    }
  }

  async function verifyEmail(email: string, code: string) {
    try {
      // Supabase's default "Confirm signup" email carries a link only: put
      // {{ .Token }} in that template (Authentication > Email Templates) so it
      // also sends the code this page asks for.
      const { error } = await getClient().auth.verifyOtp({ email, token: code, type: 'email' });
      return { error: error?.message ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Verification failed' };
    }
  }

  async function confirmPasswordReset(email: string, code: string, newPassword: string) {
    try {
      // One client for both calls: the code opens the session that is
      // allowed to set the new password. Like "Confirm signup", the default
      // "Reset Password" email has a link only: put {{ .Token }} in it.
      const client = getClient();
      const { data, error } = await client.auth.verifyOtp({ email, token: code, type: 'recovery' });
      if (error) return { error: error.message, signingIn: false };
      const { error: updateError } = await client.auth.updateUser({ password: newPassword });
      if (updateError) return { error: updateError.message, signingIn: false };
      return { error: null, signingIn: Boolean(data.session) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Password reset failed', signingIn: false };
    }
  }

  return { signIn, signUp, verifyEmail, resetPassword, confirmPasswordReset, signOut };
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
    '@supabase/supabase-js': 'latest',
  };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
