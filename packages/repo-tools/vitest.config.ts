import { defineConfig } from 'vitest/config';

export default defineConfig({
  // installed.test.ts starts npm and Nx several times in one test.
  test: { environment: 'node', include: ['src/**/*.test.ts'], testTimeout: 60_000 },
});
