import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'ui',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  coverageDirectory: '../../coverage/packages/ui',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
