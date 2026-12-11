/** @jest-environment node */
import { authHref, pathFromRedirect } from '../authRedirect';

describe('pathFromRedirect', () => {
  it('keeps a page of this app, with its query and hash', () => {
    expect(pathFromRedirect('/settings')).toBe('/settings');
    expect(pathFromRedirect('/stories/abc?chapter=2#start')).toBe('/stories/abc?chapter=2#start');
  });

  it('judges the path after resolving it', () => {
    expect(pathFromRedirect('/a/../settings')).toBe('/settings');
    expect(pathFromRedirect('/settings/../sign-in')).toBeNull();
  });

  // Anything that resolves to another origin would send the visitor off-site.
  it.each([
    ['a protocol-relative address', '//evil.example/x'],
    ['a backslash the browser reads as a slash', '/\\evil.example/x'],
    ['an absolute address', 'https://evil.example/x'],
    ['a script', 'javascript:alert(1)'],
    ['a relative path', 'settings'],
    ['nothing', ''],
    ['no value', null],
  ])('refuses %s', (_what, redirect) => {
    expect(pathFromRedirect(redirect)).toBeNull();
  });

  // Dot segments can turn a path into `//host` only once resolved, and the
  // router reads a path starting `//` as another site.
  it.each([
    '/..//evil.example',
    '/.//evil.example',
    '/..//evil.example/path?q=1#h',
    '/a/..//evil.example',
    '/.%2e//evil.example',
    '/%2e%2e//evil.example',
  ])('refuses %s, which resolves to a protocol-relative address', (redirect) => {
    expect(pathFromRedirect(redirect)).toBeNull();
    expect(authHref('/sign-in', redirect)).toBe('/sign-in');
  });

  it('keeps a double slash inside a path on this site', () => {
    expect(pathFromRedirect('/a//b')).toBe('/a//b');
  });

  // Signing in must not end on a form again.
  it.each(['/sign-in', '/sign-up?redirect=%2Fsettings', '/forgot-password'])('refuses the auth page %s', (redirect) => {
    expect(pathFromRedirect(redirect)).toBeNull();
  });

  it('keeps a page whose name only starts like an auth page', () => {
    expect(pathFromRedirect('/sign-in-help')).toBe('/sign-in-help');
  });

  // The server would answer 414 for it anyway.
  it('refuses a redirect longer than 2048 characters', () => {
    expect(pathFromRedirect(`/${'a'.repeat(2047)}`)).toHaveLength(2048);
    expect(pathFromRedirect(`/${'a'.repeat(2048)}`)).toBeNull();
  });
});

describe('authHref', () => {
  // A page with its own query or hash must survive the hop intact.
  it('encodes the way back', () => {
    expect(authHref('/sign-in', '/stories/abc?chapter=2#start')).toBe('/sign-in?redirect=%2Fstories%2Fabc%3Fchapter%3D2%23start');
  });

  it('gives the plain page when there is nothing to lead back to', () => {
    expect(authHref('/sign-up', null)).toBe('/sign-up');
    expect(authHref('/forgot-password', '//evil.example')).toBe('/forgot-password');
  });
});
