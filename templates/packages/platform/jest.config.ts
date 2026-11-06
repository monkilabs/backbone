import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'platform',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  coverageDirectory: '../../coverage/packages/platform',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
