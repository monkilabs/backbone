import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'web',
  preset: '../../jest.preset.cjs',
  // tsconfig.spec.json says why it is not tsconfig.json.
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  coverageDirectory: '../../coverage/apps/web',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
