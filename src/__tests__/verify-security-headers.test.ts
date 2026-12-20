import { describe, it, expect, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  checkHeaders,
  checkScriptPolicy,
  checkScripts,
  isHtml,
  scriptNonce,
} from '../../templates/nx/scripts/verify-security-headers.mjs';
import { contentSecurityPolicy, createNonce, securityHeaders } from '../../templates/apps/web/src/security-headers';

/**
 * The header check generated Nx repos ship (templates/nx/scripts), against the
 * policy the web template builds (templates/apps/web/src/security-headers.ts)
 * and against local servers. The generated repo has no runner of its own for
 * scripts/, so this is where the check is tested.
 */

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/nx/scripts/verify-security-headers.mjs');
const NONCE = 'q83vEjRWeJq83vEjRWeJqw==';

const production = (nonce = NONCE) =>
  contentSecurityPolicy({ nonce, dev: false, origins: ['https://happy-otter-123.convex.cloud'] });

/** Headers as next.config.ts and the proxy send them in production. */
function headersWith(csp: string | undefined): Headers {
  const headers = new Headers(securityHeaders().map(({ key, value }) => [key, value]));
  if (csp !== undefined) headers.set('Content-Security-Policy', csp);
  return headers;
}

describe('the script policy check', () => {
  it("passes the web template's production policy", () => {
    expect(checkHeaders(headersWith(production()))).toEqual([]);
    expect(scriptNonce(production())).toBe(NONCE);
  });

  it("fails the template's development policy, which lets React eval", () => {
    expect(checkScriptPolicy(contentSecurityPolicy({ nonce: NONCE, dev: true, origins: [] }))).toEqual([
      "script-src contains 'unsafe-eval'",
    ]);
  });

  it('fails the policy the template sent before nonces, which runs any inline script', () => {
    expect(checkScriptPolicy("default-src 'self'; script-src 'self' 'unsafe-inline'")).toEqual([
      'script-src has no nonce',
      "script-src lacks 'strict-dynamic'",
      "script-src lets every inline script run ('unsafe-inline' without a nonce)",
    ]);
  });

  // A browser that finds a nonce ignores 'unsafe-inline', so the fallback some
  // policies keep for browsers without nonce support opens nothing.
  it("accepts 'unsafe-inline' beside a nonce, which browsers then ignore", () => {
    expect(checkScriptPolicy(`script-src 'self' 'nonce-${NONCE}' 'strict-dynamic' 'unsafe-inline'`)).toEqual([]);
  });

  it('reads the nonce from default-src when there is no script-src, as browsers do', () => {
    expect(checkScriptPolicy(`default-src 'self' 'nonce-${NONCE}' 'strict-dynamic'`)).toEqual([]);
  });

  it('fails a policy without script-src or default-src', () => {
    expect(checkScriptPolicy("img-src 'self'")).toEqual([
      'Content-Security-Policy has no script-src (nor default-src), so any script runs',
    ]);
  });

  it.each(['script-src-elem', 'script-src-attr'])("fails %s with 'unsafe-inline', which overrides script-src", (name) => {
    expect(checkScriptPolicy(`${production()}; ${name} 'unsafe-inline'`)).toEqual([`${name} contains 'unsafe-inline'`]);
  });

  it('reads directive names and keywords in any case', () => {
    expect(checkScriptPolicy(`SCRIPT-SRC 'self' 'nonce-${NONCE}' 'STRICT-DYNAMIC' 'Unsafe-Eval'`)).toEqual([
      "script-src contains 'unsafe-eval'",
    ]);
  });

  it('still checks the other headers', () => {
    const headers = headersWith(production());
    headers.delete('X-Frame-Options');
    headers.set('X-Powered-By', 'Next.js');

    expect(checkHeaders(headers)).toEqual(['X-Frame-Options is missing', 'X-Powered-By must be absent']);
    expect(checkHeaders(headersWith(undefined))).toEqual(['Content-Security-Policy is missing']);
  });
});

describe('the page script check', () => {
  it('passes a page whose every script carries the nonce', () => {
    const html = [
      `<script src="/_next/static/chunks/main.js" async="" nonce="${NONCE}"></script>`,
      `<script nonce="${NONCE}">self.__next_f.push([1,""])</script>`,
      `<script type="module" nonce='${NONCE}'></script>`,
    ].join('');

    expect(checkScripts(html, NONCE)).toEqual([]);
  });

  it('leaves data blocks alone, which browsers never run', () => {
    expect(checkScripts('<script type="application/ld+json">{}</script><script type="application/json">{}</script>', NONCE)).toEqual([]);
  });

  it.each([
    ['without a nonce', '<script>alert(1)</script>'],
    ['with another nonce', '<script nonce="b2xkLW5vbmNl">self.__next_f.push([1,""])</script>'],
    ['of type module without a nonce', '<script type="module" src="/a.js"></script>'],
    ['of a JavaScript type without a nonce', '<script type="text/javascript" src="/a.js"></script>'],
  ])('fails a page with a script %s', (_case, script) => {
    const [failure] = checkScripts(`<script nonce="${NONCE}"></script>${script}`, NONCE);

    expect(failure).toMatch(/^1 script\(s\) without this response's nonce/);
    expect(failure).toContain(script.slice(0, script.indexOf('>') + 1));
  });
});

// The proxy now sends the policy with API routes, files and missing paths too:
// only an HTML body has scripts the nonce must be on.
describe('the body type check', () => {
  it.each(['text/html; charset=utf-8', 'TEXT/HTML', 'application/xhtml+xml', null])('reads %s as HTML', (type) => {
    expect(isHtml(type)).toBe(true);
  });

  it.each(['application/json', 'text/plain; charset=UTF-8', 'image/svg+xml', 'application/xml'])(
    'reads %s as no HTML page',
    (type) => {
      expect(isHtml(type)).toBe(false);
    },
  );
});

describe('the script, run against a server', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  interface Served {
    /** The Content-Type, or null for none. */
    type?: string | null;
    body?: (nonce: string) => string;
  }

  /** A server whose nonce comes from `nextNonce`, with the production headers. */
  async function serve(
    nextNonce: () => string,
    {
      type = 'text/html',
      body = (nonce) => `<html><body><script nonce="${nonce}">self.__next_f=[]</script></body></html>`,
    }: Served = {},
  ): Promise<string> {
    server = createServer((_request, response) => {
      const nonce = nextNonce();
      for (const [key, value] of headersWith(production(nonce))) response.setHeader(key, value);
      // Node adds no Content-Type of its own.
      if (type !== null) response.setHeader('Content-Type', type);
      response.end(body(nonce));
    });
    await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  }

  const run = (url: string) =>
    promisify(execFile)(process.execPath, [SCRIPT, url]).then(
      ({ stdout }) => ({ code: 0, out: stdout }),
      (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, out: error.stdout + error.stderr }),
    );

  it('passes a page with a fresh nonce on every request', async () => {
    const url = await serve(createNonce);

    expect(await run(url)).toEqual({ code: 0, out: `✓ ${url}\n` });
  });

  it('fails a page that repeats its nonce, as a cached or prerendered one does', async () => {
    const result = await run(await serve(() => NONCE));

    expect(result.code).toBe(1);
    expect(result.out).toContain('the nonce is the same on two requests');
  });

  it('fails a page with a script that lacks the nonce', async () => {
    const result = await run(await serve(createNonce, { body: () => '<html><body><script>alert(1)</script></body></html>' }));

    expect(result.code).toBe(1);
    expect(result.out).toContain("1 script(s) without this response's nonce");
  });

  it("passes an API route's JSON with a fresh nonce, whose text is no script", async () => {
    const url = await serve(createNonce, { type: 'application/json', body: () => '{"html":"<script>alert(1)</script>"}' });

    expect(await run(url)).toEqual({ code: 0, out: `✓ ${url}\n` });
  });

  it('fails an API route that repeats its nonce', async () => {
    const result = await run(await serve(() => NONCE, { type: 'application/json', body: () => '{"status":"ok"}' }));

    expect(result.code).toBe(1);
    expect(result.out).toContain('the nonce is the same on two requests');
  });

  // A browser may sniff it as HTML.
  it('checks the scripts of a body with no type', async () => {
    const result = await run(await serve(createNonce, { type: null, body: () => '<script>alert(1)</script>' }));

    expect(result.code).toBe(1);
    expect(result.out).toContain("1 script(s) without this response's nonce");
  });
});
