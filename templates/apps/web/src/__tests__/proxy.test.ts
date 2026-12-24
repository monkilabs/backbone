/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { NextRequest, NextResponse } from 'next/server';
import proxy, { config } from '../proxy';

// next-intl ships as ES modules, which this Jest setup doesn't load. The
// stand-in does what its middleware does with a public path: rewrite it to the
// locale's, passing on the headers of the request it was given.
const mockIntl = jest.fn((request: NextRequest) =>
  NextResponse.rewrite(new URL('/en', request.url), { request: { headers: new Headers(request.headers) } }),
);
jest.mock('next-intl/middleware', () => ({
  __esModule: true,
  default: () => (request: NextRequest) => mockIntl(request),
}));
jest.mock('../i18n/routing', () => ({ routing: { locales: ['en'], defaultLocale: 'en' } }));

const request = (path: string, headers?: HeadersInit) => new NextRequest(`https://app.example.com${path}`, { headers });

/** The nonce the policy names: the one Next.js puts on its scripts. */
const nonceOf = (csp: string | null) => csp?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];

/** The headers the proxy hands on to the page, which Next.js renders it with. */
function pageHeaders(path: string, sent?: HeadersInit): Headers {
  const next = jest.spyOn(NextResponse, 'next');
  try {
    proxy(request(path, sent));
    if (mockIntl.mock.calls.length > 0) return mockIntl.mock.calls[0][0].headers;
    const init = next.mock.calls[0]?.[0];
    return new Headers(init?.request?.headers);
  } finally {
    next.mockRestore();
  }
}

beforeEach(() => mockIntl.mockClear());

describe.each([
  ['an internal page', '/sign-in'],
  ['a public page', '/'],
  // A path the proxy once skipped got no policy at all, and one that doesn't
  // exist answers with the app's not-found page, which runs Next's scripts.
  ['an API route', '/api/nope'],
  ['a path with a dot', '/foo.bar'],
  ['a dotfile', '/.env'],
  ['a /_next path that is no static asset', '/_next/staticx'],
])('the proxy, on %s', (_kind, path) => {
  it('sends a policy that runs only scripts carrying its nonce', () => {
    const csp = proxy(request(path)).headers.get('Content-Security-Policy');

    expect(nonceOf(csp)).toBeDefined();
    expect(csp).toMatch(/script-src [^;]*'strict-dynamic'/);
    expect(csp).not.toMatch(/script-src [^;]*'unsafe-inline'/);
  });

  it('makes a new nonce for every request', () => {
    const first = nonceOf(proxy(request(path)).headers.get('Content-Security-Policy'));
    const second = nonceOf(proxy(request(path)).headers.get('Content-Security-Policy'));

    expect(first).not.toBe(second);
  });

  // Next.js finds the nonce in the request's Content-Security-Policy; a page
  // that adds a <Script> reads x-nonce.
  it('hands the page the policy and its nonce', () => {
    const headers = pageHeaders(path);
    const csp = headers.get('Content-Security-Policy');

    expect(nonceOf(csp)).toBeDefined();
    expect(headers.get('x-nonce')).toBe(nonceOf(csp));
  });
});

describe.each(['/', '/sign-in', '/api/nope'])('the proxy, on %s with headers the client chose', (path) => {
  const chosen = 'Y2hvc2VuLWJ5LXRoZS1jbGllbnQ=';

  it("replaces the client's x-nonce and policy with its own", () => {
    const headers = pageHeaders(path, {
      'x-nonce': chosen,
      'Content-Security-Policy': `script-src 'nonce-${chosen}'`,
    });
    const csp = headers.get('Content-Security-Policy');

    expect(headers.get('x-nonce')).not.toBe(chosen);
    expect(csp).not.toContain(chosen);
    expect(csp).toMatch(/script-src [^;]*'strict-dynamic'/);
    expect(headers.get('x-nonce')).toBe(nonceOf(csp));
  });
});

describe('the proxy, routing by path', () => {
  // No page to localise: next-intl would rewrite it to /en/…, which has none
  // either.
  it.each(['/api/nope', '/api', '/foo.bar', '/.env', '/x/y.json', '/_next/staticx', '/_next/image/x'])(
    'leaves %s out of locale routing',
    (path) => {
      proxy(request(path));

      expect(mockIntl).not.toHaveBeenCalled();
    },
  );

  // api and _next count only as the whole first segment: a page may start
  // with them, or name them further down.
  it.each(['/', '/pricing', '/api-docs', '/_nextish', '/about/api', '/about/_next/x'])(
    'sends %s through locale routing',
    (path) => {
      proxy(request(path));

      expect(mockIntl).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['/sign-in', '/sign-in/api', '/dashboard/_next/x'])('serves %s as an internal route, without a locale', (path) => {
    const next = jest.spyOn(NextResponse, 'next');
    try {
      proxy(request(path));

      expect(mockIntl).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
    } finally {
      next.mockRestore();
    }
  });
});

describe('the proxy matcher', () => {
  /**
   * The paths the built app runs the proxy on, by Next.js's own compiler for
   * config.matcher, which its type declarations leave out. These are Next.js
   * internals. If an upgrade moves them, find the new paths in
   * node_modules/next/dist (grep for getMiddlewareMatchers) rather than
   * dropping the test: it is what proves the matcher skips no HTML page.
   *
   * In a process of its own: loading the compiler replaces setImmediate for
   * the whole process, and React's act() takes it from there in every test
   * Jest runs in the same worker afterwards.
   */
  function runsProxyOn(paths: string[]): string[] {
    const script = `
      const { getMiddlewareMatchers } = require(${JSON.stringify(require.resolve('next/dist/build/analysis/get-page-static-info'))});
      const { getMiddlewareRouteMatcher } = require(${JSON.stringify(require.resolve('next/dist/shared/lib/router/utils/middleware-route-matcher'))});
      const { matcher, paths } = JSON.parse(process.argv[1]);
      const runsProxy = getMiddlewareRouteMatcher(getMiddlewareMatchers(matcher, {}));
      process.stdout.write(JSON.stringify(paths.filter((path) => runsProxy(path))));
    `;
    const input = JSON.stringify({ matcher: config.matcher, paths });
    return JSON.parse(execFileSync(process.execPath, ['-e', script, input], { encoding: 'utf8' })) as string[];
  }

  // Each of these that doesn't exist answers with the app's HTML not-found page.
  it('runs the proxy on every path that can answer with an HTML page', () => {
    const paths = [
      '/',
      '/sign-in',
      '/api/nope',
      '/api-docs',
      '/foo.bar',
      '/.env',
      '/deals.html',
      '/x/y.json',
      '/_next/static',
      '/_next/staticx',
      '/_next/image/x',
      '/icon.svg',
      '/favicon.ico',
      '/robots.txt',
    ];
    expect(runsProxyOn(paths)).toEqual(paths);
  });

  // A static asset is no document, and a missing one answers a plain-text
  // 404; the image optimizer answers images.
  it('skips static assets and the image optimizer', () => {
    expect(runsProxyOn(['/_next/static/chunks/x.js', '/_next/static/media/font.woff2', '/_next/image'])).toEqual([]);
  });
});

describe('the proxy, by mode', () => {
  it('lets no script eval in production', () => {
    expect(proxy(request('/')).headers.get('Content-Security-Policy')).not.toContain("'unsafe-eval'");
  });

  it("lets React's development build eval under next dev", () => {
    const nodeEnv = jest.replaceProperty(process.env, 'NODE_ENV', 'development');
    try {
      expect(proxy(request('/')).headers.get('Content-Security-Policy')).toMatch(/script-src [^;]*'unsafe-eval'/);
    } finally {
      nodeEnv.restore();
    }
  });
});
