import { coverageFrom } from '../../jest.coverage.cjs';

export default {
  displayName: 'mobile',
  preset: '../../jest.preset.cjs',
  // diagnostics off: ts-jest compiles to CommonJS, where its type check
  // rejects App.tsx's `import.meta.env`, and coverage then dropped App.tsx
  // with a 'Failed to collect coverage' line instead of counting it.
  // `nx typecheck mobile` checks src/ with the app's own settings.
  transform: { '^.+\\.[tj]sx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json', diagnostics: false }] },
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx'],
  coverageDirectory: '../../coverage/apps/mobile',
  collectCoverageFrom: coverageFrom(['src/**/*.{ts,tsx}']),
};
