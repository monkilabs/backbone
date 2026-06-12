// Flat config (ESLint 10), shared by every project's lint target.
//
// `@nx/enforce-module-boundaries` is the teeth of the shared-library
// architecture: it governs the Nx project graph via the `scope:*`/`type:*`
// tags on each project.json, so platform code can't leak into shared libs
// and apps can't reach into each other.
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import nxPlugin from '@nx/eslint-plugin';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.nx/**',
      '**/coverage/**',
      '**/storybook-static/**',
      '**/build/**',
      '**/out/**',
      '**/.turbo/**',
      'convex/_generated/**',
    ],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.cts', '**/*.mts'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2020,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { '@typescript-eslint': tsPlugin },
  },
  {
    files: ['**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.cts', '**/*.mts', '**/*.js', '**/*.jsx', '**/*.cjs', '**/*.mjs'],
    plugins: { '@nx': nxPlugin },
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          // {{scope}}/api is a source-only pass-through lib (no build target),
          // so we don't require dependents to be buildable.
          enforceBuildableLibDependency: false,
          allow: [
            // The {{scope}}/api lib re-exports the generated Convex api by
            // relative path (generated code).
            '.*convex/_generated.*',
            // The convex backend deep-imports the email package by relative
            // path: `npx convex deploy` bundles with esbuild, which doesn't
            // resolve tsconfig path aliases, so `@email` can't be used there.
            // The dep direction is still legal (type:backend → type:util).
            '.*packages/email/src.*',
          ],
          depConstraints: [
            // Apps compose everything.
            { sourceTag: 'type:app', onlyDependOnLibsWithTags: ['*'] },
            // Layered library rules (Nx ui / data-access / util taxonomy).
            { sourceTag: 'type:feature', onlyDependOnLibsWithTags: ['type:feature', 'type:ui', 'type:data-access', 'type:util', 'type:backend'] },
            { sourceTag: 'type:ui', onlyDependOnLibsWithTags: ['type:ui', 'type:util'] },
            { sourceTag: 'type:data-access', onlyDependOnLibsWithTags: ['type:data-access', 'type:util', 'type:backend'] },
            { sourceTag: 'type:util', onlyDependOnLibsWithTags: ['type:util', 'type:backend'] },
            { sourceTag: 'type:backend', onlyDependOnLibsWithTags: ['type:backend', 'type:util'] },
            // Scope rules: shared code may only depend on shared code, and
            // platform-specific packages can't leak into it — shared code
            // reaches navigation/images via {{scope}}/platform and
            // translations via {{scope}}/i18n (the apps inject the adapters).
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared'],
              bannedExternalImports: ['next', 'next/*', 'next-intl', '@capacitor/*', '@ionic/*'],
            },
            { sourceTag: 'scope:web', onlyDependOnLibsWithTags: ['scope:web', 'scope:shared'] },
            { sourceTag: 'scope:mobile', onlyDependOnLibsWithTags: ['scope:mobile', 'scope:shared'] },
          ],
        },
      ],
    },
  },
];
