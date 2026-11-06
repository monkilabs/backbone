import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'features',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  moduleNameMapper: {
    '^@ui$': '<rootDir>/../ui/src/index.ts',
    '^{{scope}}/api$': '<rootDir>/../api/src/__mocks__/api.ts',
    '^{{scope}}/domain$': '<rootDir>/../domain/src/index.ts',
    '^{{scope}}/platform$': '<rootDir>/../platform/src/index.ts',
    '^{{scope}}/i18n$': '<rootDir>/../i18n/src/index.ts',
    '^{{scope}}/util$': '<rootDir>/../util/src/index.ts',
  },
  coverageDirectory: '../../coverage/packages/features',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
