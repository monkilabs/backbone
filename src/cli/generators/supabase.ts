import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const SUPABASE_AUTH_ACTIONS = `import { createClient } from '@supabase/supabase-js';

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

export function useAuth() {
  async function signIn(email: string, password: string) {
    try {
      const { error } = await getClient().auth.signInWithPassword({ email, password });
      return { error: error?.message ?? null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign in failed' };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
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

  async function resetPassword(email: string) {
    try {
      const { error } = await getClient().auth.resetPasswordForEmail(email);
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

  return { signIn, signUp, resetPassword, signOut };
}
`;

const SUPABASE_AUTH_NAV = `'use client';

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
      const raw = await readFile(srcPath, 'utf8');
      await writeFile(resolvedDest, interpolate(raw, projectName), 'utf8');
    }
  }
}

/**
 * Generates a Supabase backend at `outDir/supabase/` and injects the Supabase
 * client shim into `outDir/apps/web/src/lib/backend.ts`.
 *
 * Also adds `@supabase/supabase-js` to `outDir/package.json` dependencies.
 */
export async function generateSupabase(
  projectName: string,
  outDir: string,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `Supabase backend template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'supabase');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);

  const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
  await mkdir(libDir, { recursive: true });
  await writeFile(join(libDir, 'backend.ts'), SUPABASE_SHIM, 'utf8');
  await writeFile(join(libDir, 'auth-actions.ts'), SUPABASE_AUTH_ACTIONS, 'utf8');

  const appDir = join(outDir, 'apps', 'web', 'src', 'app');
  await mkdir(appDir, { recursive: true });
  await writeFile(join(appDir, 'AuthNav.tsx'), SUPABASE_AUTH_NAV, 'utf8');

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
