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
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/apps/web');
const OUT_DIR = '/test-output';
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
        name: '{{scope}}/{{projectName}}-web',
        version: '0.0.1',
        dependencies: { next: '^15.0.0' },
    }),
    [join(TEMPLATE_DIR, 'tsconfig.json')]: '{"extends": "../../tsconfig.base.json"}',
    [join(TEMPLATE_DIR, 'postcss.config.js')]: 'module.exports = {};',
    [join(TEMPLATE_DIR, 'project.json')]: JSON.stringify({ name: '{{projectName}}-web' }),
    [join(TEMPLATE_DIR, 'next.config.ts.tpl')]: "import type { NextConfig } from 'next';\nexport default {} satisfies NextConfig;",
    [join(TEMPLATE_DIR, 'jest.config.ts.tpl')]: 'export default { preset: "ts-jest" };',
    [join(TEMPLATE_DIR, 'playwright.config.ts.tpl')]: 'export default {};',
    [join(TEMPLATE_DIR, '.gitignore')]: '.next/\nnode_modules/',
    [join(TEMPLATE_DIR, 'app/globals.css')]: '@import "tailwindcss";',
    [join(TEMPLATE_DIR, 'app/layout.tsx.tpl')]: 'export default function RootLayout({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }',
    [join(TEMPLATE_DIR, 'app/page.tsx.tpl')]: 'export default function Page() { return <div>{{projectName}}</div>; }',
};
describe('generateNextjsApp', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await expect(generateNextjsApp('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates files under apps/web/ in the output directory', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await generateNextjsApp('my-project', OUT_DIR);
        const webDir = join(OUT_DIR, 'apps', 'web');
        expect(vol.existsSync(join(webDir, 'package.json'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'tsconfig.json'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'postcss.config.js'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'project.json'))).toBe(true);
    });
    it('strips .tpl suffix from output filenames', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await generateNextjsApp('my-project', OUT_DIR);
        const webDir = join(OUT_DIR, 'apps', 'web');
        // .tpl suffix stripped → file should exist without it
        expect(vol.existsSync(join(webDir, 'next.config.ts'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'jest.config.ts'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'playwright.config.ts'))).toBe(true);
        // Original .tpl file should NOT exist in output
        expect(vol.existsSync(join(webDir, 'next.config.ts.tpl'))).toBe(false);
    });
    it('interpolates {{projectName}} and {{scope}} in file contents', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await generateNextjsApp('my-project', OUT_DIR);
        const webDir = join(OUT_DIR, 'apps', 'web');
        const pkg = JSON.parse(vol.readFileSync(join(webDir, 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/my-project-web');
    });
    it('creates nested directories (app/)', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await generateNextjsApp('my-project', OUT_DIR);
        const webDir = join(OUT_DIR, 'apps', 'web');
        expect(vol.existsSync(join(webDir, 'app', 'globals.css'))).toBe(true);
        // .tpl stripped for nested files
        expect(vol.existsSync(join(webDir, 'app', 'layout.tsx'))).toBe(true);
        expect(vol.existsSync(join(webDir, 'app', 'page.tsx'))).toBe(true);
    });
    it('throws when template directory does not exist', async () => {
        // Empty vol — no template
        const { generateNextjsApp } = await import('../../cli/generators/nextjs.js');
        await expect(generateNextjsApp('my-project', OUT_DIR)).rejects.toThrow('Next.js web template directory not found');
    });
});
//# sourceMappingURL=nextjs.test.js.map