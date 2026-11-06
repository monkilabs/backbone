import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'email',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
  coverageDirectory: '../../coverage/packages/email',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
