import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function generateVitest(
  _projectName: string,
  outDir: string,
): Promise<void> {
  await writeFile(
    join(outDir, 'vitest.config.ts'),
    `/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['**/*.{test,spec}.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/cypress/**', '**/playwright/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'clover'],
      exclude: ['**/node_modules/**', '**/dist/**', '**/*.config.*'],
    },
  },
});
`,
    'utf8',
  );

  await writeFile(
    join(outDir, 'vitest.workspace.ts'),
    `import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  'apps/*/vitest.config.ts',
  'packages/*/vitest.config.ts',
  'backend/*/vitest.config.ts',
]);
`,
    'utf8',
  );
}
