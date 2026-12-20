#!/usr/bin/env node

// Checks deployed security-header invariants: the headers set in
// apps/web/next.config.ts and the per-request Content-Security-Policy of
// apps/web/src/proxy.ts. Run it against staging and production after a deploy
// to catch header parity drift. Give it pages, or any other URL the proxy
// answers (an API route, a file in public/, a path that doesn't exist): all
// but Next.js's static assets (/_next/static/...) and image optimizer
// (/_next/image) carry the policy.
//
//   node scripts/verify-security-headers.mjs https://staging.example.com https://example.com
//   npm run verify:security-headers -- https://staging.example.com

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REQUIRED_HSTS_MAX_AGE = 63072000;

function usage() {
  return `
Usage: node scripts/verify-security-headers.mjs [--timeout-ms=<ms>] <url> [url ...]

Checks each URL (a page, an API route, any path but /_next/static and
/_next/image) for:
  - Content-Security-Policy present, its script-src with a nonce and
    'strict-dynamic', no 'unsafe-eval', and no 'unsafe-inline' a browser honours
  - a different nonce on a second request (a cached or prerendered page repeats it)
  - that nonce on every script the page runs, when the response is HTML
  - Strict-Transport-Security with max-age >= ${REQUIRED_HSTS_MAX_AGE} and includeSubDomains
  - X-Content-Type-Options: nosniff
  - X-Frame-Options present
  - X-Powered-By absent
`.trim();
}

function parseArgs(argv) {
  const options = { timeoutMs: 10000, targets: [] };
  for (const arg of argv) {
    if (arg === '-h' || arg === '--help') {
      console.log(usage());
      process.exit(0);
    } else if (arg.startsWith('--timeout-ms=')) {
      options.timeoutMs = Number(arg.split('=')[1]);
      if (!Number.isInteger(options.timeoutMs) || options.timeoutMs <= 0) {
        throw new Error('--timeout-ms must be a positive integer');
      }
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      options.targets.push(arg);
    }
  }
  if (options.targets.length === 0) {
    throw new Error('At least one URL is required.\n\n' + usage());
  }
  return options;
}

/** The directive's sources as written, or undefined when the policy has no such directive. */
function sources(csp, name) {
  for (const part of csp.split(';')) {
    const [directive, ...list] = part.trim().split(/\s+/);
    if (directive.toLowerCase() === name) return list;
  }
  return undefined;
}

/** Browsers fall back to default-src for scripts when a policy has no script-src. */
const scriptSources = (csp) => sources(csp, 'script-src') ?? sources(csp, 'default-src');

const includes = (list, token) => (list ?? []).some((source) => source.toLowerCase() === token);

/** The nonce the policy lets scripts run with, or undefined. */
export function scriptNonce(csp) {
  return (scriptSources(csp) ?? []).map((source) => /^'nonce-([^']+)'$/.exec(source)?.[1]).find(Boolean);
}

/** What is wrong with the policy's rules for scripts. */
export function checkScriptPolicy(csp) {
  const list = scriptSources(csp);
  if (!list) {
    return ['Content-Security-Policy has no script-src (nor default-src), so any script runs'];
  }
  const failures = [];
  const nonce = scriptNonce(csp);
  if (!nonce) {
    failures.push('script-src has no nonce');
  }
  if (!includes(list, "'strict-dynamic'")) {
    failures.push("script-src lacks 'strict-dynamic'");
  }
  // A browser that finds a nonce or a hash in the list ignores 'unsafe-inline'.
  const hashed = list.some((source) => /^'sha(256|384|512)-/i.test(source));
  if (includes(list, "'unsafe-inline'") && !nonce && !hashed) {
    failures.push("script-src lets every inline script run ('unsafe-inline' without a nonce)");
  }
  if (includes(list, "'unsafe-eval'")) {
    failures.push("script-src contains 'unsafe-eval'");
  }
  // Each overrides script-src: for <script> elements, and for event-handler attributes.
  for (const name of ['script-src-elem', 'script-src-attr']) {
    if (includes(sources(csp, name), "'unsafe-inline'")) {
      failures.push(`${name} contains 'unsafe-inline'`);
    }
  }
  return failures;
}

export function checkHeaders(headers) {
  const failures = [];

  const csp = headers.get('content-security-policy');
  if (!csp) {
    failures.push('Content-Security-Policy is missing');
  } else {
    failures.push(...checkScriptPolicy(csp));
  }

  const hsts = headers.get('strict-transport-security') ?? '';
  const maxAgeMatch = hsts.match(/max-age=(\d+)/i);
  if (!maxAgeMatch || Number(maxAgeMatch[1]) < REQUIRED_HSTS_MAX_AGE) {
    failures.push(`Strict-Transport-Security max-age must be >= ${REQUIRED_HSTS_MAX_AGE} (got: "${hsts}")`);
  }
  if (!/includesubdomains/i.test(hsts)) {
    failures.push('Strict-Transport-Security must include includeSubDomains');
  }

  if ((headers.get('x-content-type-options') ?? '').toLowerCase() !== 'nosniff') {
    failures.push('X-Content-Type-Options must be nosniff');
  }

  if (!headers.get('x-frame-options')) {
    failures.push('X-Frame-Options is missing');
  }

  if (headers.get('x-powered-by')) {
    failures.push('X-Powered-By must be absent');
  }

  return failures;
}

// The types a browser runs: HTML's JavaScript MIME types, module, importmap
// and speculationrules. A script of any other type (JSON-LD, say) is data.
const RUNNABLE_TYPE =
  /^(?:|module|importmap|speculationrules|(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/javascript1\.[0-5]|text\/jscript|text\/livescript)$/;

function attribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

/** What is wrong with the page's scripts: each one a browser runs must carry the policy's nonce. */
export function checkScripts(html, nonce) {
  const unmarked = [...html.matchAll(/<script\b([^>]*)>/gi)]
    .filter(([, attributes]) => RUNNABLE_TYPE.test((attribute(attributes, 'type') ?? '').trim().toLowerCase()))
    .filter(([, attributes]) => attribute(attributes, 'nonce') !== nonce)
    .map(([tag]) => (tag.length > 120 ? `${tag.slice(0, 117)}...` : tag));
  if (unmarked.length === 0) return [];
  return [
    `${unmarked.length} script(s) without this response's nonce, which the policy blocks ` +
      `(a page rendered at build time, or served from a cache, carries an old nonce or none): ${unmarked.slice(0, 3).join(' ')}`,
  ];
}

/**
 * Whether the body is an HTML page, whose scripts must carry the nonce. An API
 * route's JSON or a robots.txt has none to check. A body with no type may be
 * sniffed as HTML, so it counts as one.
 */
export function isHtml(contentType) {
  if (!contentType) return true;
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type === 'text/html' || type === 'application/xhtml+xml';
}

async function get(url, timeoutMs) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  return { headers: response.headers, body: await response.text() };
}

async function main() {
  const { timeoutMs, targets } = parseArgs(process.argv.slice(2));
  let failed = false;

  for (const url of targets) {
    let first;
    let second;
    try {
      first = await get(url, timeoutMs);
      second = await get(url, timeoutMs);
    } catch (err) {
      console.error(`✗ ${url} — request failed: ${err instanceof Error ? err.message : err}`);
      failed = true;
      continue;
    }

    const failures = checkHeaders(first.headers);
    const nonce = scriptNonce(first.headers.get('content-security-policy') ?? '');
    if (nonce) {
      if (scriptNonce(second.headers.get('content-security-policy') ?? '') === nonce) {
        failures.push('the nonce is the same on two requests, so anyone who has seen the page knows it');
      }
      if (isHtml(first.headers.get('content-type'))) {
        failures.push(...checkScripts(first.body, nonce));
      }
    }

    if (failures.length === 0) {
      console.log(`✓ ${url}`);
    } else {
      failed = true;
      console.error(`✗ ${url}`);
      for (const failure of failures) {
        console.error(`    - ${failure}`);
      }
    }
  }

  process.exit(failed ? 1 : 0);
}

// Run as a script; imported (by a test), it only exports its checks.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
