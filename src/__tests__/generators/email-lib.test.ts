import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATE_VERSIONS } from '../../cli/versions.js';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/packages/email');
const OUT_DIR = '/test-output';

const TEMPLATE_FILES = {
  [join(OUT_DIR, 'package.json')]: JSON.stringify({ name: 'x', scripts: { build: 'b' }, devDependencies: { tsx: '^4.1.0' } }),
  [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
    name: '{{scope}}/email',
    version: '0.0.1',
    dependencies: {},
  }),
  [join(TEMPLATE_DIR, 'tsconfig.json')]: '{"extends": "../../tsconfig.base.json"}',
  [join(TEMPLATE_DIR, 'src', 'index.ts')]: "export * from './resend';",
  [join(TEMPLATE_DIR, 'src', 'resend.ts')]: "import { Resend } from 'resend';\nexport const resend = new Resend(process.env['RESEND_API_KEY']);",
};

describe('generateEmailLib', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await expect(generateEmailLib('my-project', OUT_DIR)).resolves.toBeUndefined();
  });

  it('creates files under packages/email/ in the output directory', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await generateEmailLib('my-project', OUT_DIR);

    const emailDir = join(OUT_DIR, 'packages', 'email');
    expect(vol.existsSync(join(emailDir, 'package.json'))).toBe(true);
    expect(vol.existsSync(join(emailDir, 'tsconfig.json'))).toBe(true);
    expect(vol.existsSync(join(emailDir, 'src', 'index.ts'))).toBe(true);
    expect(vol.existsSync(join(emailDir, 'src', 'resend.ts'))).toBe(true);
  });

  it('interpolates {{projectName}} and {{scope}} in package.json', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await generateEmailLib('my-project', OUT_DIR);

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'packages', 'email', 'package.json'), 'utf8') as string,
    );
    expect(pkg.name).toBe('@my-project/email');
  });

  it('copies resend.ts to output', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await generateEmailLib('my-project', OUT_DIR);

    const src = vol.readFileSync(
      join(OUT_DIR, 'packages', 'email', 'src', 'resend.ts'),
      'utf8',
    ) as string;
    expect(src).toContain('Resend');
    expect(src).toContain('RESEND_API_KEY');
  });

  it('works with different project names', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await generateEmailLib('cool-startup', OUT_DIR);

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'packages', 'email', 'package.json'), 'utf8') as string,
    );
    expect(pkg.name).toBe('@cool-startup/email');
  });

  it('gives the root package.json the layout package and the preview script', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateEmailLib } = await import('../../cli/generators/email-lib.js');
    await generateEmailLib('my-project', OUT_DIR);

    const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'package.json'), 'utf8') as string);
    expect(pkg.dependencies).toEqual({ '@monkilabs/email-kit': TEMPLATE_VERSIONS.emailKit });
    expect(pkg.scripts).toEqual({ build: 'b', 'emails:preview': 'tsx packages/email/preview.ts' });
    // What the workspace pins stays.
    expect(pkg.devDependencies).toEqual({ tsx: '^4.1.0' });
  });
});
