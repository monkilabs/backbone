/** @jest-environment node */
import {
  backendOrigins,
  contentSecurityPolicy,
  createNonce,
  securityHeaders,
  type BackendEnv,
  type CspOptions,
} from '../security-headers';

const directive = (csp: string, name: string) =>
  csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `)) ?? '';

const NONCE = 'q83vEjRWeJq83vEjRWeJqw==';
const policy = (options: Partial<CspOptions> = {}) =>
  contentSecurityPolicy({ nonce: NONCE, dev: false, origins: [], ...options });
const withBackend = (env: BackendEnv) => policy({ origins: backendOrigins(env) });

describe('the Content-Security-Policy', () => {
  it.each([
    ['Convex Cloud', { NEXT_PUBLIC_CONVEX_URL: 'https://happy-otter-123.convex.cloud' }, 'happy-otter-123.convex.cloud'],
    ['a self-hosted Convex', { NEXT_PUBLIC_CONVEX_URL: 'https://convex.example.com' }, 'convex.example.com'],
    ['Supabase', { NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefgh.supabase.co' }, 'abcdefgh.supabase.co'],
  ])('lets the browser reach %s, over HTTPS and its WebSocket', (_backend, env, host) => {
    const connect = directive(withBackend(env), 'connect-src');

    expect(connect.split(' ')).toEqual(["connect-src", "'self'", `https://${host}`, `wss://${host}`]);
    expect(directive(withBackend(env), 'img-src')).toContain(`https://${host}`);
  });

  it.each([
    ['a trailing-dot name', 'https://convex.example.com./', 'https://convex.example.com.'],
    ['an underscore in a label', 'https://my_host.example.com', 'https://my_host.example.com'],
  ])('accepts a self-hosted backend at %s', (_case, url, origin) => {
    expect(directive(withBackend({ NEXT_PUBLIC_CONVEX_URL: url }), 'connect-src')).toContain(origin);
  });

  it('accepts a self-hosted backend on an IPv6 address and port', () => {
    expect(directive(withBackend({ NEXT_PUBLIC_CONVEX_URL: 'https://[::1]:3210' }), 'connect-src')).toBe(
      "connect-src 'self' https://[::1]:3210 wss://[::1]:3210",
    );
  });

  it('allows only the app itself when the build has no backend URL', () => {
    expect(directive(withBackend({}), 'connect-src')).toBe("connect-src 'self'");
  });

  it('allows the origin only, never a path or credentials in the URL', () => {
    const csp = withBackend({ NEXT_PUBLIC_CONVEX_URL: 'https://user:secret@convex.example.com/some/path' });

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
    expect(() => backendOrigins({ NEXT_PUBLIC_CONVEX_URL: value })).toThrow('NEXT_PUBLIC_CONVEX_URL');
  });

  describe('in production', () => {
    // Only a script carrying this response's nonce runs, or one such a script
    // loads: an injected inline <script>, or one from another host, has none.
    it('runs only scripts that carry the nonce, and never evals', () => {
      expect(directive(policy(), 'script-src')).toBe(`script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`);
    });

    it('allows no inline script', () => {
      expect(directive(policy(), 'script-src')).not.toContain("'unsafe-inline'");
    });

    it('upgrades insecure requests', () => {
      expect(directive(policy(), 'upgrade-insecure-requests')).toBe('upgrade-insecure-requests');
    });
  });

  describe('under next dev', () => {
    it("lets React's development build eval, and still runs only scripts that carry the nonce", () => {
      expect(directive(policy({ dev: true }), 'script-src')).toBe(
        `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic' 'unsafe-eval'`,
      );
    });

    it('leaves plain http alone, which localhost serves', () => {
      expect(directive(policy({ dev: true }), 'upgrade-insecure-requests')).toBe('');
    });
  });

  it.each([
    ['empty', ''],
    // It would end the nonce source and add one that lets every inline script run.
    ['a quote that ends the source', `${NONCE}' 'unsafe-inline`],
    ['a ; that ends the directive', `${NONCE};script-src *`],
  ])('refuses a nonce that is %s', (_case, nonce) => {
    expect(() => policy({ nonce })).toThrow('nonce');
  });

  it('keeps the rest of the policy', () => {
    const csp = policy();

    expect(directive(csp, 'default-src')).toBe("default-src 'self'");
    expect(directive(csp, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(csp, 'object-src')).toBe("object-src 'none'");
    expect(directive(csp, 'base-uri')).toBe("base-uri 'self'");
    expect(directive(csp, 'form-action')).toBe("form-action 'self'");
  });
});

describe('createNonce', () => {
  it('gives 128 random bits in base64, which the policy takes', () => {
    const nonce = createNonce();

    expect(Buffer.from(nonce, 'base64')).toHaveLength(16);
    expect(directive(policy({ nonce }), 'script-src')).toContain(`'nonce-${nonce}'`);
  });

  it('never gives the same nonce twice', () => {
    const nonces = new Set(Array.from({ length: 1000 }, createNonce));

    expect(nonces.size).toBe(1000);
  });
});

describe('the fixed security headers', () => {
  it('go with every response, and leave the CSP to the proxy', () => {
    expect(securityHeaders().map((header) => header.key)).toEqual([
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'Permissions-Policy',
      'Strict-Transport-Security',
    ]);
  });
});
