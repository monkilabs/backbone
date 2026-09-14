import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Asserts invariants of the SHIPPED template files, read from the real
 * filesystem. The generator tests run against an in-memory fixture, so they
 * verify wiring but can say nothing about template content — these do.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const read = (rel: string) => readFileSync(join(TEMPLATES, rel), 'utf8');

describe('templates/ci deploy seam', () => {
  const buildAction = () => read('ci/actions/build-web-image/action.yml');

  it('handles BOTH manifest shapes when verifying the architecture', () => {
    const action = buildAction();
    // A multi-platform push is an index; a single-platform push is a plain
    // image manifest whose architecture lives in the CONFIG BLOB and is absent
    // from `--raw`. Reading `.architecture` off the manifest resolves
    // "unknown" and fails every single-arch build — which is what shipped.
    expect(action).toContain('has("manifests")');
    expect(action).toContain('{{.Image.Architecture}}');
  });

  it('never fails the deploy when it cannot determine the architecture', () => {
    // This step catches a wrong-arch image; it must not be able to take the
    // pipeline down when only its own introspection broke.
    expect(buildAction()).toContain('Could not determine the pushed architecture');
  });

  it('still fails on a positively-determined mismatch', () => {
    expect(buildAction()).toContain('pushed image is not $expected');
  });

  it('deploys by digest and signs it, never by tag', () => {
    const action = buildAction();
    expect(action).toContain('cosign sign --yes "$REPO@$DIGEST"');
    for (const wf of ['ci/workflows/deploy.yml', 'ci/workflows/deploy-production.yml']) {
      expect(read(wf)).toContain('@${{ needs.build.outputs.digest }}');
    }
  });

  it('gates each plane on a fail-closed check before prepare runs', () => {
    for (const [wf, plane] of [
      ['ci/workflows/deploy.yml', 'staging'],
      ['ci/workflows/deploy-production.yml', 'production'],
    ] as const) {
      const content = read(wf);
      expect(content).toContain(`Verify the ${plane} plane is configured`);
      expect(content.indexOf('plane is configured')).toBeLessThan(
        content.indexOf('actions/prepare-web-build'),
      );
    }
  });

  it('pins every action to a 40-char SHA', () => {
    const files = [
      'ci/workflows/ci.yml',
      'ci/workflows/tag.yml',
      'ci/workflows/deploy.yml',
      'ci/workflows/deploy-production.yml',
      'ci/workflows/mobile-build.yml',
      'ci/actions/setup-ci/action.yml',
      'ci/actions/prepare-web-build/action.yml',
      'ci/actions/build-web-image/action.yml',
      'ci/actions/deploy-dokku/action.yml',
    ];
    for (const f of files) {
      // Anchored to the start of a line: an unanchored /uses:/ also matches
      // the tail of `statuses: write`.
      for (const [, ref] of read(f).matchAll(/^\s*uses:\s+([^\s.][^\s]*)/gm)) {
        expect(ref, `${f} has an unpinned action: ${ref}`).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });

  it('groups dependency sets that must move together', () => {
    // A partial bump across any of these breaks the build in a way that reads
    // like something else: two Playwright versions make it refuse to collect
    // any test at all ("did not expect test.describe() to be called here").
    const dependabot = read('ci/dependabot.yml');
    for (const group of ['nx:', 'react-next:', 'convex:', 'playwright:']) {
      expect(dependabot, `dependabot.yml lost the ${group} group`).toContain(group);
    }
    // @nx/playwright is versioned with Nx — it must stay in the nx group.
    const pw = dependabot.slice(dependabot.indexOf('playwright:'));
    expect(pw.slice(0, 200)).not.toContain('@nx/playwright');
  });

  it('keeps the release-bump pipeline off pipefail, with a recorded reason', () => {
    // `grep -q` exits on first match and SIGPIPEs the writer; under pipefail
    // that 141 reads as "no match", so a BREAKING CHANGE would cut a patch.
    const tag = read('ci/workflows/tag.yml');
    expect(tag).toContain('# no-pipefail:');
    expect(tag).not.toContain('set -euo pipefail');
  });
});
