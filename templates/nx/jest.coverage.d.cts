// Types for jest.coverage.cjs, which the projects' jest.config.ts import.
// ts-node (Jest's fallback config loader) type-checks those imports.
export declare const SHARED_COVERAGE_EXCLUSIONS: Readonly<Record<string, string>>;
export declare function coverageFrom(
  include: readonly string[],
  projectExclusions?: Readonly<Record<string, string>>,
): string[];
