#!/usr/bin/env node

// Checks deployed security-header invariants (the headers set in
// apps/web/next.config.ts). Run it against staging and production after a
// deploy to catch header parity drift:
//
//   node scripts/verify-security-headers.mjs https://staging.example.com https://example.com
//   npm run verify:security-headers -- https://staging.example.com

const REQUIRED_HSTS_MAX_AGE = 63072000;

function usage() {
  return `
Usage: node scripts/verify-security-headers.mjs [--timeout-ms=<ms>] <url> [url ...]

Checks each URL for:
  - Content-Security-Policy present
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

function checkHeaders(url, headers) {
  const failures = [];

  if (!headers.get('content-security-policy')) {
    failures.push('Content-Security-Policy is missing');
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

async function main() {
  const { timeoutMs, targets } = parseArgs(process.argv.slice(2));
  let failed = false;

  for (const url of targets) {
    let response;
    try {
      response = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      console.error(`✗ ${url} — request failed: ${err instanceof Error ? err.message : err}`);
      failed = true;
      continue;
    }

    const failures = checkHeaders(url, response.headers);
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

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
