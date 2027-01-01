import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Invariants of the SHIPPED Nx tooling templates (templates/nx and every
 * template project.json), read from the real filesystem. Kept apart from
 * templates.test.ts, which covers templates/ci.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const read = (rel: string) => readFileSync(join(TEMPLATES, rel), 'utf8');

type Input = string | { externalDependencies: string[] };
interface NxJson {
  namedInputs: Record<string, Input[]>;
  targetDefaults: Record<string, { cache?: boolean; inputs?: Input[]; options?: { env?: Record<string, string> } }>;
}
interface ProjectJson {
  name: string;
  targets: Record<
    string,
    { executor: string; options?: { command?: string; env?: Record<string, string> }; configurations?: Record<string, { command?: string }> }
  >;
}

function projectJsons(dir = TEMPLATES): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const child = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : projectJsons(child);
    return entry.name === 'project.json' ? [relative(TEMPLATES, child)] : [];
  });
}

/**
 * Where a template project lands in the generated repo, and the template
 * folders that are copied there. Convex's Nx-only files (its jest config and
 * tsconfig.spec.json) are laid over convex/ from backend/convex-nx. The
 * Tolgee sync scripts land in scripts/tolgee (generateI18n).
 */
function projectLayout(templateProjectJson: string): { root: string; sources: string[] } {
  const dir = dirname(templateProjectJson);
  if (dir === 'backend/convex') return { root: 'convex', sources: ['backend/convex', 'backend/convex-nx'] };
  if (dir === 'i18n/tolgee') return { root: 'scripts/tolgee', sources: [dir] };
  return { root: dir, sources: [dir] };
}

describe('what Jest runs in a scaffold', () => {
  const nx = JSON.parse(read('nx/nx.json')) as NxJson;

  // Left out, Jest skips the file without a word, and passWithNoTests makes
  // that a green run of nothing.
  it('finds a component test in every package', () => {
    expect(read('nx/jest.preset.cjs')).toMatch(/moduleFileExtensions: \[[^\]]*'tsx'[^\]]*'jsx'/);
  });

  it('loads packages that ship only ES modules, in test and coverage runs alike', () => {
    for (const target of ['test', 'coverage']) {
      expect(nx.targetDefaults[target]?.options?.env?.NODE_OPTIONS, target).toContain('--experimental-vm-modules');
    }
    // A project's own `env` replaces the default whole.
    for (const file of projectJsons()) {
      const { targets } = JSON.parse(read(file)) as ProjectJson;
      for (const target of ['test', 'coverage']) expect(targets[target]?.options?.env, `${file} ${target}`).toBeUndefined();
    }
  });

  it('asks for a Node.js whose Jest can do that', () => {
    const { engines } = JSON.parse(read('nx/package.json')) as { engines: { node: string } };
    expect(engines.node).toBe('>=24.9');
  });
});

describe('templates/nx/nx.json inputs', () => {
  const nx = JSON.parse(read('nx/nx.json')) as NxJson;
  const inputsOf = (target: string) => nx.targetDefaults[target]?.inputs ?? [];

  // Without namedInputs Nx hashes only project files, so a change to a root
  // config every project runs under was answered from a stale cache entry.
  it('reruns tests when the shared Jest preset changes', () => {
    expect(inputsOf('test')).toContain('jestRuntime');
    expect(nx.namedInputs.jestRuntime).toContain('{workspaceRoot}/jest.preset.cjs');
  });

  it('reruns lint when the shared ESLint config changes', () => {
    expect(inputsOf('lint')).toContain('{workspaceRoot}/eslint.config.mjs');
  });

  it('hashes every project against the shared tsconfig', () => {
    expect(nx.namedInputs.default).toEqual(['{projectRoot}/**/*', 'sharedGlobals']);
    expect(nx.namedInputs.sharedGlobals).toContain('{workspaceRoot}/tsconfig.base.json');
  });

  // A spec or story edit in a library must not invalidate its consumers' builds.
  it('keeps tests and stories out of what dependents hash', () => {
    for (const target of ['build', 'test', 'lint', 'typecheck']) {
      expect(inputsOf(target), target).toContain('^production');
    }
    const production = nx.namedInputs.production;
    expect(production[0]).toBe('default');
    expect(production).toEqual(
      expect.arrayContaining(['!{projectRoot}/**/__tests__/**', '!{projectRoot}/**/*.stories.[jt]s?(x)']),
    );
  });

  // Naming externalDependencies narrows the hash to those packages: listing only
  // typescript let an @types/* bump that no import names (tsconfig `types`)
  // replay a stale typecheck. With none named, Nx hashes every installed package.
  it('caches typecheck against every installed package, @types included', () => {
    expect(nx.targetDefaults.typecheck?.cache).toBe(true);
    expect(inputsOf('typecheck').filter((input) => typeof input !== 'string')).toEqual([]);
  });

  // Lint runs ESLint through nx:run-commands. With no externalDependencies
  // input Nx hashes every installed package for it (AllExternalDependencies in
  // HashPlanInspector, Nx 24.1); naming some would narrow that, and a bump of
  // an unnamed plugin would replay a stale lint. The lockfile is what changes
  // when any plugin, or a plugin's dependency, does.
  it('reruns lint when ESLint or one of its plugins changes', () => {
    expect(inputsOf('lint')).toContain('{workspaceRoot}/package-lock.json');
    expect(inputsOf('lint').filter((input) => typeof input !== 'string'), 'narrows the hash to the packages named').toEqual([]);
  });

  // `coverage` is the Jest run alone, so a cache replay restores the same
  // summaries the run would write; the ratchet reads them afterwards, outside
  // Nx, where no cache can skip it.
  it('caches the coverage run on the same inputs as the tests', () => {
    expect(nx.targetDefaults['coverage']?.cache).toBe(true);
    expect(nx.targetDefaults['coverage']?.inputs).toEqual(nx.targetDefaults['test']?.inputs);
    expect(nx.targetDefaults).not.toHaveProperty('test-coverage');
  });

  it('gives every project with tests a coverage target that only runs Jest with coverage', () => {
    const withCoverage = projectJsons().filter((file) => {
      const project = JSON.parse(read(file)) as ProjectJson;
      return project.targets['test'] !== undefined;
    });
    expect(withCoverage.length).toBeGreaterThan(0);
    for (const file of withCoverage) {
      const project = JSON.parse(read(file)) as ProjectJson;
      expect(project.targets, file).not.toHaveProperty('test-coverage');
      const test = project.targets['test']?.options?.command;
      const coverage = project.targets['coverage']?.options?.command;
      expect(coverage, file).toBe(`${test} --coverage`);
    }
  });
});

describe('templates/nx/eslint.config.mjs rules', () => {
  // The config imports plugins backbone itself does not install, so these read
  // it as text; the scaffold-smoke workflow runs it for real.
  const config = read('nx/eslint.config.mjs');
  const pkg = JSON.parse(read('nx/package.json')) as { devDependencies: Record<string, string> };

  it('installs every package the config imports', () => {
    const imported = [...config.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
    expect(imported.length).toBeGreaterThan(0);
    for (const name of imported) {
      expect(pkg.devDependencies[name], `${name} is imported but not a devDependency`).toBeDefined();
    }
  });

  // Registering @typescript-eslint turns none of its rules on: until these
  // were added, the only rule lint enforced was module boundaries.
  it('turns on the typescript-eslint recommended rules', () => {
    expect(config).toContain("...tsPlugin.configs['flat/recommended'].reduce(");
    expect(config).toMatch(/'@typescript-eslint\/no-unused-vars': \[\s*'error'/);
  });

  it('enforces the rules of hooks', () => {
    expect(config).toContain("plugins: { 'react-hooks': reactHooks }");
    expect(config).toContain("'react-hooks/rules-of-hooks': 'error'");
  });

  // Otherwise an unlabelled icon button or a clickable div merges green.
  it("lints every file with JSX against jsx-a11y's recommended rules, outside unit tests", () => {
    expect(config).toContain("import jsxA11y from 'eslint-plugin-jsx-a11y';");
    expect(config).toMatch(
      /files: \['\*\*\/\*\.tsx', '\*\*\/\*\.jsx'\],(?:\n\s*\/\/.*)*\n\s*ignores: \['\*\*\/__tests__\/\*\*', '\*\*\/\*\.test\.tsx', '\*\*\/\*\.spec\.tsx'\],\n\s*plugins: \{ 'jsx-a11y': jsxA11y \},\n\s*rules: jsxA11y\.flatConfigs\.recommended\.rules,/,
    );
  });

  // An `allow` entry skips every check for the import, so `convex/_generated`
  // there let any lib, util libs included, reach the backend unreported.
  it('lets util libs depend only on util libs, with no exemption for the generated Convex api', () => {
    expect(config).toContain("{ sourceTag: 'type:util', onlyDependOnLibsWithTags: ['type:util'] },");
    const allow = config.match(/allow: \[([\s\S]*?)\n {10}\],/)?.[1] ?? '';
    expect(allow).toContain('jest\\\\.coverage');
    expect(allow).not.toMatch(/^\s*'[^']*_generated[^']*',$/m);
  });

  // It re-exports the generated api, which depends on convex: the data layer.
  it('tags the api lib data-access, with the one relative import into convex disabled by name', () => {
    const api = JSON.parse(read('packages/api/project.json')) as { tags: string[] };
    expect(api.tags).toEqual(['scope:shared', 'type:data-access']);
    const index = read('packages/api/src/index.ts');
    for (const from of ['_generated/api', '_generated/dataModel']) {
      expect(index).toMatch(
        new RegExp(`// eslint-disable-next-line @nx/enforce-module-boundaries -- .+\\nexport (type )?\\{[^}]+\\} from '\\.\\./\\.\\./\\.\\./convex/${from}';`),
      );
    }
  });

  it('lints stories with the storybook rules', () => {
    expect(config).toContain("...storybook.configs['flat/recommended']");
  });

  // A form works before the page's scripts load, and then sends as plain HTML.
  it('requires a method on every form, and every template form has one', () => {
    expect(config).toContain(
      `selector: 'JSXOpeningElement[name.name="form"]:not(:has(> JSXAttribute[name.name="method"]))'`,
    );
    const forms = readdirSync(TEMPLATES, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.includes('node_modules'))
      .flatMap((file) => [...read(file).matchAll(/<form\b(?:=>|[^>])*>/g)].map(([tag]) => `${file}: ${tag}`));
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.filter((form) => !form.includes(' method="post"'))).toEqual([]);
  });

  it('bans catch handlers that discard the error', () => {
    expect(config).toContain(
      "selector: \"CallExpression[callee.property.name='catch'] > ArrowFunctionExpression[params.length=0]\"",
    );
  });
});

describe('dependency changes in nx affected', () => {
  const nxJson = JSON.parse(read('nx/nx.json')) as { pluginsConfig?: Record<string, Record<string, unknown>> };
  const pkg = JSON.parse(read('nx/package.json')) as { devDependencies: Record<string, string> };
  const ci = read('ci/workflows/ci.yml');

  it('marks only the projects a lockfile change reaches', () => {
    expect(nxJson.pluginsConfig?.['@nx/js']?.['projectsAffectedByDependencyUpdates']).toBe('auto');
  });

  it('ships the guard and what runs it', () => {
    expect(existsSync(join(TEMPLATES, 'nx/scripts/nx-affected.ts'))).toBe(true);
    expect(existsSync(join(TEMPLATES, 'nx/scripts/nx-scope.ts'))).toBe(true);
    expect(pkg.devDependencies['tsx']).toBeDefined();
  });

  it('runs every nx affected of the generated CI through the guard, deciding the scope first', () => {
    expect(ci).not.toMatch(/npx nx affected/);
    const scope = ci.indexOf('npx tsx scripts/nx-affected.ts --scope-only --base=origin/main --head=HEAD');
    expect(scope).toBeGreaterThan(-1);
    expect(ci).toContain('echo "AFFECTED_SCOPE=$scope" >> "$GITHUB_ENV"');
    for (const target of ['lint', 'typecheck', 'coverage', 'build']) {
      const call = ci.search(new RegExp(`npx tsx scripts/nx-affected\\.ts \\\\?\\s*--target=${target}\\b`));
      expect(call, target).toBeGreaterThan(scope);
    }
  });
});

describe('templates/nx/.githooks/pre-push', () => {
  const hook = read('nx/.githooks/pre-push');
  const pkg = JSON.parse(read('nx/package.json')) as { scripts: Record<string, string> };

  // A path leaked from a sibling checkout makes `nx affected` resolve that
  // workspace, select nothing here, and pass every step vacuously.
  it('unsets NX_WORKSPACE_ROOT_PATH before any Nx command', () => {
    const unset = hook.indexOf('\nunset NX_WORKSPACE_ROOT_PATH\n');
    const firstNx = hook.search(/npx (nx|tsx scripts\/nx-affected\.ts)\b/);
    expect(unset).toBeGreaterThan(-1);
    expect(firstNx).toBeGreaterThan(-1);
    expect(unset).toBeLessThan(firstNx);
  });

  it('type-checks the affected projects', () => {
    expect(hook).toContain('npx tsx scripts/nx-affected.ts --target=typecheck --base="$BASE" --head="$HEAD"');
  });

  // nx.json's "auto" leaves a root-tooling bump (jest, eslint, nx) selecting
  // nothing; scripts/nx-affected.ts runs every project then.
  it('runs nx affected only through scripts/nx-affected.ts, deciding the scope once', () => {
    expect(hook).not.toMatch(/npx nx affected/);
    const scope = hook.indexOf('npx tsx scripts/nx-affected.ts --scope-only');
    expect(scope).toBeGreaterThan(-1);
    expect(hook).toContain('export AFFECTED_SCOPE');
    expect(scope).toBeLessThan(hook.indexOf('npx tsx scripts/nx-affected.ts --target='));
  });

  it('only calls npm scripts the workspace defines', () => {
    const called = [...hook.matchAll(/npm run (?:--silent )?([\w:-]+)/g)].map((m) => m[1]);
    for (const script of called) expect(pkg.scripts[script], `npm run ${script}`).toBeDefined();
  });
});

describe('templates/apps/web-e2e/playwright.config.ts', () => {
  const config = read('apps/web-e2e/playwright.config.ts');
  const project = JSON.parse(read('apps/web-e2e/project.json')) as {
    targets: { e2e: { outputs: string[] } };
  };
  const constant = (name: string) => config.match(new RegExp(`const ${name} = '([^']+)';`))?.[1];

  // Playwright's defaults land outside the e2e target's output, which is the
  // folder CI uploads when the job fails: the upload came back empty.
  it.each(['REPORT_DIR', 'RESULTS_DIR'])('writes %s inside the e2e target output', (name) => {
    const dir = constant(name);
    expect(dir, `${name} is not defined`).toBeDefined();
    const fromRoot = posix.normalize(posix.join('apps/web-e2e', dir ?? ''));
    const outputs = project.targets.e2e.outputs.map((o) => o.replace('{workspaceRoot}/', ''));
    expect(outputs.some((out) => fromRoot.startsWith(`${out}/`)), `${fromRoot} is outside ${outputs}`).toBe(true);
  });

  it('sends the HTML report and the test results there, locally and in CI', () => {
    expect(config.match(/'html', \{[^}]*outputFolder: REPORT_DIR[^}]*\}/g)).toHaveLength(2);
    expect(config).toContain('outputDir: RESULTS_DIR,');
  });
});

describe('template project.json executors', () => {
  // Nx 24 removed the @nx/eslint, @nx/jest, @nx/next, @nx/vite and
  // @nx/playwright executors. A target that still names one fails when it
  // runs, so the templates call ESLint, Jest, Next, Vite and Playwright
  // through nx:run-commands. @nx/js:tsc is still shipped.
  const SHIPPED = ['nx:run-commands', '@nx/js:tsc'];

  it.each(projectJsons())('%s uses only executors Nx 24 ships', (file) => {
    const project = JSON.parse(read(file)) as ProjectJson;
    for (const [name, target] of Object.entries(project.targets)) {
      expect(SHIPPED, `${project.name}:${name} runs ${target.executor}`).toContain(target.executor);
    }
  });

  // The generated CI runs e2e with --configuration=ci, where a stray test.only
  // must fail the run instead of skipping every other test.
  it.each(projectJsons().filter((file) => file.includes('-e2e/')))('%s forbids test.only on CI', (file) => {
    const e2e = (JSON.parse(read(file)) as ProjectJson).targets.e2e;
    expect(e2e.configurations?.ci?.command).toMatch(/^playwright test .*--forbid-only\b/);
    expect(e2e.options?.command).not.toContain('--forbid-only');
  });
});

describe('template project.json typecheck targets', () => {
  const projects = projectJsons();

  it('finds the template projects', () => {
    expect(projects.length).toBeGreaterThanOrEqual(14);
  });

  // The generated CI and pre-push run `nx affected -t typecheck`; a project
  // without the target is skipped silently, never type-checked.
  it.each(projects)('%s has a typecheck target on a tsconfig that ships with it', (file) => {
    const project = JSON.parse(read(file)) as ProjectJson;
    const typecheck = project.targets.typecheck;
    expect(typecheck, `${project.name} has no typecheck target`).toBeDefined();
    expect(typecheck.executor).toBe('nx:run-commands');

    const command = typecheck.options?.command ?? '';
    const tsconfigs = [...command.matchAll(/\btsc -p (\S+) --noEmit\b/g)].map((m) => m[1]);
    expect(tsconfigs.length, `unexpected typecheck command: ${command}`).toBeGreaterThan(0);

    const { root, sources } = projectLayout(file);
    for (const tsconfig of tsconfigs) {
      expect(tsconfig.startsWith(`${root}/`), `${tsconfig} is outside ${root}/`).toBe(true);
      const inProject = tsconfig.slice(root.length + 1);
      expect(
        sources.some((source) => existsSync(join(TEMPLATES, source, inProject))),
        `${tsconfig} is not shipped in templates/${sources.join(' or templates/')}`,
      ).toBe(true);
    }
  });
});
