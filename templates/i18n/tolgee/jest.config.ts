import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'tolgee',
  preset: '../../jest.preset.cjs',
  // Node tooling: the scripts run under Node, with its fetch, Response,
  // FormData and Blob, which the preset's jsdom environment does not provide.
  testEnvironment: 'node',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'js'],
  coverageDirectory: '../../coverage/scripts/tolgee',
  collectCoverageFrom: coverageFrom(['**/*.ts'], {
    // Each resolves the workspace root through import.meta, which ts-jest's
    // CommonJS output cannot compile, and hands argv to run-push.ts or
    // run-pull.ts, where the tested logic lives.
    'push.ts': 'CLI shell: only locates the workspace and calls run-push.ts',
    'pull.ts': 'CLI shell: only locates the workspace and calls run-pull.ts',
  }),
};
