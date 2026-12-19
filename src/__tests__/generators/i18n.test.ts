import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve, relative } from 'node:path';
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

const realFs = await vi.importActual<typeof import('node:fs')>('node:fs');

const TEMPLATES_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../templates');
const TOLGEE_DIR = join(TEMPLATES_ROOT, 'i18n', 'tolgee');
const OUT_DIR = '/test-output';

/** Every file of templates/i18n/tolgee, read from disk, so the rewrites run against the real template. */
function realTolgeeTemplate(): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of realFs.readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files[path] = realFs.readFileSync(path, 'utf8');
    }
  };
  walk(TOLGEE_DIR);
  return files;
}

const real = (path: string) => realFs.readFileSync(join(TEMPLATES_ROOT, path), 'utf8');

const EN_JSON = '{\n  "home": {\n    "title": "Hello {name}"\n  }\n}\n';

function seed(overrides: Record<string, string> = {}): void {
  vol.fromJSON({
    ...realTolgeeTemplate(),
    [`${OUT_DIR}/package.json`]: JSON.stringify({ name: 'my-app', devDependencies: { tsx: '^4.0.0' } }, null, 2),
    [`${OUT_DIR}/apps/web/messages/en.json`]: EN_JSON,
    [`${OUT_DIR}/apps/web/src/i18n/routing.ts`]: real('apps/web/src/i18n/routing.ts'),
    [`${OUT_DIR}/apps/web/project.json`]: real('apps/web/project.json'),
    ...overrides,
  });
}

function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    projectName: 'my-app',
    monorepo: 'nx',
    framework: 'nextjs',
    backend: 'convex',
    cms: 'none',
    testing: 'playwright',
    deployment: 'dokku',
    mobile: 'none',
    packages: { uiLib: true, emailLib: true, llmLib: false },
    payments: 'none',
    observability: 'none',
    locales: ['en', 'cs'],
    ...overrides,
  };
}

const read = (path: string) => vol.readFileSync(join(OUT_DIR, path), 'utf8') as string;

describe('generateI18n', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('starts every added catalog as a byte copy of en.json, so each has every key', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions({ locales: ['en', 'cs', 'pt-BR'] }));
    expect(read('apps/web/messages/cs.json')).toBe(EN_JSON);
    expect(read('apps/web/messages/pt-BR.json')).toBe(EN_JSON);
    expect(read('apps/web/messages/en.json')).toBe(EN_JSON);
    expect((vol.readdirSync(join(OUT_DIR, 'apps/web/messages')) as string[]).sort()).toEqual([
      'cs.json',
      'en.json',
      'pt-BR.json',
    ]);
  });

  it('routes every locale, the first one as the default', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions({ locales: ['cs', 'en'] }));
    const routing = read('apps/web/src/i18n/routing.ts');
    expect(routing).toContain("  locales: ['cs', 'en'],");
    expect(routing).toContain("  defaultLocale: 'cs',");
    expect(routing).toContain("  localePrefix: 'as-needed',");
  });

  it('copies the Tolgee scripts and their tests, interpolated, with no server baked in', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions());
    const written = Object.keys(vol.toJSON(join(OUT_DIR, 'scripts', 'tolgee')))
      .map((path) => relative(join(OUT_DIR, 'scripts', 'tolgee'), path))
      .sort();
    const template = Object.keys(realTolgeeTemplate())
      .map((path) => relative(TOLGEE_DIR, path))
      .sort();
    expect(written).toEqual(template);
    expect(written).toEqual(expect.arrayContaining(['push.ts', 'pull.ts', '__tests__/run-push.test.ts', 'project.json']));
    const client = read('scripts/tolgee/client.ts');
    expect(client).toContain("'my-app-i18n-sync/1.0'");
    expect(client).not.toContain('{{');
    // The server comes from TOLGEE_URL: the only URLs are the product's site,
    // a placeholder for the reader's server, and in the tests reserved names
    // (.test, RFC 6761), loopback and the documentation range 192.0.2.0/24.
    const allowed = (host: string) => {
      const name = host.replace(/:\d+$/, '');
      return (
        ['tolgee.io', '<your', 'localhost', '127.0.0.1', '[::1]'].includes(name) ||
        name.endsWith('.example.test') ||
        name.startsWith('192.0.2.')
      );
    };
    const urls = new Set<string>();
    for (const [path, content] of Object.entries(vol.toJSON(join(OUT_DIR, 'scripts', 'tolgee')))) {
      expect(content, path).not.toMatch(/\{\{\w+\}\}/);
      for (const [, host] of (content ?? '').matchAll(/https?:\/\/([^/\s'"`)]+)/g)) urls.add(host);
    }
    expect(urls.size).toBeGreaterThan(0);
    expect([...urls].filter((host) => !allowed(host))).toEqual([]);
  });

  it('maps each locale to the same tag in Tolgee, quoting only the keys that need it', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions({ locales: ['en', 'cs', 'pt-BR'] }));
    expect(read('scripts/tolgee/locale-map.ts')).toContain(
      "export const REPO_TO_TOLGEE: Record<string, string> = {\n  en: 'en',\n  cs: 'cs',\n  'pt-BR': 'pt-BR',\n};",
    );
  });

  it('adds the push, pull and sync targets to the web project and keeps its others', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions());
    const project = JSON.parse(read('apps/web/project.json')) as {
      name: string;
      targets: Record<string, { executor: string; options: Record<string, unknown> }>;
    };
    expect(project.name).toBe('web');
    expect(project.targets['build']).toBeDefined();
    expect(project.targets['i18n-push']?.options).toEqual({ command: 'tsx scripts/tolgee/push.ts --project=web' });
    expect(project.targets['i18n-pull']?.options).toEqual({ command: 'tsx scripts/tolgee/pull.ts --project=web' });
    expect(project.targets['i18n-sync']?.options).toEqual({
      commands: ['nx run web:i18n-push', 'nx run web:i18n-pull'],
      parallel: false,
    });
  });

  it('declares the zip reader the pull imports, keeping the other devDependencies', async () => {
    seed();
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await generateI18n('my-app', OUT_DIR, makeOptions());
    const pkg = JSON.parse(read('package.json')) as { devDependencies: Record<string, string> };
    expect(pkg.devDependencies).toEqual({ tsx: '^4.0.0', 'adm-zip': '^0.6.1', '@types/adm-zip': '^0.6.0' });
    expect(read('scripts/tolgee/translations-api.ts')).toContain("from 'adm-zip'");
  });

  it('fails visibly when en.json has not been written', async () => {
    seed();
    vol.unlinkSync(join(OUT_DIR, 'apps/web/messages/en.json'));
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await expect(generateI18n('my-app', OUT_DIR, makeOptions())).rejects.toThrow(/en\.json is missing/);
  });

  it('fails visibly when the routing template no longer has the lines it rewrites', async () => {
    seed({ [`${OUT_DIR}/apps/web/src/i18n/routing.ts`]: "export const routing = { locales: ['en', 'de'] };\n" });
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await expect(generateI18n('my-app', OUT_DIR, makeOptions())).rejects.toThrow(/routing\.ts: expected exactly one/);
  });

  it('fails visibly when the locale-map template no longer has the map it rewrites', async () => {
    seed({ [join(TOLGEE_DIR, 'locale-map.ts')]: 'export const REPO_TO_TOLGEE = {};\n' });
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await expect(generateI18n('my-app', OUT_DIR, makeOptions())).rejects.toThrow(/locale-map\.ts: expected exactly one/);
  });

  it('fails visibly when the template directory is missing', async () => {
    vol.fromJSON({ [`${OUT_DIR}/apps/web/messages/en.json`]: EN_JSON });
    const { generateI18n } = await import('../../cli/generators/i18n.js');
    await expect(generateI18n('my-app', OUT_DIR, makeOptions())).rejects.toThrow(/Tolgee template directory not found/);
  });
});
