import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      // templates/backend/convex/*.ts import the email package as a generated
      // app lays it out, convex/ beside packages/. Here it sits at
      // templates/packages/email (src/__tests__/convex-auth runs those files).
      {
        find: /^\.\.\/packages\/email\/src\/(.*)$/,
        replacement: `${fileURLToPath(new URL('./templates/packages/email/src/', import.meta.url))}$1`,
      },
    ],
  },
  // Every file compiles with this repo's tsconfig. A template package's own
  // tsconfig extends the generated app's tsconfig.base.json, which only exists
  // in a scaffold, so letting the transform find the nearest one fails there.
  // src/specs is .cts, so that its build loads with `require` too; without the
  // include, Vite leaves the types in those files.
  oxc: {
    include: /\.[cm]?tsx?$/,
    tsconfig: fileURLToPath(new URL('./tsconfig.json', import.meta.url)),
  } as Record<string, unknown>,
  test: { globals: true, environment: 'node', include: ['src/**/*.test.ts'] }
});
