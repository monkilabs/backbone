/** @jest-environment node */
import { contentSecurityPolicy, securityHeaders } from '../security-headers';

const directive = (csp: string, name: string) =>
  csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `)) ?? '';

describe('the Content-Security-Policy', () => {
  it.each([
    ['Convex Cloud', { NEXT_PUBLIC_CONVEX_URL: 'https://happy-otter-123.convex.cloud' }, 'happy-otter-123.convex.cloud'],
    ['a self-hosted Convex', { NEXT_PUBLIC_CONVEX_URL: 'https://convex.example.com' }, 'convex.example.com'],
    ['Supabase', { NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefgh.supabase.co' }, 'abcdefgh.supabase.co'],
  ])('lets the browser reach %s, over HTTPS and its WebSocket', (_backend, env, host) => {
    const connect = directive(contentSecurityPolicy(env), 'connect-src');

    expect(connect.split(' ')).toEqual(["connect-src", "'self'", `https://${host}`, `wss://${host}`]);
    expect(directive(contentSecurityPolicy(env), 'img-src')).toContain(`https://${host}`);
  });

  it.each([
    ['a trailing-dot name', 'https://convex.example.com./', 'https://convex.example.com.'],
    ['an underscore in a label', 'https://my_host.example.com', 'https://my_host.example.com'],
  ])('accepts a self-hosted backend at %s', (_case, url, origin) => {
    expect(directive(contentSecurityPolicy({ NEXT_PUBLIC_CONVEX_URL: url }), 'connect-src')).toContain(origin);
  });

  it('accepts a self-hosted backend on an IPv6 address and port', () => {
    expect(directive(contentSecurityPolicy({ NEXT_PUBLIC_CONVEX_URL: 'https://[::1]:3210' }), 'connect-src')).toBe(
      "connect-src 'self' https://[::1]:3210 wss://[::1]:3210",
    );
  });

  it('allows only the app itself when the build has no backend URL', () => {
    expect(directive(contentSecurityPolicy({}), 'connect-src')).toBe("connect-src 'self'");
  });

  it('allows the origin only, never a path or credentials in the URL', () => {
    const csp = contentSecurityPolicy({ NEXT_PUBLIC_CONVEX_URL: 'https://user:secret@convex.example.com/some/path' });

    expect(directive(csp, 'connect-src')).toBe("connect-src 'self' https://convex.example.com wss://convex.example.com");
    expect(csp).not.toContain('secret');
  });

  it.each([
    ['not a URL', 'convex.example.com'],
    ['not http(s)', 'javascript:alert(1)'],
    // URL keeps these in a host; in the header they would start another directive or source.
    ['a host with a ;', 'https://a.convex.cloud;script-src'],
    ['a host with a ,', 'https://a.convex.cloud,evil.example'],
  ])('fails the build for a backend URL that is %s', (_case, value) => {
    expect(() => contentSecurityPolicy({ NEXT_PUBLIC_CONVEX_URL: value })).toThrow('NEXT_PUBLIC_CONVEX_URL');
  });

  // A production build never evals, and src/lib/zod.ts turns zod's eval probe off.
  it('lets no script eval', () => {
    expect(directive(contentSecurityPolicy({}), 'script-src')).toBe("script-src 'self' 'unsafe-inline'");
  });

  it('keeps the rest of the policy and the other headers', () => {
    const headers = securityHeaders({ NEXT_PUBLIC_CONVEX_URL: 'https://happy-otter-123.convex.cloud' });
    const csp = headers.find((header) => header.key === 'Content-Security-Policy')?.value ?? '';

    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(headers.map((header) => header.key)).toEqual([
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
      'Strict-Transport-Security',
      'Content-Security-Policy',
    ]);
  });
});
