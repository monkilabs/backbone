// Convex functions run on the shared in-memory backend in __tests__/fakeConvex.ts.
// The mapped modules stand in for code Jest cannot load: `_generated/*` needs
// `convex dev` codegen, and @convex-dev/auth is ESM-only.
export default {
  displayName: 'convex',
  preset: '../jest.preset.cjs',
  testEnvironment: 'node',
  transform: { '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
  testMatch: ['<rootDir>/__tests__/**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js', 'json'],
  coverageDirectory: '../coverage/convex',
  // Every function file counts, so an untested one lowers the number instead
  // of vanishing from it.
  collectCoverageFrom: ['**/*.ts', '!_generated/**', '!__tests__/**', '!jest.config.ts', '!convex.config.ts'],
  clearMocks: true,
  moduleNameMapper: {
    '/_generated/server$': '<rootDir>/__tests__/mocks/generated_server.ts',
    '/_generated/api$': '<rootDir>/__tests__/mocks/generated_api.ts',
    '^@convex-dev/auth/server$': '<rootDir>/__tests__/mocks/auth_server.ts',
  },
};
