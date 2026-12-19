/** @jest-environment node */
import { NextRequest, NextResponse } from 'next/server';
import proxy from '../proxy';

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

const request = (path: string) => new NextRequest(`https://app.example.com${path}`);

/** The nonce the policy names: the one Next.js puts on its scripts. */
const nonceOf = (csp: string | null) => csp?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];

/** The headers the proxy hands on to the page, which Next.js renders it with. */
function pageHeaders(path: string): Headers {
  const next = jest.spyOn(NextResponse, 'next');
  try {
    proxy(request(path));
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
