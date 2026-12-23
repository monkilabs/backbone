import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { PRESETS, type BackendChoice, type CliOptions, type FrameworkChoice, type MonorepoChoice } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

const { create } = await import('../cli/create.js');

/**
 * Generators write parts of one app that import each other: the web
 * template's home page imports an AuthNav that a backend generator writes,
 * and its auth pages import a lib/auth-actions.ts the same way. A generator
 * test sees one generator's output, and scaffold-smoke.yml builds a handful
 * of stacks, so a combination nobody builds can ship an import of a file it
 * never writes. This scaffolds every monorepo × framework × backend
 * combination through create() and checks that each import names a file the
 * scaffold holds, and that each page a generated web e2e spec opens exists.
 */

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|astro)$/;
const RESOLVE_EXTS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.astro'];

/** Every file under `dir`, relative to it with `/` separators. */
function walk(dir: string, rel = ''): string[] {
  if (!existsSync(join(dir, rel))) return [];
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '.git') return [];
    const child = rel ? posix.join(rel, entry.name) : entry.name;
    return entry.isDirectory() ? walk(dir, child) : [child];
  });
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

/** True when `base` names a file the way a bundler or tsc resolves it. */
function resolves(base: string): boolean {
  if (isFile(base)) return true;
  // NodeNext-style specifiers name the .js a .ts file compiles to.
  const stem = base.replace(/\.[cm]?jsx?$/, '');
  if (stem !== base && RESOLVE_EXTS.some((ext) => isFile(stem + ext))) return true;
  if (RESOLVE_EXTS.some((ext) => isFile(base + ext))) return true;
  return RESOLVE_EXTS.some((ext) => isFile(join(base, `index${ext}`)));
}

/** Module specifiers in a source file: imports, re-exports, dynamic imports, require and test-runner mocks. */
function specifiers(source: string): string[] {
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /(?:^|[;\s])import\s*['"]([^'"]+)['"]/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\b(?:jest|vi)\.(?:mock|doMock|requireActual|importActual)\(\s*['"]([^'"]+)['"]/g,
  ];
  return patterns.flatMap((re) => [...source.matchAll(re)].map((m) => m[1]));
}

/** The root tsconfig's `paths`, as [pattern, absolute targets]. */
function pathAliases(root: string): Array<[string, string[]]> {
  for (const name of ['tsconfig.base.json', 'tsconfig.json']) {
    const file = join(root, name);
    if (!isFile(file)) continue;
    const { compilerOptions } = JSON.parse(readFileSync(file, 'utf8')) as {
      compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
    };
    const base = join(root, compilerOptions?.baseUrl ?? '.');
    return Object.entries(compilerOptions?.paths ?? {}).map(([pattern, targets]) => [
      pattern,
      targets.map((target) => join(base, target)),
    ]);
  }
  return [];
}

/** Specifiers that name no file in the scaffold, as `file: specifier`. */
function unresolvedImports(root: string): string[] {
  const aliases = pathAliases(root);
  const missing: string[] = [];
  for (const file of walk(root).filter((f) => SOURCE_EXT.test(f))) {
    for (const spec of specifiers(readFileSync(join(root, file), 'utf8'))) {
      if (spec.startsWith('./') || spec.startsWith('../')) {
        if (!resolves(join(root, dirname(file), spec))) missing.push(`${file}: ${spec}`);
        continue;
      }
      // A tsconfig alias must land on a file. Anything else is a package
      // from npm, which only an install can check.
      for (const [pattern, targets] of aliases) {
        const star = pattern.indexOf('*');
        const prefix = star === -1 ? pattern : pattern.slice(0, star);
        const suffix = star === -1 ? '' : pattern.slice(star + 1);
        const matches = star === -1
          ? spec === pattern
          : spec.length >= prefix.length + suffix.length && spec.startsWith(prefix) && spec.endsWith(suffix);
        if (!matches) continue;
        const rest = spec.slice(prefix.length, spec.length - suffix.length);
        if (!targets.some((target) => resolves(target.replace('*', rest)))) missing.push(`${file}: ${spec}`);
        break;
      }
    }
  }
  return missing;
}

/**
 * URL paths of the web app's pages. In Next.js, route groups and the
 * [locale] segment add nothing to the path; in Astro, index.astro is its
 * folder's path.
 */
function webRoutes(root: string): Set<string> {
  const next = walk(join(root, 'apps', 'web', 'src', 'app'))
    .filter((file) => /(?:^|\/)page\.[jt]sx?$/.test(file))
    .map((file) => file.split('/').slice(0, -1).filter((s) => !/^\(.+\)$/.test(s) && s !== '[locale]'));
  const astro = walk(join(root, 'apps', 'web', 'src', 'pages'))
    .filter((file) => file.endsWith('.astro'))
    .map((file) => file.replace(/\.astro$/, '').split('/').filter((s) => s !== 'index'));
  return new Set([...next, ...astro].map((segments) => `/${segments.join('/')}`));
}

/** Paths the generated web e2e specs open with page.goto, as [file, path]. */
function visitedPages(root: string): Array<[string, string]> {
  return walk(root)
    .filter((file) => /(?:^|\/)(?:web-e2e|e2e)\/.*\.spec\.ts$/.test(file))
    .flatMap((file) =>
      [...readFileSync(join(root, file), 'utf8').matchAll(/\bpage\.goto\(\s*['"`](\/[^'"`?#]*)/g)].map(
        (m): [string, string] => [file, m[1].replace(/(.)\/$/, '$1')],
      ),
    );
}

interface Combination {
  name: string;
  options: CliOptions;
}

function stack(monorepo: MonorepoChoice, framework: FrameworkChoice, backend: BackendChoice): Combination {
  return {
    name: `${monorepo} + ${framework} + ${backend}`,
    options: {
      projectName: `${monorepo}-${framework}-${backend}`,
      monorepo,
      framework,
      backend,
      cms: 'none',
      testing: 'playwright',
      deployment: 'none',
      mobile: 'none',
      // What create() requires: Next.js needs the UI library, Astro can't
      // take it, and Convex sends its email through the email package.
      packages: { uiLib: framework === 'nextjs', emailLib: backend === 'convex', llmLib: false },
      payments: 'none',
      observability: 'none',
    },
  };
}

const BACKENDS: BackendChoice[] = ['convex', 'supabase', 'prisma', 'drizzle', 'none'];
const COMBINATIONS: Combination[] = [
  ...(['nx', 'turborepo'] as const).flatMap((monorepo) =>
    (['nextjs', 'astro'] as const).flatMap((framework) =>
      BACKENDS
        // create() refuses Astro + Convex: Convex's client needs React.
        .filter((backend) => !(framework === 'astro' && backend === 'convex'))
        .map((backend) => stack(monorepo, framework, backend)),
    ),
  ),
  // The export replaces part of the web template, and removes what needs a server.
  {
    name: 'static site',
    options: { ...stack('nx', 'nextjs', 'none').options, projectName: 'static-site', deployment: 'github-pages', locales: ['en', 'cs'] },
  },
  { name: 'fullstack preset', options: { ...PRESETS.fullstack, projectName: 'preset-app', preset: 'fullstack' } },
  // The Tolgee scripts and their tests import each other by relative path.
  {
    name: 'fullstack preset with two languages',
    options: { ...PRESETS.fullstack, projectName: 'preset-two-lang', preset: 'fullstack', locales: ['en', 'cs'] },
  },
];

/**
 * Known and left for its own fix: the Turborepo workspace writes no
 * jest.coverage.cjs, which the Next.js app's and packages' jest configs
 * require. Turborepo + Next.js is not a working stack yet (the workspace's
 * package.json has no next or next-intl dependency either), and no smoke
 * preset builds it. Only this specifier is excused, only there.
 */
function knownGap(options: CliOptions, entry: string): boolean {
  return options.monorepo === 'turborepo' && options.framework === 'nextjs' && entry.endsWith(': ../../jest.coverage.cjs');
}

let cwd: string;

beforeAll(() => {
  cwd = mkdtempSync(join(tmpdir(), 'backbone-generated-imports-'));
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
});

afterAll(() => {
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

describe.each(COMBINATIONS)('a $name scaffold', ({ options }) => {
  const root = (): string => join(cwd, options.projectName);

  beforeAll(async () => {
    await create(options);
  }, 60_000);

  it('imports only files it holds', () => {
    expect(unresolvedImports(root()).filter((entry) => !knownGap(options, entry))).toEqual([]);
  });

  it('has a page for every path its web e2e specs open', () => {
    const routes = webRoutes(root());
    const visited = visitedPages(root());
    expect(visited.length).toBeGreaterThan(0);
    expect(visited.filter(([, path]) => !routes.has(path)).map(([file, path]) => `${file}: ${path}`)).toEqual([]);
  });
});

describe('the checks themselves', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'backbone-generated-imports-self-'));
    const files: Record<string, string> = {
      'tsconfig.base.json': JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@ui': ['packages/ui/src/index.ts'], '@lib/*': ['packages/lib/src/*'] } },
      }),
      'packages/ui/src/index.ts': 'export {};',
      'packages/lib/src/a.ts': 'export {};',
      'apps/web/src/lib/helper.ts': 'export {};',
      'apps/web/src/app/[locale]/page.tsx': [
        "import { AuthNav } from '../AuthNav';",
        "import { HelloWorld } from '@ui';",
        "import { a } from '@lib/a';",
        "import type { B } from '@lib/b';",
        "import Link from 'next/link';",
        "import './globals.css';",
        "import { helper } from '../../lib/helper.js';",
        "jest.mock('../../lib/gone');",
      ].join('\n'),
      'apps/web/src/app/(auth)/sign-in/page.tsx': 'export {};',
      'apps/web/src/app/dashboard/page.tsx': 'export {};',
      'apps/web/src/pages/index.astro': '---\n---',
      'apps/web/src/pages/about.astro': '---\n---',
    };
    for (const [file, content] of Object.entries(files)) {
      const path = join(dir, ...file.split('/'));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, 'utf8');
    }
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('report relative and alias imports of missing files, and skip npm packages', () => {
    expect(unresolvedImports(dir).sort()).toEqual([
      'apps/web/src/app/[locale]/page.tsx: ../../lib/gone',
      'apps/web/src/app/[locale]/page.tsx: ../AuthNav',
      'apps/web/src/app/[locale]/page.tsx: ./globals.css',
      'apps/web/src/app/[locale]/page.tsx: @lib/b',
    ]);
  });

  it('map pages to URL paths', () => {
    expect([...webRoutes(dir)].sort()).toEqual(['/', '/about', '/dashboard', '/sign-in']);
  });
});
