import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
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

/**
 * Every `path:` list that carries `.nx/cache`, as actions/cache reads it: one
 * entry per line, trimmed, blanks dropped. A text scan, like
 * scripts/verify-workflow-shells.mjs: there is no YAML parser here, and the
 * shape is unambiguous.
 */
function nxCachePaths(content: string): string[][] {
  const lines = content.split('\n');
  const lists: string[][] = [];
  lines.forEach((line, i) => {
    const key = line.match(/^(\s*)path:\s*(.*?)\s*$/);
    if (!key) return;
    const [, indent, value] = key;
    const entries: string[] = [];
    if (value !== '|') {
      entries.push(value);
    } else {
      for (const next of lines.slice(i + 1)) {
        if (next.trim() === '') continue;
        if (next.length - next.trimStart().length <= indent.length) break;
        entries.push(next.trim());
      }
    }
    if (entries.includes('.nx/cache')) lists.push(entries);
  });
  return lists;
}

describe('templates/ci Nx cache', () => {
  const setupCi = () => read('ci/actions/setup-ci/action.yml');
  const workflows = () =>
    readdirSync(join(TEMPLATES, 'ci/workflows'))
      .filter((f) => f.endsWith('.yml'))
      .map((f) => `ci/workflows/${f}`);

  // Without the index, every warm run prints "Unrecognized Cache Artifacts"
  // and misses every task whose outputs it has just restored.
  it('restores the task index together with the artifacts', () => {
    expect(nxCachePaths(setupCi())).toEqual([['.nx/cache', '.nx/workspace-data']]);
  });

  // actions/cache versions an entry by its path list: a save with any other
  // list writes an entry the restore never matches, and every run starts cold.
  it('saves exactly the path list it restores, wherever it saves', () => {
    const [restored] = nxCachePaths(setupCi());
    const saves = workflows().flatMap((wf) => nxCachePaths(read(wf)).map((paths) => ({ wf, paths })));
    expect(saves.length).toBeGreaterThan(0);
    for (const { wf, paths } of saves) {
      expect(paths, `${wf} saves an Nx path list the restore cannot match`).toEqual(restored);
    }
  });

  // The three steps only work as a set. Restoring `.nx/workspace-data` also
  // restores the previous run's project graph, whose stale import edges make
  // `nx affected` under-select without failing anything; and the index is named
  // for the runner's machine id, which rotates, so about half of all warm runs
  // miss every task unless the restored index is adopted under this one's name.
  it('never restores the index without discarding the graph and adopting the index', () => {
    const action = setupCi();
    const step = (name: string) => action.indexOf(`- name: ${name}`);
    const restore = step('Restore Nx cache');
    const discard = step('Discard the restored project graph');
    const adopt = step("Adopt the restored index under this runner's name");
    expect(restore).toBeGreaterThan(-1);
    expect(discard, 'the restored project graph is kept').toBeGreaterThan(restore);
    expect(adopt, 'the restored index is not adopted').toBeGreaterThan(restore);
    // An allow-list that keeps the index and its SQLite companions: clearing
    // the whole directory would throw the task-cache hits away with the graph.
    expect(action).toContain("! -name '*.db' ! -name '*.db-wal' ! -name '*.db-shm'");
  });

  // Nx 23 moves the cache under ~/.nx unless this is set, and actions/cache
  // only warns about a path that does not exist.
  it('pins the Nx cache into the checkout, then checks that Nx agrees', () => {
    const action = setupCi();
    const pin = action.indexOf('NX_CACHE_DIRECTORY=$GITHUB_WORKSPACE/.nx/cache');
    expect(pin).toBeGreaterThan(-1);
    expect(action.indexOf('- name: Verify Nx agrees where its cache lives')).toBeGreaterThan(pin);
  });

  // Both are machine-local state. A scaffold that ignores only the cache lets
  // `git add -A` commit the SQLite index and the project graph.
  it('ignores every Nx path CI carries', () => {
    const ignored = read('nx/_gitignore')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const covers = (path: string) =>
      ignored.some((l) => l.replace(/\/$/, '') === path || path.startsWith(l.replace(/\/?$/, '/')));
    for (const path of nxCachePaths(setupCi())[0]) {
      expect(covers(path), `${path} is not in the scaffold's .gitignore`).toBe(true);
    }
  });
});
