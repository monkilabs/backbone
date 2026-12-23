// CommonJS on purpose (.cjs): the root package.json sets "type": "module",
// and Jest loads the preset via require().
const nxPreset = require('@nx/jest/preset').default;
module.exports = {
	...nxPreset,
	// Nx's preset leaves out .tsx and .jsx, and Jest then skips component tests
	// without a word: under passWithNoTests that is a green run of nothing.
	moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs', 'cts', 'cjs', 'json', 'html'],
	passWithNoTests: true,
	coverageReporters: ['text', 'lcov', 'json-summary'],
	// When `nx run-many --target=test` runs multiple projects in parallel, each
	// project's Jest also forks workers. Without a cap, ~6 projects × ~7 workers
	// saturates the CPU and async tests hit the 5s per-test timeout. 50% leaves
	// headroom for the other projects running concurrently.
	maxWorkers: '50%',
};
