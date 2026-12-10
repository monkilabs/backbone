import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from '../cli/create.js';
import { PRESETS, type CliOptions } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

/*
 * The Docker files a scaffold gets, read from a real scaffold: create() over
 * the real templates, as `backbone <name>` runs it. Only the Dokku target
 * writes a Dockerfile, so it alone may carry the docker Dependabot entry and
 * the .dockerignore; on any other target a docker entry fails every
 * scheduled Dependabot run.
 */

let cwd: string;
let scratch: string;
beforeEach(async () => {
  cwd = process.cwd();
  scratch = await mkdtemp(join(tmpdir(), 'backbone-docker-'));
  process.chdir(scratch);
});
afterEach(async () => {
  process.chdir(cwd);
  await rm(scratch, { recursive: true, force: true });
});

const scaffold = async (overrides: Partial<CliOptions>) => {
  const options: CliOptions = {
    ...structuredClone(PRESETS.fullstack),
    projectName: 'app',
    preset: 'fullstack',
    ...overrides,
  };
  await create(options);
  return join(scratch, 'app');
};

const dockerEntry = /^\s*- package-ecosystem: docker$/m;

describe('a scaffold\'s Docker files', () => {
  it.each(['vercel', 'netlify', 'cloudflare', 'none'] as const)(
    'on %s: no Dockerfile, so no docker Dependabot entry and no .dockerignore',
    async (deployment) => {
      const app = await scaffold({ deployment });

      expect(existsSync(join(app, 'apps/web/Dockerfile'))).toBe(false);
      expect(existsSync(join(app, 'Dockerfile'))).toBe(false);
      expect(existsSync(join(app, '.dockerignore'))).toBe(false);
      const dependabot = readFileSync(join(app, '.github/dependabot.yml'), 'utf8');
      expect(dependabot).not.toMatch(dockerEntry);
      expect(dependabot).toMatch(/^\s*- package-ecosystem: npm$/m);
      expect(dependabot).toMatch(/^\s*- package-ecosystem: github-actions$/m);
      expect(dependabot).not.toMatch(/# (>>>|<<<) /);
    },
    30_000,
  );

  it('on dokku: the Dockerfile, its docker Dependabot entry and the .dockerignore beside it', async () => {
    const app = await scaffold({ deployment: 'dokku' });

    expect(existsSync(join(app, 'apps/web/Dockerfile'))).toBe(true);
    const dependabot = readFileSync(join(app, '.github/dependabot.yml'), 'utf8');
    expect(dependabot).toMatch(/^\s*- package-ecosystem: docker\n\s+directory: \/apps\/web$/m);
    expect(dependabot).not.toMatch(/# (>>>|<<<) /);
    // Every entry's schedule placeholder is filled, the docker one included.
    expect(dependabot).not.toContain('{{');
    expect(dependabot.match(/cronjob: '0 6 \d+ \* \*'/g)).toHaveLength(3);
    const ignore = readFileSync(join(app, '.dockerignore'), 'utf8');
    expect(ignore).toMatch(/^\*\*\/node_modules$/m);
    expect(ignore).toMatch(/^\*\*\/\.env\*$/m);
  }, 30_000);
});
