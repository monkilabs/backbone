import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'llm',
  preset: '../../jest.preset.cjs',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  coverageDirectory: '../../coverage/packages/llm',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
