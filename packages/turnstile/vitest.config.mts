import { defineConfig } from 'vitest/config';

export default defineConfig({
  // installed.test.mts starts npm and tsc several times in one test.
  test: { environment: 'node', include: ['src/**/*.test.{mts,tsx}'], testTimeout: 60_000 },
});
