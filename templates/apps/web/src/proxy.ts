import { NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import { backendOrigins, contentSecurityPolicy, createNonce } from './security-headers';

/**
 * Routes that skip locale prefix (app routes, auth routes, etc.).
 * Marketing / public pages get locale-prefixed URLs for SEO: they live under
 * `src/app/[locale]/`, because next-intl rewrites every other path to a
 * locale-prefixed one (`/` → `/en`), and a page outside `[locale]` would
 * answer 404.
 *
 * Extend this regex when you add new app-internal route groups.
 */
const INTERNAL_ROUTES = /^\/(dashboard|settings|sign-in|sign-up|forgot-password|onboarding)(\/|$)/;

const intlMiddleware = createMiddleware(routing);

// Each variable by name: Next.js inlines a NEXT_PUBLIC_ value where the code
// names it, so the policy allows the backend this build's client calls.
// Passing process.env whole would read the server's runtime environment,
// which may not have them. next.config.ts checks them when the app is built.
const ORIGINS = backendOrigins({
  NEXT_PUBLIC_CONVEX_URL: process.env.NEXT_PUBLIC_CONVEX_URL,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
});

export default function proxy(request: NextRequest) {
  const nonce = createNonce();
  const csp = contentSecurityPolicy({ nonce, dev: process.env.NODE_ENV === 'development', origins: ORIGINS });

  // Next.js reads the nonce from the request's Content-Security-Policy and
  // puts it on every script it renders. A server component that adds a
  // <Script> of its own reads it with (await headers()).get('x-nonce').
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  headers.set('x-nonce', nonce);

  const response = INTERNAL_ROUTES.test(request.nextUrl.pathname)
    ? NextResponse.next({ request: { headers } })
    : // next-intl passes the headers of the request it gets on to the page it
      // rewrites to. It reads only the URL, cookies and headers, so a copy
      // without the body serves.
      intlMiddleware(new NextRequest(request.url, { method: request.method, headers }));
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|icon\\.svg|favicon\\.ico|.*\\..*).*)'],
};
