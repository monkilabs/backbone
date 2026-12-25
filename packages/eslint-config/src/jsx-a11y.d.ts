// The plugin has no types of its own, and @types/eslint-plugin-jsx-a11y brings a second ESLint.
declare module 'eslint-plugin-jsx-a11y' {
  import type { ESLint, Linter } from 'eslint';
  const plugin: ESLint.Plugin & { flatConfigs: { recommended: { rules: Linter.RulesRecord } } };
  export = plugin;
}
