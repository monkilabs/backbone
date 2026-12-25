import { defineConfig } from 'vitest/config';

export default defineConfig({
  // installed.test.mts builds a Next.js app, and starts npm and tsc.
  test: { environment: 'node', include: ['src/**/*.test.mts'], testTimeout: 60_000, hookTimeout: 180_000 },
});
