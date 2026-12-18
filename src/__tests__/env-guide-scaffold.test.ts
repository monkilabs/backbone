import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create } from '../cli/create.js';
import { PRESETS, type CliOptions } from '../cli/types.js';

vi.mock('@clack/prompts', () => ({
  spinner: () => ({ start: () => undefined, stop: () => undefined }),
  log: { error: () => undefined, success: () => undefined, warn: () => undefined },
}));

/*
 * The env guide tells the reader which workflow, action, job and file to
 * edit. templates.test.ts checks that each one exists among the templates;
 * this checks it exists in the scaffold the guide ships in, since which
 * workflows a scaffold gets depends on its options (the Dokku seam and
 * mobile-build.yml only on the Playwright path).
 */
const ACTION_NAMES = readdirSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/ci/actions'),
);
/** The seam's actions, which the workflows call from monkilabs/.github. */
const SHARED_ACTIONS = ['build-web-image', 'deploy-convex', 'deploy-dokku', 'smoke-check'];

const VARIANTS: Array<[string, Partial<CliOptions>]> = [
  ['Playwright + Dokku + Ionic + Convex', {}],
  ['Cypress + Dokku + Ionic + Convex', { testing: 'cypress' }],
  ['Cypress + Vercel + Ionic + Convex', { testing: 'cypress', deployment: 'vercel' }],
  ['Playwright + Netlify + Supabase', { deployment: 'netlify', backend: 'supabase', mobile: 'none' }],
  ['Cypress + no deploy + Prisma', { testing: 'cypress', deployment: 'none', backend: 'prisma', mobile: 'none' }],
];

let scratch: string;
let cwd: string;
const apps = new Map<string, string>();

beforeAll(async () => {
  cwd = process.cwd();
  scratch = await mkdtemp(join(tmpdir(), 'backbone-env-guide-'));
  process.chdir(scratch);
  for (const [i, [name, overrides]] of VARIANTS.entries()) {
    const projectName = `app${i}`;
    await create({
      ...structuredClone(PRESETS.fullstack),
      projectName,
      preset: overrides.backend && overrides.backend !== 'convex' ? undefined : 'fullstack',
      ...overrides,
    });
    apps.set(name, join(scratch, projectName));
  }
}, 120_000);

afterAll(async () => {
  process.chdir(cwd);
  await rm(scratch, { recursive: true, force: true });
});

const file = (app: string, rel: string) => readFileSync(join(app, rel), 'utf8');

describe.each(VARIANTS)('the env guide of a %s scaffold', (name, overrides) => {
  const app = () => apps.get(name)!;
  const guide = () => file(app(), 'docs/env-vars-management.md');
  const backticked = () => [...guide().matchAll(/`([^`\n]+)`/g)].map(([, text]) => text);

  it('has no block markers left', () => {
    expect(guide()).not.toMatch(/<!--/);
  });

  it('names only workflows and actions this scaffold has', () => {
    for (const text of backticked()) {
      for (const [, workflow] of text.matchAll(/^([\w-]+\.yml)$/g)) {
        expect(existsSync(join(app(), '.github/workflows', workflow)), workflow).toBe(true);
      }
      const action = text.match(/^(?:\.github\/actions\/)?([\w-]+)$/)?.[1];
      if (action && SHARED_ACTIONS.includes(action)) {
        const workflows = readdirSync(join(app(), '.github/workflows')).map((wf) => file(app(), `.github/workflows/${wf}`));
        expect(workflows.join('\n'), action).toContain(`uses: monkilabs/.github/actions/${action}@`);
      } else if (action && (text.startsWith('.github/actions/') || ACTION_NAMES.includes(action))) {
        expect(existsSync(join(app(), '.github/actions', action, 'action.yml')), action).toBe(true);
      }
    }
  });

  it('names only files, links and npm scripts this scaffold has', () => {
    for (const [, path] of guide().matchAll(/(?<![\w/~.-])((?:apps|packages|scripts|\.github)\/[\w./-]*[\w-])/g)) {
      expect(existsSync(join(app(), path)), path).toBe(true);
    }
    for (const [, link] of guide().matchAll(/\]\((\.\.?\/[^)\s]+)\)/g)) {
      expect(existsSync(join(app(), 'docs', link)), link).toBe(true);
    }
    const scripts = (JSON.parse(file(app(), 'package.json')) as { scripts: Record<string, string> }).scripts;
    for (const [, script] of guide().matchAll(/npm run ([\w:-]+)/g)) {
      expect(scripts[script], script).toBeDefined();
    }
  });

  it("describes this scaffold's deploy", () => {
    const text = guide();
    const deploy = file(app(), '.github/workflows/deploy.yml');
    if (text.includes('`prepare` job')) {
      for (const workflow of ['deploy.yml', 'deploy-production.yml']) {
        expect(file(app(), `.github/workflows/${workflow}`), workflow).toMatch(/\n {2}prepare:\n/);
      }
    }
    if (/by digest/.test(text)) {
      expect(deploy).toContain('uses: monkilabs/.github/actions/deploy-dokku@');
    }
    if (/pushes the code/.test(text)) {
      expect(deploy).toContain('git push dokku');
    }
    if (text.includes("'--build-arg NEXT_PUBLIC_SITE_URL'")) {
      expect(file(app(), 'apps/web/Dockerfile')).toMatch(/^ARG NEXT_PUBLIC_SITE_URL$/m);
    }
    if (/`VITE_CONVEX_URL` repository variable/.test(text)) {
      expect(file(app(), '.github/workflows/mobile-build.yml')).toContain('vars.VITE_CONVEX_URL');
    }
    if (/the host's CLI/.test(text)) {
      expect(deploy).toMatch(/npx (vercel|netlify) /);
    }
    if (/does not deploy the web app/.test(text)) {
      expect(deploy).not.toMatch(/npx (vercel|netlify) |git push dokku/);
    }
    expect(/Dokku/.test(text), 'mentions Dokku').toBe(overrides.deployment === undefined || overrides.deployment === 'dokku');
  });
});
