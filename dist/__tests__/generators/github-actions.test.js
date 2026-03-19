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
const TEMPLATE_PATH = resolve(dirname(__filename), '../../cli/templates/.github/workflows/deploy.yml');
const OUT_DIR = '/test-output';
const WORKFLOW_CONTENT = `name: Deploy

on:
  push:
    branches:
      - main

jobs:
  deploy:
    name: Deploy {{projectName}} to Coolify
    runs-on: ubuntu-latest

    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Trigger Coolify deployment
        run: |
          curl --silent --fail --show-error \\
            -X GET \\
            "\${{ secrets.COOLIFY_WEBHOOK_URL }}"
`;
describe('generateGithubActions', () => {
    beforeEach(() => {
        vol.reset();
    });
    it('resolves without throwing on happy path', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await expect(generateGithubActions('my-project', OUT_DIR)).resolves.toBeUndefined();
    });
    it('creates deploy.yml under .github/workflows/', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR);
        const destFile = join(OUT_DIR, '.github', 'workflows', 'deploy.yml');
        expect(vol.existsSync(destFile)).toBe(true);
    });
    it('workflow file contains actions/checkout@v4', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR);
        const content = vol.readFileSync(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'), 'utf8');
        expect(content).toContain('actions/checkout@v4');
    });
    it('workflow file contains actions/setup-node@v4', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR);
        const content = vol.readFileSync(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'), 'utf8');
        expect(content).toContain('actions/setup-node@v4');
    });
    it('interpolates {{projectName}} in workflow file', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR);
        const content = vol.readFileSync(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'), 'utf8');
        expect(content).toContain('my-project');
        expect(content).not.toContain('{{projectName}}');
    });
    it('does not create any other backend-specific config files', async () => {
        vol.fromJSON({ [TEMPLATE_PATH]: WORKFLOW_CONTENT });
        const { generateGithubActions } = await import('../../cli/generators/github-actions.js');
        await generateGithubActions('my-project', OUT_DIR);
        const files = vol.toJSON();
        const outFiles = Object.keys(files).filter((p) => p.startsWith(OUT_DIR));
        // Only the deploy.yml should be in the output
        expect(outFiles).toHaveLength(1);
        expect(outFiles[0]).toBe(join(OUT_DIR, '.github', 'workflows', 'deploy.yml'));
    });
});
//# sourceMappingURL=github-actions.test.js.map