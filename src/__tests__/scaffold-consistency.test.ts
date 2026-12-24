import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { appNameProblem, PRESETS, type CliOptions } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

const { create } = await import('../cli/create.js');
const { runChecks } = await import('../cli/check.js');

/**
 * A scaffold is written by a dozen generators that never read each other, so
 * its documents and workflows can name a tool nobody chose, a file nobody
 * wrote, or the web app by a name it does not have. The first person and the
 * first agent in the new repository believe them. This scaffolds whole
 * projects and holds each one to itself.
 */
const BARE: CliOptions = {
  projectName: 'bare',
  monorepo: 'nx',
  framework: 'nextjs',
  backend: 'none',
  cms: 'none',
  testing: 'playwright',
  deployment: 'none',
  mobile: 'none',
  packages: { uiLib: true, emailLib: false, llmLib: false },
  payments: 'none',
  observability: 'none',
};
const FULL: CliOptions = { ...PRESETS.fullstack, projectName: 'full', preset: 'fullstack' };

const VARIANTS: Record<string, CliOptions> = {
  'static site': { ...BARE, projectName: 'static-site', deployment: 'github-pages', locales: ['en', 'cs'], appName: 'star-atlas' },
  'bare': BARE,
  'bare on Vercel': { ...BARE, projectName: 'bare-vercel', deployment: 'vercel' },
  'bare on Dokku': { ...BARE, projectName: 'bare-dokku', deployment: 'dokku' },
  'bare with an Expo app': { ...BARE, projectName: 'bare-expo', mobile: 'expo' },
  'bare with a phone app': { ...BARE, projectName: 'bare-ionic', mobile: 'ionic' },
  'Drizzle': { ...BARE, projectName: 'drizzle-app', backend: 'drizzle' },
  'Prisma on Netlify': { ...BARE, projectName: 'prisma-app', backend: 'prisma', deployment: 'netlify' },
  'Supabase on Dokku': { ...BARE, projectName: 'supabase-app', backend: 'supabase', deployment: 'dokku', appName: 'portal' },
  'Supabase with Cypress': { ...BARE, projectName: 'cypress-app', backend: 'supabase', testing: 'cypress' },
  'full preset': FULL,
  'full preset, renamed, in two languages': { ...FULL, projectName: 'full-renamed', appName: 'studio', locales: ['en', 'cs'] },
};

/** What a document may name only when the scaffold holds it. */
const TOOLS: [name: string, pattern: RegExp, chosen: (o: CliOptions) => boolean][] = [
  ['Convex', /\bconvex\b/i, (o) => o.backend === 'convex'],
  ['Supabase', /\bsupabase\b/i, (o) => o.backend === 'supabase'],
  ['Prisma', /\bprisma\b/i, (o) => o.backend === 'prisma'],
  ['Drizzle', /\bdrizzle\b/i, (o) => o.backend === 'drizzle'],
  ['Stripe', /\bstripe\b/i, (o) => o.payments === 'stripe'],
  ['Sentry', /\bsentry\b/i, (o) => o.observability === 'sentry'],
  ['Resend', /\bresend\b/i, (o) => o.packages.emailLib],
  ['Ionic', /\b(ionic|capacitor)\b/i, (o) => o.mobile === 'ionic'],
  ['Expo', /\bexpo\b/i, (o) => o.mobile === 'expo'],
  ['Dokku', /\bdokku\b/i, (o) => o.deployment === 'dokku'],
  ['Vercel', /\bvercel\b/i, (o) => o.deployment === 'vercel'],
  ['Netlify', /\bnetlify\b/i, (o) => o.deployment === 'netlify'],
  // Cloudflare Access can stand in front of a Dokku server's SSH port.
  ['Cloudflare', /\bcloudflare\b/i, (o) => o.deployment === 'cloudflare' || o.deployment === 'dokku'],
  ['GitHub Pages', /\bgithub pages\b/i, (o) => o.deployment === 'github-pages'],
  ['Playwright', /\bplaywright\b/i, (o) => o.testing === 'playwright'],
  ['Cypress', /\bcypress\b/i, (o) => o.testing === 'cypress'],
  ['Tolgee', /\btolgee\b/i, (o) => (o.locales?.length ?? 1) > 1],
];

let cwd: string;

beforeAll(async () => {
  cwd = mkdtempSync(join(tmpdir(), 'backbone-consistency-'));
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  for (const options of Object.values(VARIANTS)) await create(options);
}, 180_000);

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

function walk(dir: string, rel = ''): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = posix.join(rel, entry.name);
    return entry.isDirectory() ? walk(dir, child) : [child];
  });
}

describe.each(Object.entries(VARIANTS))('a scaffold: %s', (_name, options) => {
  const root = () => join(cwd, options.projectName);
  const read = (rel: string) => readFileSync(join(root(), rel), 'utf8');
  const files = () => walk(root());
  const documents = () => files().filter((file) => file === 'README.md' || /^docs\/.*\.md$/.test(file));
  /** `file:line: text` of every line that `find` matches. */
  const lines = (where: string[], find: (line: string, file: string) => boolean) =>
    where.flatMap((file) => read(file).split('\n').flatMap((line, i) => (find(line, file) ? [`${file}:${i + 1}: ${line.trim()}`] : [])));
  const projects = () =>
    new Map(
      files()
        .filter((file) => file.endsWith('project.json'))
        .map((file) => JSON.parse(read(file)) as { name: string; targets: Record<string, unknown> })
        .map((project) => [project.name, Object.keys(project.targets)]),
    );

  it('names no tool in its documents that nobody chose', () => {
    for (const [tool, pattern, chosen] of TOOLS) {
      if (!chosen(options)) expect(lines(documents(), (line) => pattern.test(line)), tool).toEqual([]);
    }
  });

  it('links, in its documents, only to files it holds', () => {
    const broken = documents().flatMap((file) =>
      [...read(file).matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)/g)]
        .filter(([, link]) => !existsSync(join(root(), dirname(file), link)))
        .map(([, link]) => `${file}: ${link}`),
    );
    expect(broken).toEqual([]);
  });

  it('names only workflows it holds', () => {
    const missing = documents().flatMap((file) =>
      [...read(file).matchAll(/`([\w-]+\.yml)`/g)]
        .filter(([, workflow]) => !existsSync(join(root(), '.github/workflows', workflow)) && !existsSync(join(root(), '.github', workflow)))
        .map(([, workflow]) => `${file}: ${workflow}`),
    );
    expect(missing).toEqual([]);
  });

  it('runs, in documents, scripts and workflows, only Nx targets it has', () => {
    const known = projects();
    const wrong = [...documents(), ...files().filter((file) => /^(\.github|scripts)\//.test(file))].flatMap((file) =>
      [...read(file).matchAll(/\bnx run ([a-z][\w-]*):([a-z][\w:-]*)|\bnx (build|serve|lint|test|typecheck|coverage|e2e) ([a-z][\w-]*)/g)]
        .map(([command, project, target, shortTarget, shortProject]) => [command, project ?? shortProject, target ?? shortTarget] as const)
        // `e2e:ci` is the target e2e in its configuration ci; `build:storybook` is a name.
        .filter(([, project, target]) => !known.get(project)?.some((name) => target === name || target.startsWith(`${name}:`)))
        .map(([command]) => `${file}: ${command}`),
    );
    expect(wrong).toEqual([]);
  });

  it('names only folders in apps/ and packages/ that it holds', () => {
    // Comments may give an example, and the lint config's exemptions cover
    // folders that come later.
    const wrong = files()
      .filter((file) => /^(\.github|scripts)\/.*(?<!\.md)$|(^|\/)(project|package|tsconfig[\w.]*|coverage-baseline)\.json$|(?<!eslint\.)config\.[cm]?[jt]s$|Dockerfile$|^README\.md$/.test(file))
      .flatMap((file) =>
        read(file)
          .split('\n')
          .filter((line) => !/^\s*(#|\/\/|\*|\/\*)/.test(line))
          .flatMap((line) => [...line.matchAll(/(?<![\w@./-])((?:apps|packages)\/[a-z][\w-]*)(?=\/|['"`\s:]|$)/g)])
          .filter(([, folder]) => !existsSync(join(root(), folder)))
          .map(([, folder]) => `${file}: ${folder}`),
      );
    expect(wrong).toEqual([]);
  });

  it('calls the web app by its name', () => {
    const name = options.appName ?? 'web';
    expect(existsSync(join(root(), 'apps', name, 'project.json'))).toBe(true);
    expect(projects().has(name)).toBe(true);
    if (options.testing === 'playwright') {
      expect((JSON.parse(read(`apps/${name}-e2e/project.json`)) as { implicitDependencies: string[] }).implicitDependencies).toEqual([name]);
    }
    if (name === 'web') return;
    expect(existsSync(join(root(), 'apps/web'))).toBe(false);
    expect(lines(files(), (line) => /\bapps\/web\b|\bweb-e2e\b|--project=web\b|\bnx (?:run )?(?:\w+ )?web\b/.test(line))).toEqual([]);
  });

  it('is behind on no version, and has a dependabot.yml that updates all of it, by the rules of `backbone check`', async () => {
    const { results } = await runChecks(root());
    const checks = results.filter(({ id }) => /^(version|dependabot)-/.test(id));
    expect(checks.filter(({ passed }) => !passed)).toEqual([]);
    expect(checks.find(({ id }) => id === 'version-next')).not.toHaveProperty('notApplicable');
  });

  it("writes no value a secret scan takes for a real one", () => {
    // The scan runs on every pull request of the new repository, from the first.
    expect(lines(files(), (line) => /\b(tgp(ak|at)_[a-z0-9]{16,}|sk_live_\w{8,}|re_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|ghp_\w{20,})/.test(line))).toEqual([]);
  });
});

describe('the static site', () => {
  const root = () => join(cwd, 'static-site');
  const read = (rel: string) => readFileSync(join(root(), rel), 'utf8');

  it('is exported to files, and holds nothing that needs a server', () => {
    expect(read('apps/star-atlas/next.config.ts')).toContain("output: 'export'");
    expect(read('apps/star-atlas/src/i18n/routing.ts')).toContain("localePrefix: 'always'");
    for (const file of ['src/proxy.ts', 'src/security-headers.ts', 'src/app/AuthNav.tsx', 'src/app/layout.tsx', 'Dockerfile']) {
      expect(existsSync(join(root(), 'apps/star-atlas', file)), file).toBe(false);
    }
    const packages = JSON.parse(read('package.json')) as { scripts: object; dependencies: object };
    expect(packages.scripts).not.toHaveProperty(['verify:security-headers']);
    for (const unused of ['stripe', 'react-hook-form', 'convex']) expect(packages.dependencies).not.toHaveProperty([unused]);
  });

  it('is published by deploy.yml from the folder the build writes, under the path Pages gives', () => {
    const workflow = read('.github/workflows/deploy.yml');
    expect(workflow).toContain('path: apps/star-atlas/out');
    expect(workflow).toContain('NEXT_PUBLIC_BASE_PATH: ${{ steps.pages.outputs.base_path }}');
    expect(read('apps/star-atlas/next.config.ts')).toContain("process.env['NEXT_PUBLIC_BASE_PATH']");
    const { targets } = JSON.parse(read('apps/star-atlas/project.json')) as { targets: { build: { outputs: string[] } } };
    expect(targets.build.outputs).toContain('{projectRoot}/out');
  });

  it('is tested in the browser as the files that go online', () => {
    expect(read('apps/star-atlas-e2e/playwright.config.ts')).toContain('node ../../scripts/serve-static.mjs out 4200');
    expect(existsSync(join(root(), 'scripts/serve-static.mjs'))).toBe(true);
  });

  it.each([
    ['--backend none', { backend: 'supabase' }],
    ['--payments none', { payments: 'stripe' }],
    ['--observability none', { observability: 'sentry' }],
    ['--monorepo nx', { monorepo: 'turborepo' }],
    ['--framework nextjs', { framework: 'astro', packages: { uiLib: false, emailLib: false, llmLib: false } }],
  ] satisfies [string, Partial<CliOptions>][])('is refused without %s, by name', async (flag, overrides) => {
    await expect(create({ ...BARE, projectName: 'refused', deployment: 'github-pages', ...overrides })).rejects.toThrow(`Add ${flag},`);
    expect(existsSync(join(cwd, 'refused'))).toBe(false);
  });
});

describe("the web app's name", () => {
  it.each(['universe', 'star-atlas', 'web', 'app2'])('can be %s', (name) => {
    expect(appNameProblem(name)).toBeNull();
  });

  it.each(['Universe', '2nd', 'star_atlas', 'star--atlas', '-web', 'web/app', '', 'site-e2e', 'mobile', 'ui', 'convex'])('cannot be "%s"', async (name) => {
    expect(appNameProblem(name)).not.toBeNull();
    await expect(create({ ...BARE, projectName: 'refused', appName: name })).rejects.toThrow('Invalid app name');
  });

  it('is no name of another project, whatever the scaffold holds', () => {
    for (const { projectName, appName } of Object.values(VARIANTS)) {
      const root = join(cwd, projectName);
      const names = walk(root)
        .filter((file) => file.endsWith('project.json'))
        .map((file) => (JSON.parse(readFileSync(join(root, file), 'utf8')) as { name: string }).name)
        // A database's own project carries the scaffold's name.
        .filter((name) => name !== (appName ?? 'web') && !name.startsWith(`${projectName}-`));
      for (const name of names) expect(appNameProblem(name), name).not.toBeNull();
    }
  });
});
