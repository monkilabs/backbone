import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'domain',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  moduleNameMapper: {
    // The real {{scope}}/api pulls the ESM Convex runtime into Jest's CJS
    // world — tests only need stable function references (see the mock).
    '^{{scope}}/api$': '<rootDir>/../api/src/__mocks__/api.ts',
    '^{{scope}}/i18n$': '<rootDir>/../i18n/src/index.ts',
  },
  coverageDirectory: '../../coverage/packages/domain',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
