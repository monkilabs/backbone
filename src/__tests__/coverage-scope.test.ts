import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Without `collectCoverageFrom`, Jest counts only the files some test imports,
 * so an untested file is invisible rather than 0 % and the generated coverage
 * ratchet guards an inflated number. Every Jest project the templates ship
 * counts its own source through the root jest.coverage.cjs, whose exclusions
 * each carry a reason.
 */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATES = path.join(REPO, 'templates');

const { coverageFrom, SHARED_COVERAGE_EXCLUSIONS } = createRequire(import.meta.url)(
  path.join(TEMPLATES, 'nx/jest.coverage.cjs'),
) as {
  coverageFrom: (include: readonly string[], extra?: Record<string, string>) => string[];
  SHARED_COVERAGE_EXCLUSIONS: Record<string, string>;
};

/** Each template Jest config, with the directory it lands in, relative to the generated repo's root. */
const JEST_PROJECTS: [template: string, scaffolded: string][] = [
  ['apps/web', 'apps/web'],
  ['apps/mobile', 'apps/mobile'],
  ...readdirSync(path.join(TEMPLATES, 'packages'))
    .filter((name) => existsSync(path.join(TEMPLATES, 'packages', name, 'jest.config.ts')))
    .map((name): [string, string] => [`packages/${name}`, `packages/${name}`]),
  ['backend/convex-nx', 'convex'],
  ['i18n/tolgee', 'scripts/tolgee'],
];

describe('coverageFrom', () => {
  it('lists the project globs, then leaves out every shared exclusion', () => {
    const globs = coverageFrom(['src/**/*.{ts,tsx}']);
    expect(globs[0]).toBe('src/**/*.{ts,tsx}');
    expect(globs.slice(1)).toEqual(Object.keys(SHARED_COVERAGE_EXCLUSIONS).map((g) => `!${g}`));
    expect(globs).toEqual(expect.arrayContaining(['!**/__tests__/**', '!**/*.stories.{ts,tsx}', '!**/*.d.ts']));
  });

  it('adds a project exclusion, and refuses one without a reason', () => {
    expect(coverageFrom(['**/*.ts'], { '_generated/**': 'convex codegen' })).toContain('!_generated/**');
    expect(() => coverageFrom(['**/*.ts'], { '_generated/**': ' ' })).toThrow('_generated/** has no reason');
  });

  it('gives every shared exclusion a reason', () => {
    for (const [glob, reason] of Object.entries(SHARED_COVERAGE_EXCLUSIONS)) {
      expect(reason.trim(), glob).not.toBe('');
    }
  });
});

describe.each(JEST_PROJECTS)('templates/%s/jest.config.ts', (template, scaffolded) => {
  const config = readFileSync(path.join(TEMPLATES, template, 'jest.config.ts'), 'utf8');

  it('counts its source through the root jest.coverage.cjs', () => {
    const imported = config.match(/^import \{ coverageFrom \} from '([^']+)';$/m)?.[1];
    expect(imported, 'imports coverageFrom').toBeDefined();
    // Resolved from where the generator writes the config, not from the template.
    expect(path.posix.join(scaffolded, imported ?? '')).toBe('jest.coverage.cjs');
    expect(config).toMatch(/^ {2}collectCoverageFrom: coverageFrom\(/m);
  });
});

// A file Jest cannot compile is not counted at 0 %: coverage prints "Failed to
// collect coverage from ..." and leaves it out, which is the invisibility the
// scope exists to end. Measured in a preset scaffold with one test per project.
describe('every counted file compiles under Jest', () => {
  it('compiles the web app with JSX and JSON imports, not Next\'s `jsx: preserve`', () => {
    const config = readFileSync(path.join(TEMPLATES, 'apps/web/jest.config.ts'), 'utf8');
    expect(config).toContain("['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }]");
    const spec = JSON.parse(readFileSync(path.join(TEMPLATES, 'apps/web/tsconfig.spec.json'), 'utf8')) as {
      extends: string;
      compilerOptions: Record<string, unknown>;
    };
    expect(spec.extends).toBe('./tsconfig.json');
    expect(spec.compilerOptions).toEqual({ jsx: 'react-jsx', resolveJsonModule: true });
  });

  it("compiles the mobile app's import.meta without ts-jest's CommonJS type check", () => {
    const config = readFileSync(path.join(TEMPLATES, 'apps/mobile/jest.config.ts'), 'utf8');
    expect(config).toContain("['ts-jest', { tsconfig: '<rootDir>/tsconfig.json', diagnostics: false }]");
  });
});

describe('what reruns when the coverage scope changes', () => {
  it('hashes jest.coverage.cjs into every test target', () => {
    const nx = JSON.parse(readFileSync(path.join(TEMPLATES, 'nx/nx.json'), 'utf8')) as {
      namedInputs: Record<string, string[]>;
    };
    expect(nx.namedInputs['jestRuntime']).toContain('{workspaceRoot}/jest.coverage.cjs');
  });

  it('re-ratchets the baseline when jest.coverage.cjs changes on main', () => {
    const workflow = readFileSync(path.join(TEMPLATES, 'ci/workflows/coverage-baseline.yml'), 'utf8');
    expect(workflow).toContain("      - 'jest.coverage.cjs'\n");
  });
});
