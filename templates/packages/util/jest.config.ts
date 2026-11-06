import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'util',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]s$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
  moduleFileExtensions: ['ts', 'js'],
  coverageDirectory: '../../coverage/packages/util',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
