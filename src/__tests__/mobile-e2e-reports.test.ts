import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * CI uploads the e2e target's output when the job fails. Playwright's default
 * report and results folders sat outside it, so the upload came back empty.
 */

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/apps/mobile-e2e');
const config = readFileSync(join(APP, 'playwright.config.ts'), 'utf8');
const project = JSON.parse(readFileSync(join(APP, 'project.json'), 'utf8')) as {
  targets: { e2e: { outputs: string[] } };
};

/** A path in the config, relative to apps/mobile-e2e, as a workspace path. */
const fromWorkspace = (relative: string) => posix.normalize(posix.join('apps/mobile-e2e', relative));

describe('mobile-e2e reports', () => {
  const output = project.targets.e2e.outputs[0]!.replace('{workspaceRoot}/', '');

  it.each([
    ['the HTML report', /REPORT_DIR = '([^']+)'/],
    ['the test results', /RESULTS_DIR = '([^']+)'/],
  ])('writes %s inside the e2e target output CI uploads', (_what, pattern) => {
    const relative = config.match(pattern)?.[1];

    expect(relative).toBeDefined();
    expect(fromWorkspace(relative!).startsWith(`${output}/`)).toBe(true);
  });

  it('uses those folders in CI and locally', () => {
    expect(config.match(/outputFolder: REPORT_DIR/g)).toHaveLength(2);
    expect(config).toContain('outputDir: RESULTS_DIR');
  });
});
