import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { forDeployBackend } from '../cli/generators/github-actions.js';
import { cleanUp, findStep, readTemplate, runStep, scratchDir, stepNames } from './workflow-step.js';

// Roll Back Production Web puts an earlier production image back by digest,
// never a staging image, and leaves Convex alone. These run its real resolve
// step with a fake `curl` that answers like GHCR.

const rollback = readTemplate('ci/workflows/rollback-production-web.yml');
const production = readTemplate('ci/workflows/deploy-production.yml');
const resolve = findStep(rollback, 'Check the request and resolve the image to a digest');

afterEach(cleanUp);

const DIGEST = `sha256:${'4'.repeat(64)}`;
const TOKEN = 'ghcr-pull-token-for-tests';
const READ_TOKEN = 'ghcr-read-token-for-tests';

/** GHCR's token endpoint and a manifest HEAD; records argv and what came on stdin. */
const FAKE_CURL = [
  '#!/bin/sh',
  'url=""',
  'for arg in "$@"; do case "$arg" in https://*) url="$arg" ;; esac; done',
  'echo "ARGV $*" >> "$FAKE_LOG"',
  'echo "STDIN $(cat)" >> "$FAKE_LOG"',
  'case "$url" in',
  '  https://ghcr.io/token\\?scope=repository:acme/shop:pull*) printf \'{"token":"%s"}\' "$FAKE_TOKEN" ;;',
  '  https://ghcr.io/v2/acme/shop/manifests/"$FAKE_TAG")',
  '    printf "HTTP/2 200\\r\\ncontent-type: application/vnd.oci.image.manifest.v1+json\\r\\ndocker-content-digest: %s\\r\\n\\r\\n" "$FAKE_DIGEST" ;;',
  '  *) echo "curl: (22) The requested URL returned error: 404" >&2; exit 22 ;;',
  'esac',
  '',
].join('\n');

function resolveImage(image: string, reason = 'the release broke checkout on Safari') {
  const log = path.join(scratchDir('rollback-'), 'calls');
  const r = runStep(resolve, {
    fakes: { curl: FAKE_CURL },
    env: {
      IMAGE_INPUT: image,
      REASON: reason,
      IMAGE_REPO: 'ghcr.io/acme/shop',
      GHCR_USER: 'owner',
      GHCR_TOKEN: READ_TOKEN,
      FAKE_TOKEN: TOKEN,
      FAKE_TAG: 'v2.4.1',
      FAKE_DIGEST: DIGEST,
      FAKE_LOG: log,
    },
  });
  let calls = '';
  try {
    calls = readFileSync(log, 'utf8');
  } catch {
    // no curl call was made
  }
  return { ...r, calls };
}

/** The value of `key:` under the deploy-dokku step, quotes removed. */
function dokkuInput(content: string, key: string): string {
  const lines = content.split('\n');
  const at = lines.findIndex((l) => l.trim().startsWith('uses: monkilabs/.github/actions/deploy-dokku@'));
  if (at === -1) throw new Error('no deploy-dokku step');
  const line = lines.slice(at).find((l) => l.trim().startsWith(`${key}:`)) ?? '';
  return line.trim().slice(key.length + 1).trim().replace(/^'(.*)'$/, '$1');
}

describe('picking the image', () => {
  it('takes a digest as it is, with no registry call', () => {
    const r = resolveImage(DIGEST);
    expect(r.code).toBe(0);
    expect(r.outputs['digest']).toBe(DIGEST);
    expect(r.calls).toBe('');
  });

  it('takes a full reference to that digest', () => {
    const r = resolveImage(`ghcr.io/acme/shop@${DIGEST}`);
    expect(r.outputs['digest']).toBe(DIGEST);
  });

  it('looks a release tag up once, and deploys the digest it names', () => {
    const r = resolveImage(' v2.4.1 ');
    expect(r.code).toBe(0);
    expect(r.outputs['digest']).toBe(DIGEST);
    expect(r.out).toContain(`ghcr.io/acme/shop:v2.4.1 is ${DIGEST}`);
    expect(r.out).toContain(`::add-mask::${TOKEN}`);
  });

  it('keeps both registry tokens out of argv, which any process on the runner can read', () => {
    const r = resolveImage('v2.4.1');
    const argv = r.calls.split('\n').filter((line) => line.startsWith('ARGV'));
    expect(argv).toHaveLength(2);
    expect(argv.join('\n')).not.toContain(READ_TOKEN);
    expect(argv.join('\n')).not.toContain(TOKEN);
    expect(r.calls).toContain(`STDIN user = "owner:${READ_TOKEN}"`);
  });

  it('fails when the registry has no such tag', () => {
    const r = resolveImage('v9.9.9');
    expect(r.out).toContain('::error::ghcr.io/acme/shop has no image tagged v9.9.9.');
    expect(r.code).toBe(1);
  });

  it.each(['production', 'latest', 'staging', 'main', 'sha256:abc', ''])('refuses %p: a moving tag, or not an image', (image) => {
    const r = resolveImage(image);
    expect(r.out).toContain('::error::image must be a digest');
    expect(r.code).toBe(1);
    expect(r.calls).toBe('');
  });

  it('needs a reason of 20 characters or more', () => {
    const r = resolveImage(DIGEST, 'broken');
    expect(r.out).toContain('::error::reason has 6 characters');
    expect(r.code).toBe(1);
  });
});

describe('what it deploys', () => {
  // GitHub fills in the expression before the action reads the pattern.
  const identity = new RegExp(dokkuInput(rollback, 'cosign-identity-regexp').replace('${{ github.repository }}', 'acme/shop'));

  it('deploys the resolved digest through the same signed seam as Deploy Production', () => {
    expect(dokkuInput(rollback, 'image')).toBe('${{ env.REGISTRY }}/${{ env.IMAGE_NAME }}@${{ steps.image.outputs.digest }}');
  });

  it.each([
    'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/tags/v2.4.1',
    'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/heads/main',
  ])("accepts Deploy Production's signature from a release tag or main: %s", (san) => {
    expect(identity.test(san)).toBe(true);
  });

  it.each([
    ['a staging image', 'https://github.com/acme/shop/.github/workflows/deploy.yml@refs/heads/main'],
    ['another repository', 'https://github.com/acme/shop-fork/.github/workflows/deploy-production.yml@refs/heads/main'],
    ['a dispatch from a feature branch', 'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/heads/fix/try-something'],
    ['a pull request ref', 'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/pull/12/merge'],
    ['a tag that is not a release', 'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/tags/mobile-v1.0.0'],
    ['a ref with more after it', 'https://github.com/acme/shop/.github/workflows/deploy-production.yml@refs/heads/main-old'],
  ])('refuses %s', (_label, san) => {
    expect(identity.test(san)).toBe(false);
  });

  it('never builds, and never deploys Convex', () => {
    expect(rollback).not.toMatch(/actions\/(build-web-image|deploy-convex)\b/);
    expect(rollback.match(/^ {2}[a-z][a-z0-9-]*:$/gm)).toEqual(['  rollback:']);
  });

  it('waits for a production deploy in flight instead of racing it', () => {
    const group = (content: string) => content.match(/\nconcurrency:\n {2}group: (\S+)\n {2}cancel-in-progress: false\n/)?.[1];
    expect(group(rollback)).toBe('deploy-production');
    expect(group(rollback)).toBe(group(production));
  });

  it('runs in the production environment, so its secrets and protection rules apply, with a timeout', () => {
    expect(rollback).toContain('\n    environment: production\n');
    expect(rollback).toMatch(/\n {4}timeout-minutes: \d+\n/);
  });

  it('records what it put back before the smoke check', () => {
    const names = stepNames(rollback);
    expect(names.indexOf('Record what production now runs')).toBe(names.indexOf('Deploy to Dokku') + 1);
    expect(names.at(-1)).toBe('Smoke check');
  });

  it('names Convex only on a Convex backend', () => {
    expect(rollback).toContain('convex-query: userSettings:getSettings');
    expect(forDeployBackend(rollback, 'supabase')).not.toMatch(/convex/i);
  });
});
