import { describe, it, expect, vi } from 'vitest';

vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { runChecks } from '../../cli/check.js';
import { formatReport } from '../../cli/check/report.js';
import { DIR, check, writeRepo, type Files } from './memory-repo.js';

const profilesOf = async (files: Files): Promise<string[]> => {
  writeRepo(files);
  return (await runChecks(DIR)).profiles;
};

describe('profiles', () => {
  it.each<[string, Files, string[]]>([
    ['Next.js', { 'package.json': { dependencies: { next: '^16.0.0' } } }, ['web']],
    ['Astro', { 'apps/site/package.json': { dependencies: { astro: '^5.0.0' } } }, ['web']],
    ['a Vite site beside Convex', { 'package.json': { dependencies: { convex: '^1.0.0' }, devDependencies: { vite: '^8.0.0' } } }, ['web', 'convex']],
    ['React in a browser', { 'package.json': { dependencies: { 'react-dom': '^19.0.0' } } }, ['web']],
    ['a Next.js config', { 'apps/web/next.config.ts': '' }, ['web']],
    ['Ionic', { 'package.json': { dependencies: { '@ionic/react': '^8.0.0' } } }, ['mobile']],
    ['Expo', { 'apps/phone/package.json': { dependencies: { expo: '^52.0.0' } } }, ['mobile']],
    ['a Capacitor config', { 'apps/phone/capacitor.config.ts': '' }, ['mobile']],
    ['Convex', { 'convex/schema.ts': '' }, ['convex']],
    ['Supabase', { 'supabase/config.toml': '' }, ['supabase']],
    ['several at once', { 'package.json': { dependencies: { convex: '^1.0.0', next: '^16.0.0' } } }, ['web', 'convex']],
    ['none of them', { 'package.json': { dependencies: { express: '^5.0.0' } } }, []],
  ])('finds %s', async (_sign, files, expected) => {
    expect(await profilesOf(files)).toEqual(expected);
  });

  it("leaves out a check for other parts, and says why", async () => {
    const backendOnly: Files = { 'convex/schema.ts': '', 'package.json': { dependencies: { react: '^17.0.0' } } };
    expect(await check('e2e-tests', backendOnly)).toMatchObject({
      passed: true,
      notApplicable: true,
      detail: 'for web and mobile, and this repo is convex — not applicable',
    });
    expect(await check('version-react', backendOnly)).toMatchObject({ notApplicable: true });
  });

  it('leaves nothing out of a repo it cannot place', async () => {
    expect(await check('e2e-tests', { 'package.json': {} })).toMatchObject({ passed: false });
  });

  it('takes the profiles it is given over the ones it finds', async () => {
    const files: Files = { 'package.json': { dependencies: { next: '^16.0.0' } } };
    expect(await check('e2e-tests', files)).toMatchObject({ passed: false });
    expect(await check('e2e-tests', files, { profiles: { names: ['convex'], from: '--profile' } })).toMatchObject({ notApplicable: true });
  });

  it('counts a check that does not apply neither as passed nor as failed', async () => {
    writeRepo({ 'convex/schema.ts': '' });
    const report = await runChecks(DIR);
    const applicable = report.results.filter(({ notApplicable }) => !notApplicable);
    const required = applicable.filter(({ level }) => level === 'required');
    const text = formatReport(report);
    expect(text).toContain('Profiles: convex (found in the repo)');
    expect(text).toMatch(/^Not applicable: .*\be2e-tests\b/m);
    expect(text).not.toContain('E2E test project');
    expect(text).toContain(`Required: ${required.length - report.requiredFailed}/${required.length} passed.`);
  });
});
