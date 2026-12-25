import type { ESLint, Linter } from 'eslint';
import jsxA11y = require('eslint-plugin-jsx-a11y');
import reactHooksPlugin = require('eslint-plugin-react-hooks');
import tsPlugin = require('@typescript-eslint/eslint-plugin');
import tsParser = require('@typescript-eslint/parser');

// Every pattern starts with `**/`: ESLint reads it from the directory of the
// config it found, and a package of a workspace may have one that re-exports
// the root's.

/** What the `tests` part counts as a test, for an app's own part. */
export const testFiles: string[] = ['**/__tests__/**', '**/*.{test,spec}.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'];

/** What a tool wrote: builds, reports and generated code. ESLint leaves `node_modules` out by itself. */
export const ignores: Linter.Config = {
  name: '@monkilabs/eslint-config/ignores',
  ignores: [
    '**/dist/**',
    '**/build/**',
    '**/out/**',
    '**/coverage/**',
    '**/storybook-static/**',
    '**/.next/**',
    '**/.nx/**',
    '**/.turbo/**',
    '**/next-env.d.ts',
    '**/convex/_generated/**',
  ],
};

/** typescript-eslint's recommended rules, as errors. */
export const typescript: Linter.Config = {
  name: '@monkilabs/eslint-config/typescript',
  files: ['**/*.{ts,tsx,mts,cts}'],
  languageOptions: { parser: tsParser as Linter.Parser, sourceType: 'module' },
  plugins: { '@typescript-eslint': tsPlugin as unknown as ESLint.Plugin },
  rules: {
    ...Object.assign({}, ...(tsPlugin.configs['flat/recommended'] as Linter.Config[]).map((config) => config.rules)),
    // A leading `_` says that a binding is unused on purpose; the rule does not
    // honour it by itself. `ignoreRestSiblings` is for
    // `const { secret, ...rest } = row`, where leaving it out is the point.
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
};

/** Reads JavaScript with JSX, and turns no rule on. Without it ESLint skips `.jsx`. */
export const javascript: Linter.Config = {
  name: '@monkilabs/eslint-config/javascript',
  files: ['**/*.{js,jsx,mjs,cjs}'],
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
};

/**
 * The rules of hooks. A hook called on a condition, or a dependency left out, is
 * a bug that comes and goes. `.ts` too, where hooks without markup live.
 */
export const reactHooks: Linter.Config = {
  name: '@monkilabs/eslint-config/react-hooks',
  files: ['**/*.{ts,tsx,js,jsx}'],
  plugins: { 'react-hooks': reactHooksPlugin as unknown as ESLint.Plugin },
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
  },
};

/**
 * jsx-a11y's recommended rules, as errors. Not in tests: they render stand-ins,
 * such as a link that is a bare `<a>`, and the component itself is checked.
 */
export const accessibility: Linter.Config = {
  name: '@monkilabs/eslint-config/accessibility',
  files: ['**/*.{tsx,jsx}'],
  ignores: testFiles,
  plugins: { 'jsx-a11y': jsxA11y },
  rules: jsxA11y.flatConfigs.recommended.rules,
};

/** `require()` in a test: in a `jest.mock` factory an `import` is an error. */
export const tests: Linter.Config = {
  name: '@monkilabs/eslint-config/tests',
  files: testFiles,
  rules: { '@typescript-eslint/no-require-imports': 'off' },
};
