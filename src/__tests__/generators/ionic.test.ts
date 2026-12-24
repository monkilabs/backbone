import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const __filename = fileURLToPath(import.meta.url);
const TEMPLATE_DIR = resolve(dirname(__filename), '../../../templates/apps/mobile');
const OUT_DIR = '/test-output';

const TEMPLATE_FILES = {
  [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
    name: '{{scope}}/mobile',
    version: '0.0.1',
    dependencies: { '@ionic/react': '^9.0.0' },
  }),
  [join(TEMPLATE_DIR, 'project.json')]: JSON.stringify({ name: '{{projectName}}-mobile' }),
  [join(TEMPLATE_DIR, 'index.html')]: '<!DOCTYPE html><html><body>{{projectName}}</body></html>',
  [join(TEMPLATE_DIR, '.gitignore')]: 'node_modules/\ndist/',
  [join(TEMPLATE_DIR, 'capacitor.config.ts.tpl')]:
    "import type { CapacitorConfig } from '@capacitor/cli';\n" +
    "const config: CapacitorConfig = { appId: '{{appId}}', appName: '{{projectName}}' };\nexport default config;",
  [join(TEMPLATE_DIR, 'tsconfig.json.tpl')]: '{"extends": "../../tsconfig.base.json"}',
  [join(TEMPLATE_DIR, 'vite.config.ts.tpl')]: 'import { defineConfig } from "vite";\nexport default defineConfig({});',
  [join(TEMPLATE_DIR, 'src', 'App.tsx.tpl')]: 'export default function App() { return <div>{{projectName}}</div>; }',
  [join(TEMPLATE_DIR, 'src', 'main.tsx.tpl')]: 'import App from "./App";\nconst app = App;',
  [join(TEMPLATE_DIR, 'src', 'pages', 'Home.tsx.tpl')]: 'export default function Home() { return <div>Home</div>; }',
  [join(TEMPLATE_DIR, 'src', 'theme', 'tailwind.css')]: '@import "tailwindcss";',
};

describe('generateIonicApp', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing on happy path', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await expect(generateIonicApp('my-project', OUT_DIR)).resolves.toBeUndefined();
  });

  it('creates files under apps/mobile/ in the output directory', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-project', OUT_DIR);

    const mobileDir = join(OUT_DIR, 'apps', 'mobile');
    expect(vol.existsSync(join(mobileDir, 'package.json'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'project.json'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'index.html'))).toBe(true);
  });

  it('strips .tpl suffix from output filenames', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-project', OUT_DIR);

    const mobileDir = join(OUT_DIR, 'apps', 'mobile');
    expect(vol.existsSync(join(mobileDir, 'capacitor.config.ts'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'tsconfig.json'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'vite.config.ts'))).toBe(true);
    // Original .tpl should NOT exist in output
    expect(vol.existsSync(join(mobileDir, 'capacitor.config.ts.tpl'))).toBe(false);
  });

  it('interpolates {{projectName}} — capacitor appId uses correct project name', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-project', OUT_DIR);

    const mobileDir = join(OUT_DIR, 'apps', 'mobile');
    const capacitorCfg = vol.readFileSync(join(mobileDir, 'capacitor.config.ts'), 'utf8') as string;
    expect(capacitorCfg).toContain('com.myproject.app');
    expect(capacitorCfg).not.toContain('{{projectName}}');
  });

  it('interpolates {{scope}} in package.json', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-project', OUT_DIR);

    const pkg = JSON.parse(
      vol.readFileSync(join(OUT_DIR, 'apps', 'mobile', 'package.json'), 'utf8') as string,
    );
    expect(pkg.name).toBe('@my-project/mobile');
  });

  it('copies nested src/ files and strips .tpl', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-project', OUT_DIR);

    const mobileDir = join(OUT_DIR, 'apps', 'mobile');
    expect(vol.existsSync(join(mobileDir, 'src', 'App.tsx'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'src', 'main.tsx'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'src', 'pages', 'Home.tsx'))).toBe(true);
    expect(vol.existsSync(join(mobileDir, 'src', 'theme', 'tailwind.css'))).toBe(true);
  });

  it('throws when template directory does not exist', async () => {
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await expect(generateIonicApp('my-project', OUT_DIR)).rejects.toThrow(
      '[Ionic] mobile template directory not found',
    );
  });

  it('produces valid bundle ID for hyphenated project name', async () => {
    vol.fromJSON(TEMPLATE_FILES);
    const { generateIonicApp } = await import('../../cli/generators/ionic.js');
    await generateIonicApp('my-cool-project', OUT_DIR);

    const mobileDir = join(OUT_DIR, 'apps', 'mobile');
    const capacitorCfg = vol.readFileSync(join(mobileDir, 'capacitor.config.ts'), 'utf8') as string;
    // Hyphens must be stripped for valid Java package / iOS bundle IDs
    expect(capacitorCfg).toContain('com.mycoolproject.app');
    // Only the appId should have hyphens stripped; verify the appId value contains no hyphen
    const appIdMatch = capacitorCfg.match(/appId:\s*'([^']+)'/);
    expect(appIdMatch?.[1]).not.toContain('-');
  });
});
