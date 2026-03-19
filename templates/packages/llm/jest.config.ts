export default {
  displayName: 'llm',
  preset: '../../jest.preset.js',
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json' }] },
  coverageDirectory: '../../coverage/packages/llm',
};
