# @monkilabs/eslint-config

Parts of an ESLint flat config: TypeScript, the rules of hooks, accessibility,
tests, and what no lint should read. The plugins come with it. Your app picks the
parts and keeps its own rules beside them.

```bash
npm install --save-dev @monkilabs/eslint-config eslint typescript
```

```js
// eslint.config.mjs
import { accessibility, ignores, javascript, reactHooks, tests, typescript } from '@monkilabs/eslint-config';

export default [
  ignores,
  typescript,
  javascript,
  reactHooks,
  accessibility,
  tests,
  // The app's own rules go last, so they win.
  { ignores: ['data/**'] },
];
```

| Part | Files | What it does |
|------|-------|--------------|
| `ignores` | | Leaves out builds, reports and generated code: `dist`, `build`, `out`, `coverage`, `storybook-static`, `.next`, `.nx`, `.turbo`, `next-env.d.ts`, `convex/_generated` |
| `typescript` | `.ts` `.tsx` `.mts` `.cts` | typescript-eslint's recommended rules, as errors. A name with a leading `_` may be unused |
| `javascript` | `.js` `.jsx` `.mjs` `.cjs` | Reads JSX in them, and turns no rule on. ESLint skips `.jsx` without it |
| `reactHooks` | `.ts` `.tsx` `.js` `.jsx` | `rules-of-hooks` as an error, `exhaustive-deps` as a warning |
| `accessibility` | `.tsx` `.jsx`, but no tests | jsx-a11y's recommended rules, as errors |
| `tests` | `__tests__` directories, `.test.*`, `.spec.*` | Allows `require()`, which a `jest.mock` factory needs |

`testFiles` is the list of patterns behind the last two, for a rule of your own.

It is a floor, not a review. An icon button without a name passes: the plugin
leaves `control-has-associated-label` off, because it also reports every empty
table cell and a button named by its `title`. A component is not checked as the
element it renders, unless you say which that is:
`{ settings: { 'jsx-a11y': { components: { Image: 'img' } } } }`.

## What stays in the app

- Boundaries between the projects of a monorepo (`@nx/enforce-module-boundaries`).
- Bans: an import, a call or an environment variable that is wrong in this app.
- Vendored code and other folders to ignore.
- Storybook's rules. Their plugin has to match the app's Storybook.

## Change a part

A part is a plain object. Copy it and change what you need:

```js
{
  ...accessibility,
  rules: {
    ...accessibility.rules,
    // The label's text is in a column below it, next to a hint.
    'jsx-a11y/label-has-associated-control': ['error', { depth: 3, controlComponents: ['Toggle'] }],
  },
},
```

Some cases that come up:

- **`any` in tests.** It stays an error there. If your tests hand over broken
  values on purpose, turn it off for them:
  `{ files: testFiles, rules: { '@typescript-eslint/no-explicit-any': 'off' } }`.
- **Names that look like a hook.** `rules-of-hooks` goes by the name alone. A
  Playwright fixture ends with `await use(value)`, and a test helper may be called
  `useFakeClock`. Rename it, or turn the rule off for the directory with your
  fixtures.
- **`role="list"`.** `list-style: none` takes a list's role away in Safari, and
  `role="list"` brings it back, but the rule calls it redundant. Allow it with
  `'jsx-a11y/no-redundant-roles': ['error', { nav: ['navigation'], ul: ['list'], ol: ['list'] }]`.
- **ESLint's own recommended rules.** Put `js.configs.recommended` after
  `typescript`, not before. `typescript` turns off about twenty of those rules,
  the ones the compiler checks as well, and the later part wins.

## Versions

ESLint 9.10 or newer, or 10. Both get the same rules, and this package is tested with both.

The plugins and the parser are dependencies of this package, not peers:

- jsx-a11y 6.10 declares ESLint 9 at most, though its rules work with 10. As a
  dependency of the app, npm refuses to install it beside ESLint 10. Through this
  package npm installs it with a warning.
- The rules an app gets then depend on one version number, not on four.

`eslint` and `typescript` are peers, since the app runs both itself.

A new rule, or a stricter one, is a new major version of this package. A plugin
can still find more in a minor version of its own; the lockfile decides when.

Do not register these plugins a second time. ESLint stops with
`Cannot redefine plugin` when two copies share a name. A rule of your own needs no
second copy: `{ files: ['**/*.ts'], rules: { '@typescript-eslint/no-shadow': 'error' } }`
works after `typescript`.

## Move an app to it

1. Save what a file gets today, one file of each kind:
   `npx eslint --print-config src/page.tsx > before.json`.
2. Install the package. Replace the app's blocks with the parts, and keep the
   exceptions the app has.
3. Uninstall `@typescript-eslint/eslint-plugin`, `eslint-plugin-react-hooks` and
   `eslint-plugin-jsx-a11y`. `@nx/eslint-plugin` wants `@typescript-eslint/parser`
   itself, so an Nx app keeps that one.
4. Print the same files again and compare. No rule may have gone, or gone from
   `2` to `1`. Look at `tests` twice: leave it out if `require()` is an error in
   your tests today.
5. Run the lint and fix what is new.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
