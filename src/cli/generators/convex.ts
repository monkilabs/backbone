import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';
import { TEMPLATE_VERSIONS } from '../versions.js';

const TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'backend',
  'convex',
);

// The Jest harness for Convex functions, laid over convex/ in Nx repos only:
// it uses the root jest.preset.cjs, and Turborepo's Vitest would pick up its
// Jest suites and fail on them.
const NX_TEST_TEMPLATE_DIR = join(TEMPLATE_DIR, '..', 'convex-nx');

// Root scripts, not convex/ modules, so Convex never bundles them:
// `npm run db:setup` (a local backend with its keys, settings and an admin,
// with no prompt), and the throwaway backend CI's E2E job starts, with the
// catcher its email goes to.
const SCRIPTS_TEMPLATE_DIR = join(TEMPLATE_DIR, '..', 'convex-scripts');
const SCRIPTS = ['db-setup.mjs', 'e2e-backend.sh', 'e2e-email-sink.mjs'];

const GENERATED_API_IMPORT = "import { api } from '../../../../convex/_generated/api';";

/**
 * The web app's auth actions. In an Nx repo the module-boundary rule refuses
 * a relative import of another project, and convex/ has no lib alias; the
 * preset routes the generated api through its api lib, which this scaffold
 * does not have. Only Nx loads the rule, and ESLint fails on a disable
 * comment that names a rule it does not know.
 */
function convexAuthActions(monorepo: CliOptions['monorepo']): string {
  if (monorepo !== 'nx') return CONVEX_AUTH_ACTIONS;
  if (!CONVEX_AUTH_ACTIONS.includes(GENERATED_API_IMPORT)) {
    throw new Error('[Convex] auth-actions.ts no longer imports the generated api as expected');
  }
  return CONVEX_AUTH_ACTIONS.replace(
    GENERATED_API_IMPORT,
    [
      '// The only way in: convex/ is not a lib with an alias.',
      '// eslint-disable-next-line @nx/enforce-module-boundaries -- the generated Convex api, by relative path',
      GENERATED_API_IMPORT,
    ].join('\n'),
  );
}

const CONVEX_SHIM = `// Auto-generated — do not edit
export { ConvexProvider, useConvex, useQuery, useMutation } from 'convex/react';
`;

const CONVEX_AUTH_ACTIONS = `import { useAuthActions } from '@convex-dev/auth/react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '../../../../convex/_generated/api';

// Convex Auth with Password provider + Resend OTP email verification.
// Setup: set NEXT_PUBLIC_CONVEX_URL in .env.local, then run npx convex dev.
// Set AUTH_RESEND_KEY and AUTH_EMAIL_FROM in your Convex env vars.
// See: https://labs.convex.dev/auth

// What the pages show. The server's own text never reaches them: it can
// carry a stack trace, internals, or whether an account exists.
const AUTH_MESSAGES = {
  invalidCredentials: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
  invalidCode: 'That code is wrong or has expired. Check it, or start again to get a new one.',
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
  return /\\b(?:InvalidAccountId|InvalidSecret|TooManyFailedAttempts)\\b/.test(message);
}

/** Logs the real error for the developer and returns what the user sees. */
function failure(label: string, e: unknown, message: string): string {
  console.error(\`[auth] \${label} failed:\`, e);
  return message;
}

export function useAuth() {
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions();
  const storeLocaleForEmail = useMutation(api.emailLocale.storeLocale);

  async function signIn(email: string, password: string) {
    try {
      await storeLocaleForEmail({ email, locale: 'en' });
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
      await storeLocaleForEmail({ email, locale: 'en' });
      const result = await convexSignIn('password', {
        email,
        password,
        name: \`\${firstName} \${lastName}\`,
        flow: 'signUp',
      });
      if (result.signingIn) {
        // A sign-up that matched an existing account and its password signed
        // that account in: undo it, so the form never works as a sign-in.
        // convex/auth.ts refuses that sign-up first; this covers a backend
        // without it. A new account isn't signed in until its email code is
        // verified; drop \`verify\` from convex/auth.ts and remove this too, or
        // every new account is signed straight out.
        await convexSignOut();
        return { error: AUTH_MESSAGES.accountExists };
      }
      // A new account waits for its emailed code: the page asks for it.
      return { error: null as string | null, signingIn: false };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (errorCode(e) === 'AccountExists' || /already exists/i.test(message)) return { error: AUTH_MESSAGES.accountExists };
      if (errorCode(e) === 'RateLimited') return { error: AUTH_MESSAGES.rateLimited };
      return { error: failure('signUp', e, AUTH_MESSAGES.signUpFailed) };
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
      // A mistyped or expired code is the user's to fix, not a failure to log.
      if (errorCode(e) === 'InvalidCode') return { error: AUTH_MESSAGES.invalidCode };
      return { error: failure('verifyEmail', e, AUTH_MESSAGES.verifyFailed) };
    }
  }

  async function resetPassword(email: string) {
    try {
      await storeLocaleForEmail({ email, locale: 'en' });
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
      // The library signs the account in with its new password; the page
      // goes into the app then, or to sign-in on a backend that doesn't.
      const result = await convexSignIn('password', { email, code, newPassword, flow: 'reset-verification' });
      return { error: null as string | null, signingIn: result.signingIn };
    } catch (e) {
      if (errorCode(e) === 'InvalidCode') return { error: AUTH_MESSAGES.invalidCode, signingIn: false };
      return { error: failure('confirmPasswordReset', e, AUTH_MESSAGES.resetConfirmFailed), signingIn: false };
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

  // The sign-up step's "Send a new code": signing in again is how an account
  // whose email isn't verified yet gets one. (Sign-up already says when an
  // address is taken, so this tells nothing more.)
  function resendSignUpCode(email: string, password: string) {
    return signIn(email, password);
  }

  return { signIn, signUp, resendSignUpCode, verifyEmail, resetPassword, confirmPasswordReset, signOut };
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
import { connection } from 'next/server';
import { getLocale } from 'next-intl/server';
import { ConvexClientProvider } from './ConvexClientProvider';

export const metadata = { title: '{{projectName}}', description: '{{projectName}} web app' };
export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request. One rendered at build time has no nonce
  // on its scripts, and the Content-Security-Policy (src/proxy.ts) blocks them.
  await connection();
  // A variable, not an inline await: jsx-a11y/html-has-lang cannot resolve an
  // await expression and reports the lang prop as missing.
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body>
        <ConvexClientProvider>{children}</ConvexClientProvider>
      </body>
    </html>
  );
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
 * Generates a Convex backend at `outDir/convex/` and injects the Convex
 * client shim into `outDir/apps/web/src/lib/backend.ts`.
 *
 * Also adds `convex` to `outDir/package.json` dependencies.
 */
export async function generateConvex(
  projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
  if (!templateStat?.isDirectory()) {
    throw new Error(
      `[Convex] backend template directory not found: ${TEMPLATE_DIR}`,
    );
  }

  const destDir = join(outDir, 'convex');
  await copyInterpolated(TEMPLATE_DIR, destDir, projectName);

  if (options.monorepo === 'nx') {
    const testsStat = await stat(NX_TEST_TEMPLATE_DIR).catch(() => null);
    if (!testsStat?.isDirectory()) {
      throw new Error(`[Convex] test harness template directory not found: ${NX_TEST_TEMPLATE_DIR}`);
    }
    await copyInterpolated(NX_TEST_TEMPLATE_DIR, destDir, projectName);
  }

  const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
  await mkdir(libDir, { recursive: true });
  await writeFile(join(libDir, 'backend.ts'), CONVEX_SHIM, 'utf8');

  await writeFile(join(libDir, 'auth-actions.ts'), convexAuthActions(options.monorepo), 'utf8');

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
  const convexDeps: Record<string, string> = {
    convex: TEMPLATE_VERSIONS.convex,
    '@convex-dev/auth': TEMPLATE_VERSIONS.convexDevAuth,
    '@auth/core': TEMPLATE_VERSIONS.authCore,
  };
  pkg.dependencies = { ...pkg.dependencies, ...convexDeps };
  pkg.scripts = { ...(pkg.scripts as Record<string, string> | undefined), 'db:setup': 'node scripts/db-setup.mjs' };
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  const scriptsDir = join(outDir, 'scripts');
  await mkdir(scriptsDir, { recursive: true });
  for (const script of SCRIPTS) {
    // Run as `bash scripts/…` and `node scripts/…`, so no exec bit is needed.
    await writeFile(join(scriptsDir, script), await readFile(join(SCRIPTS_TEMPLATE_DIR, script), 'utf8'), 'utf8');
  }
}
