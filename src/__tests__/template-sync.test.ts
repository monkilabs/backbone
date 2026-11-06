import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guards the provenance half of the anti-drift setup (docs/template-sync.md):
 * the manifest that maps templates to tinybear sources, and the weekly workflow
 * that checks them. Neither can be exercised against tinybear here (it is a
 * private repo CI has no checkout of), so these pin their shape instead.
 */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

interface Mapping {
  template: string;
  source: string;
  notes?: string;
}
interface TemplateOnly {
  template: string;
  notes: string;
}
interface Manifest {
  upstream: { repo: string; lastSyncedCommit: string; lastSyncedDate: string };
  mappings: Mapping[];
  templateOnly?: TemplateOnly[];
}

const manifest = JSON.parse(
  readFileSync(join(REPO, 'templates/SYNC-MANIFEST.json'), 'utf8'),
) as Manifest;
const templateOnly = manifest.templateOnly ?? [];

/**
 * Folders where EVERY file must be mapped or declared template-only. These hold
 * the auth, billing and settings code generated apps inherit: until MON-695
 * only convex/_generated was mapped, so tinybear's October security fixes to
 * these files could never show up in the drift report.
 */
const FULLY_ACCOUNTED = ['templates/backend/convex', 'templates/backend/convex-nx', 'templates/packages/features/src/auth'];

function filesUnder(rel: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(REPO, rel), { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...filesUnder(child));
    else out.push(child);
  }
  return out;
}

/** A mapping covers its own path and, for a directory mapping, everything under it. */
const covers = (mapped: string, file: string) => file === mapped || file.startsWith(`${mapped}/`);

describe('templates/SYNC-MANIFEST.json', () => {
  it('maps only template paths that exist', () => {
    for (const { template } of [...manifest.mappings, ...templateOnly]) {
      expect(existsSync(join(REPO, template)), `${template} is in the manifest but not in the repo`).toBe(
        true,
      );
    }
  });

  it('lists each template once', () => {
    const paths = [...manifest.mappings, ...templateOnly].map((m) => m.template);
    const dupes = paths.filter((p, i) => paths.indexOf(p) !== i);
    expect(dupes, 'mapped twice, or both mapped and template-only').toEqual([]);
  });

  it('gives every mapping a source, and every template-only entry a reason', () => {
    for (const { template, source } of manifest.mappings) {
      expect(source, `${template} has no tinybear source`).toMatch(/\S/);
    }
    for (const { template, notes } of templateOnly) {
      expect(notes, `${template} is template-only without saying why`).toMatch(/\S/);
    }
  });

  it.each(FULLY_ACCOUNTED)('accounts for every file under %s', (folder) => {
    const accounted = [...manifest.mappings, ...templateOnly].map((m) => m.template);
    const unaccounted = filesUnder(folder).filter((file) => !accounted.some((m) => covers(m, file)));
    expect(
      unaccounted,
      'add a mapping (with notes on any divergence) or a templateOnly entry; see docs/template-sync.md',
    ).toEqual([]);
  });
});

describe('.github/workflows/template-drift.yml', () => {
  const workflow = readFileSync(join(REPO, '.github/workflows/template-drift.yml'), 'utf8');

  it('fails, rather than skips, when the tinybear token is missing', () => {
    // Before MON-695 a missing secret set an output the later steps were gated
    // on, so every scheduled run skipped the check and still ended green.
    expect(workflow).toMatch(/if \[ -z "\$TINYBEAR_REPO_TOKEN" \]; then[^]*?exit 1[^]*?fi/);
    expect(workflow).not.toContain('::notice::');
  });

  it('gates no step, so nothing can skip the check and leave the run green', () => {
    expect(workflow).not.toMatch(/^\s*if:/m);
  });

  it('runs the drift check against a full-history checkout', () => {
    // The script refuses a shallow clone (lastSyncedCommit unknown), so a
    // fetch-depth change would turn every run red for the wrong reason.
    expect(workflow).toContain('fetch-depth: 0');
    expect(workflow).toContain('node scripts/check-template-drift.mjs --tinybear tinybear-upstream');
  });
});
