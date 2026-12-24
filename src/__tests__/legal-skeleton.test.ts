import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRESETS, type CliOptions } from '../cli/types.js';
import { COMPANY, fillCompanyFacts } from '../../templates/apps/web/src/lib/company.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

const { create } = await import('../cli/create.js');

/**
 * The privacy policy and terms every Next.js scaffold starts with. The app's
 * own tests (templates/apps/web/src/__tests__/legal*.test.ts*) cover how they
 * are read and shown, and keep passing once an owner fills the texts in. What
 * only holds for a fresh scaffold is here: the texts are a skeleton, and each
 * stack that has the pages has everything they need.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const template = (file: string) => readFileSync(join(TEMPLATES, file), 'utf8');

const DOCUMENTS = ['privacy', 'terms'] as const;

describe('the company facts', () => {
  // Apps scaffolded earlier hold the same file, filled in: a renamed key
  // breaks every text they copy from here.
  it('have these keys, all of them blank', () => {
    expect(COMPANY).toEqual({ name: '', id: '', street: '', postalCode: '', city: '', registerNumber: '' });
  });
});

describe.each(DOCUMENTS)('the skeleton of %s', (document) => {
  const source = template(`apps/web/content/legal/en/${document}.md`);
  const paragraphs = source.trim().split(/\n{2,}/);

  it('takes every fact about the company from company.ts', () => {
    for (const fact of ['name', 'id', 'address', 'registerNumber']) expect(source).toContain(`{{company.${fact}}}`);
    expect(fillCompanyFacts(source)).toContain(
      '[company name], company number [company number], [street], [postal code] [city], companies register entry [register number].',
    );
  });

  // Words outside brackets would go online as the owner's own statement.
  it('states nothing of its own: a paragraph is a heading, the company or a marker', () => {
    const stated = paragraphs.filter(
      (text) => !/^##? .+$/.test(text) && !/^\[[^[\]]+\]$/.test(text) && !text.startsWith('{{company.name}}, ') && text !== 'Last updated: [date]',
    );
    expect(stated).toEqual([]);
  });

  it('says under every section heading what belongs there', () => {
    const empty = paragraphs.filter((text, i) => text.startsWith('## ') && !/^[[{]/.test(paragraphs[i + 1] ?? ''));
    expect(paragraphs.filter((text) => text.startsWith('## ')).length).toBeGreaterThan(5);
    expect(empty).toEqual([]);
  });
});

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

const WITH_PAGES: Record<string, CliOptions> = {
  'a bare app': BARE,
  'an app with a login': { ...BARE, projectName: 'supabase-app', backend: 'supabase' },
  'a static site with its own name': {
    ...BARE,
    projectName: 'static-site',
    deployment: 'github-pages',
    locales: ['en', 'cs'],
    appName: 'star-atlas',
  },
  'the full preset': { ...PRESETS.fullstack, projectName: 'full', preset: 'fullstack' },
  'the preset without payments or a phone app': {
    ...PRESETS.fullstack,
    projectName: 'lean',
    preset: 'fullstack',
    mobile: 'none',
    payments: 'none',
    locales: ['en', 'cs'],
  },
};
const ASTRO: CliOptions = {
  ...BARE,
  projectName: 'astro-app',
  framework: 'astro',
  packages: { uiLib: false, emailLib: false, llmLib: false },
};

let cwd: string;

beforeAll(async () => {
  cwd = mkdtempSync(join(tmpdir(), 'backbone-legal-'));
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  for (const options of [...Object.values(WITH_PAGES), ASTRO]) await create(options);
}, 120_000);

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

describe.each(Object.entries(WITH_PAGES))('%s', (_name, options) => {
  const app = `apps/${options.appName ?? 'web'}`;
  const read = (file: string) => readFileSync(join(cwd, options.projectName, file), 'utf8');

  it('has both texts and both pages', () => {
    for (const document of DOCUMENTS) {
      expect(read(`${app}/content/legal/en/${document}.md`)).toBe(template(`apps/web/content/legal/en/${document}.md`));
      expect(read(`${app}/src/app/[locale]/legal/${document}/page.tsx`)).toContain(`readLegalText('${document}'`);
    }
    expect(read('package.json')).toContain('"marked": ');
  });

  it('links to them from every public page, by names its catalog has', () => {
    expect(read(`${app}/src/app/[locale]/layout.tsx`)).toContain('<LegalLinks />');
    const { legal } = JSON.parse(read(`${app}/messages/en.json`)) as { legal: Record<string, string> };
    expect(legal).toEqual({ label: 'Legal', privacy: 'Privacy policy', terms: 'Terms of service' });
  });

  // The static site reads them while it is built, and runs no server that could miss them.
  it('puts the texts into its standalone build, if it has one', () => {
    const traced = "outputFileTracingIncludes: { '/\\\\[locale\\\\]/legal/*': ['./content/legal/**/*.md'] },";
    const config = read(`${app}/next.config.ts`);
    expect(config.includes(traced)).toBe(config.includes("output: 'standalone'"));
    expect(config.includes("output: 'standalone'")).toBe(options.deployment !== 'github-pages');
  });

  it('tells its owner in the README where to fill them in', () => {
    const readme = read('README.md');
    expect(readme.match(/^## Legal pages$/gm)).toHaveLength(1);
    expect(readme).toContain('Have a lawyer review both texts.');
    for (const path of ['src/lib/company.ts', 'src/lib/legal.ts', 'content/legal/en/']) {
      expect(readme).toContain(`\`${app}/${path}\``);
      expect(existsSync(join(cwd, options.projectName, app, path)), path).toBe(true);
    }
  });
});

it('an Astro app, whose pages are its own, gets nothing of them', () => {
  const root = join(cwd, ASTRO.projectName);
  expect(existsSync(join(root, 'apps/web/content'))).toBe(false);
  expect(readFileSync(join(root, 'package.json'), 'utf8')).not.toContain('"marked"');
  expect(readFileSync(join(root, 'README.md'), 'utf8')).not.toContain('Legal pages');
});
