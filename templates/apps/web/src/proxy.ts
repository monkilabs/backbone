import { type NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';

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

export default function proxy(request: NextRequest) {
  if (INTERNAL_ROUTES.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  return intlMiddleware(request);
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|icon\\.svg|favicon\\.ico|.*\\..*).*)'],
};
