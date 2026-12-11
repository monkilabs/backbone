import { useSearchParams } from '{{scope}}/platform';

/**
 * The auth screens themselves: a redirect never leads back to a form, so
 * signing in can't end on the sign-in page again.
 */
const AUTH_PATH = /^\/(?:sign-in|sign-up|forgot-password)(?:\/|$)/;

/** An origin no real link has: a path that resolves anywhere else left the site. */
const PROBE_ORIGIN = 'https://redirect.invalid';

/**
 * Longer than any page an app links to. A longer one only came to fail: the
 * server answers its request with 414.
 */
const MAX_REDIRECT_LENGTH = 2048;

/**
 * A `redirect` that names a page of this app, as path, query and hash, or
 * null. Only a path on this site counts: `//host`, `/\host`, a scheme, or
 * anything else that resolves to another origin is refused, so it can't send
 * anyone off-site. The path is judged after resolving, so `/a/../sign-in` is
 * judged as `/sign-in`. That holds for `//` too: `/..//host` resolves on this
 * origin to the path `//host`, which a router given it reads as another site.
 */
export function pathFromRedirect(redirect: string | null | undefined): string | null {
  if (
    !redirect ||
    redirect.length > MAX_REDIRECT_LENGTH ||
    !redirect.startsWith('/') ||
    redirect.startsWith('//') ||
    redirect.includes('\\')
  ) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(redirect, PROBE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== PROBE_ORIGIN || url.pathname.startsWith('//') || AUTH_PATH.test(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * An auth page that leads back to `redirect` once the visitor is signed in,
 * encoded, so a page with its own query or hash survives the hop. A page the
 * screens would not follow gives the plain auth page.
 *
 * The screens use it to carry the way back from one form to another. A
 * signed-in page that finds no session can use it too, so a link from an
 * email opened signed out ends where it promised:
 * `router.replace(authHref('/sign-in', pathname + search + hash))`.
 */
export function authHref(page: '/sign-in' | '/sign-up' | '/forgot-password', redirect: string | null | undefined): string {
  const back = pathFromRedirect(redirect);
  return back ? `${page}?redirect=${encodeURIComponent(back)}` : page;
}

/** Where this auth screen leads once signed in: the page's `redirect`, if it is followed, or null. */
export function useRedirectBack(): string | null {
  return pathFromRedirect(useSearchParams().get('redirect'));
}
