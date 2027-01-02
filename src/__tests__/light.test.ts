import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { checkCommand } from '../cli/check.js';
import { LIGHT_USAGE, lightCommand } from '../cli/light.js';

// On the real file system: what this command writes comes from templates/.
let root: string;
let output: string;

const write = (file: string, content: string | object) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
};
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const files = () =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
    .sort();
const light = async (...argv: string[]) => {
  output = '';
  return lightCommand(argv, root);
};
const check = async (...argv: string[]) => {
  output = '';
  return checkCommand([root, ...argv]);
};

const WRITTEN = [
  '.github/dependabot.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/pin-check.yml',
  '.github/workflows/secret-scan.yml',
  '.infisical-scan.toml',
  'backbone.json',
];

/** What `npm create vite` and a first test leave behind. */
function writeSite(): void {
  write('package.json', {
    name: 'star-site',
    scripts: { lint: 'eslint .', test: 'vitest run', build: 'vite build' },
    dependencies: { react: '^19.0.0' },
    devDependencies: { vite: '^8.0.0', vitest: '^4.0.0' },
  });
  write('package-lock.json', {});
  write('tsconfig.json', {});
  write('playwright.config.ts', '');
  write('README.md', '# Star site');
  write('.gitignore', '.env\n');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'backbone-light-'));
  for (const method of ['log', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((text: string) => void (output += `${text}\n`));
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('backbone light', () => {
  it('brings a repo of one package to the required baseline', async () => {
    writeSite();
    const before = files();
    expect(await check()).toBe(1);

    expect(await light()).toBe(0);
    expect(files()).toEqual([...before, ...WRITTEN].sort());
    expect(output).toContain('Nothing required is missing.');
    for (const file of WRITTEN) expect(read(file), file).not.toMatch(/\{\{\w/);

    expect(await check()).toBe(0);
    expect(output).toContain('Layout: single-package (backbone.json)');
    expect(output).toMatch(/^Not applicable: monorepo-config, apps-dir, packages-dir, /m);
  });

  it('overwrites nothing, and a second run changes nothing', async () => {
    writeSite();
    write('.github/workflows/ci.yml', 'name: Mine');
    expect(await light()).toBe(0);
    expect(read('.github/workflows/ci.yml')).toBe('name: Mine');
    expect(output).toContain('  kept  .github/workflows/ci.yml');

    const first = files().map((file) => [file, read(file)]);
    expect(await light()).toBe(0);
    expect(output).not.toContain('wrote');
    expect(files().map((file) => [file, read(file)])).toEqual(first);
  });

  it('lists what a bare package still lacks', async () => {
    write('package.json', { scripts: { build: 'vite build' }, devDependencies: { vite: '^8.0.0' } });
    expect(await light()).toBe(0);
    for (const left of [
      'commit package-lock.json',
      'missing scripts: lint, test',
      'no Jest/Vitest config',
      'no *-e2e app or Playwright/Cypress config found',
      '.gitignore not found',
      'README.md missing or empty',
    ]) {
      expect(output).toContain(left);
    }
    expect(output).not.toMatch(/nx\.json|apps\/ missing|packages\/ missing/);
  });

  it('points at workflows that may run the same checks', async () => {
    writeSite();
    write('.github/workflows/check.yml', 'name: Check');
    await light();
    expect(output).toContain('Look at check.yml');
    // The second time ci.yml was there already, and somebody has looked.
    await light();
    expect(output).not.toContain('Look at check.yml');
  });

  it('asks for the layout in a backbone.json that says something else', async () => {
    writeSite();
    write('backbone.json', { profiles: ['web'] });
    await light();
    expect(read('backbone.json')).toBe('{"profiles":["web"]}');
    expect(output).toContain('Add "layout": "single-package" to backbone.json.');
  });

  it.each(['renovate.json', '.github/renovate.json', '.github/dependabot.yaml'])('leaves updates to %s', async (file) => {
    writeSite();
    write(file, {});
    await light();
    expect(files()).not.toContain('.github/dependabot.yml');
    expect(output).toContain(`  kept  ${file}`);
  });

  it('has Dependabot update a package in a folder of its own as well', async () => {
    writeSite();
    write('worker/package.json', { dependencies: { hono: '^4.0.0' } });
    await light();
    const { updates } = parse(read('.github/dependabot.yml')) as { updates: Array<Record<string, unknown>> };
    expect(updates[0]).toMatchObject({ 'package-ecosystem': 'npm', directories: ['/', '/worker'] });
    await check('--json');
    expect(JSON.parse(output).checks).toContainEqual(expect.objectContaining({ id: 'dependabot-coverage', status: 'pass' }));
  });

  it.each<[string, () => void, string]>([
    ['without a package.json', () => undefined, 'there is no package.json here'],
    ['with a broken package.json', () => write('package.json', '{'), 'package.json is not valid JSON'],
    ['with nx.json', () => write('nx.json', {}), 'this is a monorepo (nx.json)'],
    ['with workspaces', () => write('package.json', { workspaces: ['packages/*'] }), 'this is a monorepo (the workspaces /packages/*)'],
    ['on another package manager', () => write('pnpm-lock.yaml', ''), 'this repo has pnpm-lock.yaml'],
    ['with a broken backbone.json', () => write('backbone.json', '{'), 'backbone.json is not valid JSON'],
  ])('writes nothing in a repo %s', async (name, prepare, message) => {
    if (name !== 'without a package.json') write('package.json', {});
    prepare();
    const before = files();
    expect(await light()).toBe(1);
    expect(output).toContain(message);
    expect(files()).toEqual(before);
  });

  it('takes a folder, prints its help and refuses anything else', async () => {
    expect(await light('--help')).toBe(0);
    expect(output).toBe(`${LIGHT_USAGE}\n`);
    for (const argv of [['a', 'b'], ['--force'], ['missing']]) expect(await light(...argv), argv.join(' ')).toBe(1);

    const parent = root;
    root = join(parent, 'site');
    writeSite();
    root = parent;
    expect(await light('site')).toBe(0);
    expect(files()).toContain('site/backbone.json');
  });

  it('names every file it writes in its help', () => {
    for (const file of WRITTEN) expect(LIGHT_USAGE).toContain(file);
  });
});

describe('the workflow backbone light writes', () => {
  interface Workflow {
    on: { pull_request: { paths: string[] }; push: { branches: string[]; paths: string[] } };
    jobs: Record<string, { if: string; steps: Array<{ name: string; run?: string; if?: string }> }>;
  }
  const workflow = async (): Promise<Workflow> => {
    writeSite();
    await light();
    return parse(read('.github/workflows/ci.yml')) as Workflow;
  };

  it('runs the scripts the check requires, and the browser tests only where there are some', async () => {
    const { jobs } = await workflow();
    expect(Object.keys(jobs)).toEqual(['check']);
    const steps = jobs.check!.steps.filter(({ run }) => run);
    expect(steps.map(({ run }) => run)).toEqual([
      'npm ci',
      'npm run lint',
      'npm run typecheck --if-present',
      'npm test',
      'npm run build',
      'npx playwright install --with-deps chromium',
      'npx playwright test',
    ]);
    expect(steps.map((step) => step.if !== undefined)).toEqual([false, false, false, false, false, true, true]);
  });

  // `null == false` is true in a workflow expression, so `draft == false` alone
  // would let every push through: both halves name their event.
  it('runs for a pull request that is ready and for a commit pushed straight to main', async () => {
    const { on, jobs } = await workflow();
    expect(on.push.branches).toEqual(['main']);
    expect(on.push.paths).toEqual(on.pull_request.paths);

    const runs = (event: string, { draft = false, message = '' } = {}): boolean => {
      const expression = jobs.check!.if
        .replaceAll('github.event.head_commit.message', 'message')
        .replaceAll('github.event.pull_request.draft', 'draft')
        .replaceAll('github.event_name', 'event');
      const evaluate = new Function('event', 'draft', 'message', 'contains', 'startsWith', `return ${expression};`);
      return evaluate(event, draft, message, (text: string, part: string) => text.includes(part), (text: string, part: string) => text.startsWith(part)) as boolean;
    };
    expect(runs('pull_request')).toBe(true);
    expect(runs('pull_request', { draft: true })).toBe(false);
    expect(runs('push', { message: 'Fix the start page' })).toBe(true);
    expect(runs('push', { message: 'fix: the start page (#12)' })).toBe(false);
    expect(runs('push', { message: 'Merge pull request #12 from org/branch' })).toBe(false);
  });
});

describe('the single-package layout', () => {
  it('is refused where the repo is a monorepo after all', async () => {
    writeSite();
    write('backbone.json', { layout: 'single-package' });
    write('turbo.json', {});
    expect(await check()).toBe(1);
    expect(output).toContain('backbone.json says this repo is one package, but it has turbo.json. Delete `layout`.');
  });

  it('is refused when it is spelled wrong', async () => {
    writeSite();
    write('backbone.json', { layout: 'single' });
    expect(await check()).toBe(1);
    expect(output).toContain('`layout` is "single-package" or left out, got "single".');
  });

  it('is in the JSON report only when it is declared', async () => {
    writeSite();
    await check('--json');
    expect(JSON.parse(output)).not.toHaveProperty('layout');
    write('backbone.json', { layout: 'single-package' });
    await check('--json');
    expect(JSON.parse(output)).toMatchObject({ layout: 'single-package', passed: false });
  });

  it('is what a failing monorepo check points to', async () => {
    writeSite();
    await check();
    expect(output).toContain('One package on purpose? Write { "layout": "single-package" } into backbone.json');
  });

  it('makes an exception for a monorepo check one to delete', async () => {
    writeSite();
    write('backbone.json', { layout: 'single-package', exceptions: [{ check: 'apps-dir', reason: 'There is one app.' }] });
    await check('--app');
    expect(output).toContain("`apps-dir` doesn't apply here. Delete its exception.");
  });
});
