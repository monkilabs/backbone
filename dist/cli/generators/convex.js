import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const TEMPLATE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../..', 'templates', 'backend', 'convex');
const CONVEX_SHIM = `// Auto-generated — do not edit
export { ConvexProvider, useConvex, useQuery, useMutation } from 'convex/react';
`;
const CONVEX_AUTH_ACTIONS = `import { useAuthActions } from '@convex-dev/auth/react';

// Convex Auth with Password provider.
// Setup: set NEXT_PUBLIC_CONVEX_URL in .env.local, then run npx convex dev.
// See: https://labs.convex.dev/auth

export function useAuth() {
  const { signIn: convexSignIn, signOut: convexSignOut } = useAuthActions();

  async function signIn(email: string, password: string) {
    try {
      await convexSignIn('password', { email, password, flow: 'signIn' });
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign in failed' };
    }
  }

  async function signUp(email: string, password: string, firstName: string, lastName: string) {
    try {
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

  async function resetPassword(_email: string) {
    // Convex Auth doesn't include built-in password reset.
    // See: https://labs.convex.dev/auth/config/passwords#password-reset
    return { error: 'Password reset is not yet configured.' };
  }

  async function signOut() {
    try {
      await convexSignOut();
      return { error: null as string | null };
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'Sign out failed' };
    }
  }

  return { signIn, signUp, resetPassword, signOut };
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
function interpolate(content, projectName) {
    return content.replaceAll('{{projectName}}', projectName);
}
async function copyInterpolated(src, dest, projectName) {
    await mkdir(dest, { recursive: true });
    const entries = await readdir(src, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = join(src, entry.name);
        const destPath = join(dest, entry.name);
        if (entry.isDirectory()) {
            await copyInterpolated(srcPath, destPath, projectName);
        }
        else {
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
export async function generateConvex(projectName, outDir) {
    const templateStat = await stat(TEMPLATE_DIR).catch(() => null);
    if (!templateStat?.isDirectory()) {
        throw new Error(`Convex backend template directory not found: ${TEMPLATE_DIR}`);
    }
    const destDir = join(outDir, 'convex');
    await copyInterpolated(TEMPLATE_DIR, destDir, projectName);
    const libDir = join(outDir, 'apps', 'web', 'src', 'lib');
    await mkdir(libDir, { recursive: true });
    await writeFile(join(libDir, 'backend.ts'), CONVEX_SHIM, 'utf8');
    await writeFile(join(libDir, 'auth-actions.ts'), CONVEX_AUTH_ACTIONS, 'utf8');
    const appDir = join(outDir, 'apps', 'web', 'src', 'app');
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, 'ConvexClientProvider.tsx'), CONVEX_PROVIDER, 'utf8');
    await writeFile(join(appDir, 'layout.tsx'), interpolate(CONVEX_LAYOUT, projectName), 'utf8');
    const pkgPath = join(outDir, 'package.json');
    const pkgRaw = await readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(pkgRaw);
    pkg.dependencies = { ...pkg.dependencies, convex: 'latest', '@convex-dev/auth': 'latest', '@auth/core': 'latest' };
    await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}
//# sourceMappingURL=convex.js.map