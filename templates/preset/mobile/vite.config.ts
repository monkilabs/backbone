import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const pkg = (name: string) => resolve(__dirname, `../../packages/${name}/src/index.ts`);

export default defineConfig({
  plugins: [react()],
  root: __dirname,
  resolve: {
    // The production build resolves tsconfig.base.json paths itself, but the
    // dev server's import analysis does not — mirror the aliases here.
    alias: {
      '@ui': pkg('ui'),
      '{{scope}}/features': pkg('features'),
      '{{scope}}/domain': pkg('domain'),
      '{{scope}}/platform': pkg('platform'),
      '{{scope}}/i18n': pkg('i18n'),
      '{{scope}}/util': pkg('util'),
      '{{scope}}/api': pkg('api'),
    },
  },
  build: { outDir: '../../dist/apps/mobile' },
});
