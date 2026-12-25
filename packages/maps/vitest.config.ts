import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The real library cannot make a map without WebGL: the stand-in the package ships takes its place, as in an app's tests.
  resolve: { alias: [{ find: /^maplibre-gl$/, replacement: fileURLToPath(new URL('./src/test/index.ts', import.meta.url)) }] },
  // package.test.ts builds, packs and installs the package.
  test: { include: ['src/**/*.test.{ts,tsx}'], testTimeout: 60_000, hookTimeout: 120_000 },
});
