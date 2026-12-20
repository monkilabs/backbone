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

/**
 * Paths that are not pages to localise: API routes, Next.js's own /_next
 * paths, and any path with a dot (a file in public/, or a probe such as
 * /.env). They still get the policy: one that doesn't exist answers with the
 * app's HTML not-found page, which runs scripts. api and _next count only as
 * the whole first segment, so /api-docs, /_nextish and /about/api are pages.
 */
const NOT_A_PAGE = /^\/(?:api|_next)(?:\/|$)|\./;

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
  // set(), not append(): a client that sends either header of its own must
  // not choose the nonce.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  headers.set('x-nonce', nonce);

  const { pathname } = request.nextUrl;
  const response =
    NOT_A_PAGE.test(pathname) || INTERNAL_ROUTES.test(pathname)
      ? NextResponse.next({ request: { headers } })
      : // next-intl passes the headers of the request it gets on to the page it
        // rewrites to. It reads only the URL, cookies and headers, so a copy
        // without the body serves.
        intlMiddleware(new NextRequest(request.url, { method: request.method, headers }));
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

/**
 * Every path but Next.js's static assets and its image optimizer, so that
 * every HTML document carries the policy: a path the proxy skips gets none,
 * and when it doesn't exist Next answers with the scripted not-found page.
 * Real files in public/ (icons, robots.txt) pass through too. A policy on an
 * image or a text file changes nothing, but a static HTML file in public/
 * that runs scripts is blocked: it has no nonce.
 *
 * What it costs:
 * - The proxy's policy replaces one that a route handler sets on its own
 *   response, including a stricter one (`sandbox; default-src 'none'` on a
 *   route that serves user files). Such a route must stay out of the matcher.
 * - Next.js holds a proxied request's whole body in memory before the route
 *   handler runs, so uploads no longer stream, and it keeps only the first
 *   `experimental.proxyClientMaxBodySize` (next.config.ts, 10 MB by
 *   default). The cut is silent: the handler gets a truncated body and no
 *   error. An app that takes larger uploads through an API route must raise
 *   it.
 */
export const config = {
  matcher: ['/((?!_next/static/.|_next/image$).*)'],
};
