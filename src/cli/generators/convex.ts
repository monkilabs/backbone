import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'backend',
  'convex',
);

const CONVEX_SHIM = `// Auto-generated — do not edit
export { ConvexProvider, useConvex, useQuery, useMutation } from 'convex/react';
`;

const CONVEX_AUTH_ACTIONS = `import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { api } from '../../../../convex/_generated/api';

// Convex Auth with Password provider + Resend OTP email verification.
// Setup: set NEXT_PUBLIC_CONVEX_URL in .env.local, then run npx convex dev.
// Set AUTH_RESEND_KEY and AUTH_EMAIL_FROM in your Convex env vars.
// See: https://labs.convex.dev/auth

export function useAuth() {
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions();
  const storeLocaleForEmail = useMutation(api.emailLocale.storeLocale);

  async function signIn(email: string, password: string) {
    try {
      await storeLocaleForEmail({ email, locale: 'en' });
      const result = await convexSignIn('password', { email, password, flow: 'signIn' });
      return { error: null as string | null, signingIn: result.signingIn };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign in failed', signingIn: false };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
    try {
      await storeLocaleForEmail({ email, locale: 'en' });
      await convexSignIn('password', {
        email,
        password,
        name: \`\${firstName} \${lastName}\`,
        flow: 'signUp',
      });
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign up failed' };
    }
  }

  async function verifyEmail(email: string, code: string) {
    try {
      await storeLocaleForEmail({ email, locale: 'en' });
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
      await storeLocaleForEmail({ email, locale: 'en' });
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
`;

const CONVEX_PROVIDER = `'use client';

import { ConvexReactClient } from 'convex/react';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import type { ReactNode } from 'react';

const convexUrl = process.env['NEXT_PUBLIC_CONVEX_URL'];
if (!convexUrl) throw new Error('Set NEXT_PUBLIC_CONVEX_URL in .env.local');

const convex = new ConvexReactClient(convexUrl);

export function ConvexClientProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider client={convex}>
      {children}
    </ConvexAuthProvider>
  );
}
`;

const CONVEX_LAYOUT = `import './globals.css';
import type { ReactNode } from 'react';
import { ConvexClientProvider } from './ConvexClientProvider';

export const metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ConvexClientProvider>{children}</ConvexClientProvider>
      </body>
    </html>
  );
}
`;

const STRIPE_UPGRADE_HOOK = `'use client';

import { useState } from 'react';
import { useAction, useConvexAuth } from 'convex/react';
import { api } from '../../../../convex/_generated/api';

/**
 * Creates a Stripe Checkout session and redirects to the payment page.
 * Customise the default interval or add plan tiers as needed.
 */
export function useUpgrade() {
  const [isUpgrading, setIsUpgrading] = useState(false);
  const { isAuthenticated } = useConvexAuth();
  const createCheckoutSession = useAction(api.stripe.createCheckoutSession);

  async function upgrade(interval: 'monthly' | 'yearly' = 'yearly') {
    if (!isAuthenticated) {
      window.location.href = '/sign-up?redirect=pricing';
      return;
    }
    setIsUpgrading(true);
    try {
      const checkoutUrl = await createCheckoutSession({ interval });
      window.location.href = checkoutUrl;
    } catch (error) {
      setIsUpgrading(false);
      throw error;
    }
  }

  return { upgrade, isUpgrading };
}
`;

const CONVEX_AUTH_NAV = `'use client';

import Link from 'next/link';
import { useConvexAuth } from 'convex/react';
import { useAuth } from '../lib/auth-actions';

export function AuthNav() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signOut } = useAuth();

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
 * Generates a Convex backend at `outDir/convex/` and injects the Convex
 * client shim into `outDir/apps/web/src/lib/backend.ts`.
 *
 * Also adds `convex` to `outDir/package.json` dependencies.
 */
export async function generateConvex(
  projectName: string,
  outDir: string,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `Convex backend template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'convex');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);

  const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
  await mkdir(libDir, { recursive: true });
  await writeFile(join(libDir, 'backend.ts'), CONVEX_SHIM, 'utf8');
  await writeFile(join(libDir, 'auth-actions.ts'), CONVEX_AUTH_ACTIONS, 'utf8');
  await writeFile(join(libDir, 'use-upgrade.ts'), STRIPE_UPGRADE_HOOK, 'utf8');

  const appDir = join(outDir, 'apps', 'web', 'src', 'app');
  await mkdir(appDir, { recursive: true });
  await writeFile(
    join(appDir, 'ConvexClientProvider.tsx'),
    CONVEX_PROVIDER,
    'utf8',
  );
  await writeFile(
    join(appDir, 'layout.tsx'),
    interpolate(CONVEX_LAYOUT, projectName),
    'utf8',
  );
  await writeFile(join(appDir, 'AuthNav.tsx'), CONVEX_AUTH_NAV, 'utf8');

  const pkgPath = join(outDir, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  const pkg = JSON.parse(pkgRaw) as {
    dependencies?: Record<string, string>;
    [key: string]: unknown;
  };
  pkg.dependencies = { ...pkg.dependencies, convex: 'latest', '@convex-dev/auth': 'latest', '@auth/core': 'latest', oslo: 'latest', stripe: 'latest', '@stripe/stripe-js': 'latest' };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
