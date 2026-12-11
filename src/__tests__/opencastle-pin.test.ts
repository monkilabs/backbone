import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create } from '../cli/create.js';
import { PRESETS, type CliOptions } from '../cli/types.js';
import { TEMPLATE_VERSIONS } from '../cli/versions.js';

const success = vi.fn();
vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: (message: string) => success(message), warn: () => undefined },
}));

/*
 * A scaffold pins OpenCastle and every reference it writes runs that pinned
 * copy. With `npx opencastle@latest`, or no pin at all, two people's syncs
 * use different releases and rewrite each other's generated files.
 */
let cwd: string;
let scratch: string;
beforeEach(async () => {
  success.mockClear();
  cwd = process.cwd();
  scratch = await mkdtemp(join(tmpdir(), 'backbone-opencastle-'));
  process.chdir(scratch);
});
afterEach(async () => {
  process.chdir(cwd);
  await rm(scratch, { recursive: true, force: true });
});

const scaffold = async (overrides: Partial<CliOptions> = {}) => {
  await create({ ...structuredClone(PRESETS.fullstack), projectName: 'app', preset: 'fullstack', ...overrides });
  return join(scratch, 'app');
};

/** Every line of a generated text file that runs or names the opencastle CLI. */
function opencastleCommands(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : opencastleCommands(dir, path);
    const text = readFileSync(join(dir, path), 'utf8');
    return text
      .split('\n')
      // `.opencastle/` is the folder it writes, not a command.
      .filter((line) => /(?<![./\w-])opencastle\b(?!\/)/.test(line) && !path.endsWith('package.json'))
      .map((line) => `${path}: ${line.trim()}`);
  });
}

describe('the OpenCastle pin', () => {
  it.each([
    ['Next.js', {}],
    [
      'Astro',
      {
        preset: undefined, framework: 'astro', backend: 'supabase', mobile: 'none', testing: 'none',
        packages: { uiLib: false, emailLib: false, llmLib: false },
      },
    ],
  ] as const)('is an exact devDependency of an Nx + %s scaffold', async (_, overrides) => {
    const app = await scaffold(overrides as Partial<CliOptions>);
    const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    expect(pkg.devDependencies.opencastle).toBe(TEMPLATE_VERSIONS.opencastle);
    expect(pkg.devDependencies.opencastle).toMatch(/^\d+\.\d+\.\d+$/);
  }, 30_000);

  it('is what every generated reference and the next steps run', async () => {
    const app = await scaffold();
    const commands = opencastleCommands(app);

    expect(commands.length).toBeGreaterThan(0);
    for (const line of commands) {
      expect(line).not.toMatch(/opencastle@/);
      expect(line.replaceAll('npx --no opencastle', ''), line).not.toMatch(/\bopencastle (init|sync|promote)\b/);
    }
    expect(success).toHaveBeenCalledTimes(1);
    expect(success.mock.calls[0][0]).toContain('npx --no opencastle init');
    expect(success.mock.calls[0][0]).not.toMatch(/run `opencastle/);
  }, 30_000);
});
