// CommonJS on purpose (.cjs), like jest.preset.cjs: Jest loads a project's
// jest.config.ts with Node's type stripping (Node 22.18+), which needs an
// import path with its extension, or else through ts-node, which refuses a
// `.ts` one. A `.cjs` import loads under both; jest.coverage.d.cts types it.

/**
 * Which files a project's coverage counts, as a Jest `collectCoverageFrom` list.
 *
 * Without `collectCoverageFrom`, Jest reports only the files some test imports,
 * so a file nobody tests is not 0 %: it is invisible, and the percentage
 * describes the tested files only. The coverage ratchet then guards a number
 * that untested code never lowers. Every project counts all of its source and
 * leaves out only what is listed here, each entry with the reason it is not
 * product code. A new exclusion needs a reason too: the map's value is that
 * reason, so it cannot be added without one.
 *
 * Files that hold only types need no entry: they compile to nothing, carry no
 * statements, and add nothing to either side of the percentage.
 */
const SHARED_COVERAGE_EXCLUSIONS = Object.freeze({
  '**/node_modules/**': 'third-party code',
  '**/*.d.ts': 'type declarations: no runtime code',
  '**/__tests__/**': 'the tests themselves, and the helpers that live beside them',
  '**/*.{test,spec}.{ts,tsx,js,jsx}': 'the tests themselves',
  '**/__mocks__/**': 'test doubles that stand in for real modules',
  '**/__fixtures__/**': 'test data',
  '**/*.stories.{ts,tsx}': 'Storybook stories: rendered by Storybook, never shipped',
  '**/.storybook/**': 'Storybook configuration',
  '**/jest.{config,setup}.ts': 'test-runner configuration',
});

/**
 * @param {readonly string[]} include `<rootDir>`-relative globs of the project's source.
 * @param {Readonly<Record<string, string>>} [projectExclusions] extra globs to leave out, each mapped to its reason.
 * @returns {string[]}
 */
function coverageFrom(include, projectExclusions = {}) {
  const exclusions = { ...SHARED_COVERAGE_EXCLUSIONS, ...projectExclusions };
  for (const [glob, reason] of Object.entries(exclusions)) {
    if (typeof reason !== 'string' || reason.trim() === '') {
      throw new Error(`Coverage exclusion ${glob} has no reason.`);
    }
  }
  return [...include, ...Object.keys(exclusions).map((glob) => `!${glob}`)];
}

module.exports = { SHARED_COVERAGE_EXCLUSIONS, coverageFrom };
