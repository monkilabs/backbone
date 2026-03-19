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
const TEMPLATE_DIR = resolve(dirname(__filename), '../../cli/templates/packages/llm');
const OUT_DIR = '/test-output';
const TEMPLATE_FILES = {
    [join(TEMPLATE_DIR, 'package.json')]: JSON.stringify({
        name: '{{scope}}/{{projectName}}-llm',
        version: '0.0.1',
        dependencies: {},
    }),
    [join(TEMPLATE_DIR, 'tsconfig.json')]: '{"extends": "../../tsconfig.base.json"}',
    [join(TEMPLATE_DIR, 'src', 'index.ts')]: '// {{scope}}/{{projectName}}-llm — entry point\nexport {};',
};
describe('generateLlmLib', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateLlmLib } = await import('../../cli/generators/llm-lib.js');
        await expect(generateLlmLib('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates files under packages/llm/ in the output directory', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateLlmLib } = await import('../../cli/generators/llm-lib.js');
        await generateLlmLib('my-project', OUT_DIR);
        const llmDir = join(OUT_DIR, 'packages', 'llm');
        expect(vol.existsSync(join(llmDir, 'package.json'))).toBe(true);
        expect(vol.existsSync(join(llmDir, 'tsconfig.json'))).toBe(true);
        expect(vol.existsSync(join(llmDir, 'src', 'index.ts'))).toBe(true);
    });
    it('interpolates {{projectName}} and {{scope}} in package.json', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateLlmLib } = await import('../../cli/generators/llm-lib.js');
        await generateLlmLib('my-project', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'packages', 'llm', 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/my-project-llm');
    });
    it('interpolates tokens in src/index.ts', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateLlmLib } = await import('../../cli/generators/llm-lib.js');
        await generateLlmLib('my-project', OUT_DIR);
        const src = vol.readFileSync(join(OUT_DIR, 'packages', 'llm', 'src', 'index.ts'), 'utf8');
        expect(src).toContain('@monkilabs/my-project-llm');
        expect(src).not.toContain('{{projectName}}');
        expect(src).not.toContain('{{scope}}');
    });
    it('works with different project names', async () => {
        vol.fromJSON(TEMPLATE_FILES);
        const { generateLlmLib } = await import('../../cli/generators/llm-lib.js');
        await generateLlmLib('cool-startup', OUT_DIR);
        const pkg = JSON.parse(vol.readFileSync(join(OUT_DIR, 'packages', 'llm', 'package.json'), 'utf8'));
        expect(pkg.name).toBe('@monkilabs/cool-startup-llm');
    });
});
//# sourceMappingURL=llm-lib.test.js.map