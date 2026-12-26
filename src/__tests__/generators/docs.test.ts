import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../../cli/types.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const DOCS_DIR = resolve(dirname(__filename), '../../../templates/docs');
const OUT_DIR = '/test-output';

const realFs = await vi.importActual<typeof import('node:fs')>('node:fs');
/** The files whose tests read the real text, as shipped. */
const SHIPPED = Object.fromEntries(
  [
    'README.md',
    'glossary.md',
    'quality-targets.md',
    'data-and-threats.md',
    'runbook.md',
    'manifest.yaml',
    'translation-style.md',
    'agent-instructions.md',
  ].map((file) => [
    join(DOCS_DIR, file),
    realFs.readFileSync(join(DOCS_DIR, file), 'utf8'),
  ]),
);

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-project',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'dokku',
    mobile: 'ionic',
    packages: { uiLib: true, emailLib: true, llmLib: true },
    payments: 'stripe',
    observability: 'none',
    preset: 'fullstack',
    ...overrides,
  };
}

function seed() {
  vol.fromJSON({
    [join(DOCS_DIR, 'HLD.md')]: '# {{projectName}} — High-Level Design',
    [join(DOCS_DIR, 'LLD.md')]: '# {{projectName}} — Low-Level Design',
    [join(DOCS_DIR, 'env-vars-management.md')]: '# Environment variables',
    [join(DOCS_DIR, 'architecture/README.md')]: '# Architecture docs',
    [join(DOCS_DIR, 'architecture/adr-0001-shared-nx-libraries.md')]: '# ADR-0001 for {{scope}}/features',
    ...SHIPPED,
    [join(OUT_DIR, '.keep')]: '',
  });
}

describe('generateDocs', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('writes the base docs with project-name interpolation', async () => {
    seed();
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions());

    const hld = vol.readFileSync(join(OUT_DIR, 'docs/HLD.md'), 'utf8') as string;
    expect(hld).toContain('# my-project — High-Level Design');
    expect(vol.existsSync(join(OUT_DIR, 'docs/LLD.md'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'docs/env-vars-management.md'))).toBe(true);
    expect(vol.existsSync(join(OUT_DIR, 'docs/README.md'))).toBe(true);
  });

  it('writes the architecture ADR only for the fullstack preset', async () => {
    seed();
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions());

    const adr = vol.readFileSync(
      join(OUT_DIR, 'docs/architecture/adr-0001-shared-nx-libraries.md'),
      'utf8',
    ) as string;
    expect(adr).toContain('@my-project/features');

    vol.reset();
    seed();
    await generateDocs('my-project', OUT_DIR, makeOptions({ preset: undefined }));
    expect(vol.existsSync(join(OUT_DIR, 'docs/architecture'))).toBe(false);
    expect(vol.existsSync(join(OUT_DIR, 'docs/HLD.md'))).toBe(true);
  });

  const doc = (file: string) => vol.readFileSync(join(OUT_DIR, 'docs', file), 'utf8') as string;

  it('indexes every document it writes, and nothing it does not', async () => {
    for (const preset of ['fullstack', undefined] as const) {
      vol.reset();
      seed();
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await generateDocs('my-project', OUT_DIR, makeOptions({ preset }));
      const linked = [...doc('README.md').matchAll(/^\| \[[^\]]+\]\(([^)]+)\)/gm)].map((m) => m[1].replace(/\/$/, ''));
      const written = vol.readdirSync(join(OUT_DIR, 'docs')).map(String).filter((file) => file !== 'README.md');
      expect(linked.sort(), String(preset)).toEqual(written.sort());
    }
  });

  it('says in the runbook how this deployment is undone', async () => {
    const runbook = async (overrides: Partial<CliOptions>) => {
      vol.reset();
      seed();
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await generateDocs('my-project', OUT_DIR, makeOptions(overrides));
      expect(doc('runbook.md')).not.toMatch(/\{\{|<!--/);
      return doc('runbook.md');
    };
    const seam = await runbook({});
    expect(seam).toContain('rollback-production-web.yml');
    expect(seam).toContain('Convex functions and the data they changed stay as they are');
    const hosted = await runbook({ deployment: 'vercel' });
    expect(hosted).not.toContain('rollback-production-web.yml');
    expect(hosted).toContain("host's dashboard");
    expect(await runbook({ deployment: 'none' })).toContain('No workflow deploys the web app yet.');
  });

  it('writes the manifest at the root, and points agents at `backbone unit`', async () => {
    seed();
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions());
    const [version] = /^manifesto: "\d+\.\d+"$/m.exec(vol.readFileSync(join(OUT_DIR, 'manifest.yaml'), 'utf8') as string) ?? [];
    expect(version).toBeDefined();
    // `backbone check --fix-commands` tells an older repo to write the same one.
    const { FIX_INSTRUCTIONS } = await import('../../cli/check/fix-instructions.js');
    expect(FIX_INSTRUCTIONS.manifest).toContain(`\n${version}\n`);
    expect(vol.readFileSync(join(OUT_DIR, 'CLAUDE.md'), 'utf8')).toContain('npx @monkilabs/backbone unit <path>');
  });

  describe('translation style', () => {
    const style = () => vol.readFileSync(join(OUT_DIR, 'docs/translation-style.md'), 'utf8') as string;

    it('gives a one-language app a register map with its one row, and no sync section', async () => {
      seed();
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await generateDocs('my-project', OUT_DIR, makeOptions());
      expect(style()).toContain('How my-project addresses its readers');
      expect(style()).toContain(
        '| Language | _Audience 1_ | _Audience 2_ |\n|---|---|---|\n| en | _formal or informal_ | _formal or informal_ |\n\n',
      );
      expect(style()).not.toContain('translations.yml');
      expect(style()).not.toContain('tolgee');
      expect(style()).not.toMatch(/\{\{|<!--/);
    });

    it('gives a multi-language app a row per language and the check and sync section', async () => {
      seed();
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await generateDocs('my-project', OUT_DIR, makeOptions({ locales: ['cs', 'en'] }));
      expect(style()).toContain(
        '|---|---|---|\n| cs | _formal or informal_ | _formal or informal_ |\n| en | _formal or informal_ | _formal or informal_ |\n\n',
      );
      expect(style()).toContain('`translations.yml` fails a pull request');
      expect(style()).toContain('[Tolgee runbook](../scripts/tolgee/README.md)');
      expect(style()).not.toMatch(/\{\{|<!--/);
    });

    it('points the agent instructions at the style guide', async () => {
      seed();
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await generateDocs('my-project', OUT_DIR, makeOptions());
      const agents = vol.readFileSync(join(OUT_DIR, 'CLAUDE.md'), 'utf8') as string;
      expect(agents).toContain('[docs/translation-style.md](docs/translation-style.md)');
    });

    it('fails visibly when the style template lost its register-map placeholder', async () => {
      seed();
      vol.writeFileSync(join(DOCS_DIR, 'translation-style.md'), '# Translation style\n');
      const { generateDocs } = await import('../../cli/generators/docs.js');
      await expect(generateDocs('my-project', OUT_DIR, makeOptions())).rejects.toThrow(/registerMapRows/);
    });
  });

  it('throws when the docs template directory is missing', async () => {
    vol.fromJSON({ [join(OUT_DIR, '.keep')]: '' });
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await expect(generateDocs('my-project', OUT_DIR, makeOptions())).rejects.toThrow(
      /template directory not found/,
    );
  });
});

describe('selectDocBlocks', () => {
  beforeEach(() => {
    vol.reset();
  });

  const template = [
    'shared',
    '<!-- >>> dokku-seam -->',
    'the staging/production seam',
    '<!-- >>> convex -->',
    'seam and convex',
    '<!-- <<< convex -->',
    '<!-- <<< dokku-seam -->',
    '<!-- >>> dokku-push -->',
    'git push to dokku',
    '<!-- <<< dokku-push -->',
    '<!-- >>> hosted -->',
    'vercel or netlify',
    '<!-- <<< hosted -->',
    '<!-- >>> no-deploy -->',
    'no web deploy',
    '<!-- <<< no-deploy -->',
    '<!-- >>> mobile -->',
    'with the mobile app',
    '<!-- >>> rich-ci -->',
    'mobile-build.yml',
    '<!-- <<< rich-ci -->',
    '<!-- >>> simple-ci -->',
    'no mobile workflow',
    '<!-- <<< simple-ci -->',
    '<!-- <<< mobile -->',
    'end',
  ].join('\n');

  it('keeps the blocks that apply, without their markers', async () => {
    const { selectDocBlocks } = await import('../../cli/generators/docs.js');
    expect(selectDocBlocks(template, makeOptions({ deployment: 'dokku', backend: 'convex', mobile: 'ionic' }))).toBe(
      'shared\nthe staging/production seam\nseam and convex\nwith the mobile app\nmobile-build.yml\nend',
    );
  });

  it('drops the blocks that do not, and a block inside a dropped one', async () => {
    const { selectDocBlocks } = await import('../../cli/generators/docs.js');
    expect(selectDocBlocks(template, makeOptions({ deployment: 'vercel', backend: 'convex', mobile: 'none' }))).toBe(
      'shared\nvercel or netlify\nend',
    );
    expect(selectDocBlocks(template, makeOptions({ deployment: 'dokku', backend: 'supabase', mobile: 'none' }))).toBe(
      'shared\nthe staging/production seam\nend',
    );
    expect(selectDocBlocks(template, makeOptions({ deployment: 'cloudflare', mobile: 'none' }))).toBe(
      'shared\nno web deploy\nend',
    );
  });

  // Off the Playwright path the generator writes one deploy.yml, which on
  // Dokku pushes the code, and no mobile-build.yml: the guide must not send
  // the reader to the seam's workflows and actions.
  it('treats a Cypress scaffold as the simple path, on Dokku and with the mobile app', async () => {
    const { selectDocBlocks } = await import('../../cli/generators/docs.js');
    expect(selectDocBlocks(template, makeOptions({ testing: 'cypress', deployment: 'dokku', mobile: 'ionic' }))).toBe(
      'shared\ngit push to dokku\nwith the mobile app\nno mobile workflow\nend',
    );
    expect(selectDocBlocks(template, makeOptions({ testing: 'cypress', deployment: 'vercel', mobile: 'ionic' }))).toBe(
      'shared\nvercel or netlify\nwith the mobile app\nno mobile workflow\nend',
    );
  });

  // Left in, a marker the generator does not know ships text meant for
  // another stack, so it fails the scaffold instead.
  it.each([
    ['an unknown block', '<!-- >>> vercel -->\nx\n<!-- <<< vercel -->', /unknown block "vercel"/],
    ['an unclosed block', '<!-- >>> hosted -->\nx', /unclosed block "hosted"/],
    ['a close with no open', 'x\n<!-- <<< hosted -->', /closes no open block/],
    ['crossed blocks', '<!-- >>> hosted -->\n<!-- >>> convex -->\n<!-- <<< hosted -->\n<!-- <<< convex -->', /closes no open block/],
    ['an indented marker', '  <!-- >>> hosted -->\nx\n<!-- <<< hosted -->', /malformed block marker "<!-- >>> hosted -->"/],
    ['a marker without its first space', '<!-- >>>hosted -->\nx\n<!-- <<< hosted -->', /malformed block marker/],
    ['a marker without its last space', '<!-- >>> hosted-->\nx\n<!-- <<< hosted -->', /malformed block marker/],
    ['a marker with text after it', '<!-- >>> hosted --> note\nx\n<!-- <<< hosted -->', /malformed block marker/],
    ['a closing marker written off', '<!-- >>> hosted -->\nx\n<!--<<< hosted -->', /malformed block marker/],
  ])('throws on %s', async (_, content, error) => {
    const { selectDocBlocks } = await import('../../cli/generators/docs.js');
    expect(() => selectDocBlocks(content, makeOptions())).toThrow(error);
  });

  it('reads markers in a CRLF file and keeps its line endings', async () => {
    const { selectDocBlocks } = await import('../../cli/generators/docs.js');
    const crlf = template.replaceAll('\n', '\r\n');
    expect(selectDocBlocks(crlf, makeOptions({ deployment: 'vercel', backend: 'convex', mobile: 'none' }))).toBe(
      'shared\r\nvercel or netlify\r\nend',
    );
  });

  it('applies to every docs template the generator writes', async () => {
    vol.fromJSON({
      [join(DOCS_DIR, 'HLD.md')]: '# HLD',
      [join(DOCS_DIR, 'LLD.md')]: '# LLD',
      [join(DOCS_DIR, 'env-vars-management.md')]: template,
      ...SHIPPED,
      [join(OUT_DIR, '.keep')]: '',
    });
    const { generateDocs } = await import('../../cli/generators/docs.js');
    await generateDocs('my-project', OUT_DIR, makeOptions({ deployment: 'netlify', preset: undefined }));

    const guide = vol.readFileSync(join(OUT_DIR, 'docs/env-vars-management.md'), 'utf8') as string;
    expect(guide).toBe('shared\nvercel or netlify\nwith the mobile app\nmobile-build.yml\nend');
  });
});
