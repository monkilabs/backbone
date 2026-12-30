// Flat config (ESLint 10), shared by every project's lint target.
//
// `@nx/enforce-module-boundaries` is the teeth of the shared-library
// architecture: it governs the Nx project graph via the `scope:*`/`type:*`
// tags on each project.json, so platform code can't leak into shared libs
// and apps can't reach into each other.
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import nxPlugin from '@nx/eslint-plugin';
import storybook from 'eslint-plugin-storybook';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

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
    // Registering the @typescript-eslint plugin turns none of its rules on.
    // Errors, not warnings: a warning in a many-project lint run is a line of
    // scrollback nobody reads, and the point is that CI stops on these.
    files: ['**/*.ts', '**/*.tsx', '**/*.cts', '**/*.mts'],
    rules: {
      ...tsPlugin.configs['flat/recommended'].reduce(
        (acc, config) => ({ ...acc, ...(config.rules ?? {}) }),
        {},
      ),
      // A leading `_` marks a binding as deliberately unused; the stock rule
      // does not honour it. `ignoreRestSiblings` covers
      // `const { secret, ...rest } = obj`, where the omission is the point.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    // The rules of hooks are not style: a conditional hook call or a dependency
    // array missing a value is a stale-closure bug that reproduces
    // intermittently and gets blamed on React.
    files: ['**/*.tsx', '**/*.jsx'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Otherwise nothing checks accessibility, and an unlabelled icon button or
    // a clickable div merges green. jsx-a11y's recommended set, as errors, on
    // every file with JSX.
    files: ['**/*.tsx', '**/*.jsx'],
    // Unit tests render stand-ins (a next/link that is a bare `<a>`, an
    // `<img>` that spreads its props): the rules belong on the components
    // they stand in for, which are linted.
    ignores: ['**/__tests__/**', '**/*.test.tsx', '**/*.spec.tsx'],
    plugins: { 'jsx-a11y': jsxA11y },
    rules: jsxA11y.flatConfigs.recommended.rules,
  },
  // Scoped by the plugin to story files anywhere, so every package that grows
  // stories is covered without opting in.
  ...storybook.configs['flat/recommended'],
  {
    // The plugin checks only the ROOT .storybook/main; a package's Storybook
    // (packages/ui/.storybook) needs this to have its addons checked too.
    files: ['**/.storybook/main.@(js|cjs|mjs|ts)'],
    plugins: { storybook },
    rules: { 'storybook/no-uninstalled-addons': 'error' },
  },
  {
    // Test code gets two of those rules relaxed, and only these two.
    //
    // `no-explicit-any`: tests hand the subject a mock or a deliberately
    // malformed fixture, something the type says is impossible. As an error it
    // would be silenced with disable comments or `as unknown as X`, the same
    // hole with more syntax.
    //
    // `no-require-imports`: `require()` inside a `jest.mock` factory is the
    // documented way around the hoisting trap; an ESM import there is an error.
    //
    // Everything else stays an error in tests. A test with an unused variable or
    // a silenced `@ts-expect-error` is as wrong as production code with one.
    files: [
      '**/__tests__/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      '**/jest.config.ts',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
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
          // Imports the rule skips entirely (regex matched against the import
          // specifier). An entry here skips the tag and scope checks too, for
          // every project. `convex/_generated` is deliberately not on it: it
          // would let any lib, util libs included, import the generated Convex
          // api by relative path with nothing reported. The legitimate imports
          // ({{scope}}/api's re-export, and the web app's auth actions in a
          // scaffold without it) each carry an eslint-disable with the reason.
          allow: [
            // The convex backend deep-imports the email package by relative
            // path: `npx convex deploy` bundles with esbuild, which doesn't
            // resolve tsconfig path aliases, so `@email` can't be used there.
            // The dep direction is still legal (type:backend → type:util).
            '.*packages/email/src.*',
            // Every project's jest.config.ts takes its coverage scope from the
            // root jest.coverage.cjs: one list of exclusions, each with its
            // reason, instead of a copy per project.
            '.*jest\\.coverage.*',
          ],
          depConstraints: [
            // Apps compose everything.
            { sourceTag: 'type:app', onlyDependOnLibsWithTags: ['*'] },
            // Layered library rules (Nx ui / data-access / util taxonomy).
            { sourceTag: 'type:feature', onlyDependOnLibsWithTags: ['type:feature', 'type:ui', 'type:data-access', 'type:util', 'type:backend'] },
            { sourceTag: 'type:ui', onlyDependOnLibsWithTags: ['type:ui', 'type:util'] },
            { sourceTag: 'type:data-access', onlyDependOnLibsWithTags: ['type:data-access', 'type:util', 'type:backend'] },
            // Util libs are the floor every layer builds on, so they import only
            // each other. Reaching Convex is the data layer's job, which is why
            // {{scope}}/api is tagged data-access.
            { sourceTag: 'type:util', onlyDependOnLibsWithTags: ['type:util'] },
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
  {
    // `.catch(() => …)` discards the error before anyone can name it, which
    // makes a deliberate fail-open and a forgotten one look identical, to a
    // reader, to a grep and to a reviewer. The rule bans the ZERO-PARAMETER
    // handler, not ignoring an error: `.catch((error) => …)` that logs it, or
    // says why it is safe to drop, passes.
    //
    // Test files are excluded: mocks legitimately discard errors there. e2e
    // projects' fixtures and helpers are not, because `isVisible().catch(() =>
    // false)` turning a broken selector into an honest-looking "not visible" is
    // how a suite quietly stops testing.
    files: ['apps/**/*.ts', 'apps/**/*.tsx', 'packages/**/*.ts', 'packages/**/*.tsx', 'convex/**/*.ts'],
    ignores: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='catch'] > ArrowFunctionExpression[params.length=0]",
          message: "Don't discard the error. Accept it — `.catch((error) => …)` — and handle it, log it, or say why it is safe to ignore.",
        },
        {
          selector: "CallExpression[callee.property.name='catch'] > FunctionExpression[params.length=0]",
          message: "Don't discard the error. Accept it — `.catch((error) => …)` — and handle it, log it, or say why it is safe to ignore.",
        },
        // A form works before the page's scripts load, and then sends as plain
        // HTML: by GET unless it says otherwise, with its fields in the address.
        {
          selector: 'JSXOpeningElement[name.name="form"]:not(:has(> JSXAttribute[name.name="method"]))',
          message: 'Give the form a method: method="post", or method="get" for a search whose fields belong in the address.',
        },
      ],
    },
  },
];
