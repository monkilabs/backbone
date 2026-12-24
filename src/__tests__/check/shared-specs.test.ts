import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi } from 'vitest';

vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

import { runChecks } from '../../cli/check.js';
import { SHARED_SPECS } from '../../cli/check/shared-specs.js';
import { formatReport } from '../../cli/check/report.js';
import { DIR, writeRepo, type Files } from './memory-repo.js';

const [spec] = SHARED_SPECS as [string];
const from = `@monkilabs/backbone/specs/${spec}`;

async function filesThatRun(files: Files): Promise<string[]> {
  writeRepo(files);
  return (await runChecks(DIR)).sharedSpecs.find(({ name }) => name === spec)!.files;
}

describe('shared specs', () => {
  it('knows every spec this package holds', () => {
    const folders = readdirSync(fileURLToPath(new URL('../../specs', import.meta.url)), { withFileTypes: true });
    expect(SHARED_SPECS).toEqual(folders.filter((entry) => entry.isDirectory()).map(({ name }) => name).sort());
  });

  it.each([
    ['an import', `import { cases } from '${from}';`],
    ['an import over several lines', `import {\n  cases,\n  type Contract,\n} from "${from}";`],
    ['require', `const { cases } = require('${from}');`],
    ['a dynamic import', `const { cases } = await import('${from}');`],
  ])('finds %s in a test', async (_form, source) => {
    expect(await filesThatRun({ 'convex/limits.test.ts': source })).toEqual(['convex/limits.test.ts']);
  });

  it('finds every test, in __tests__ too', async () => {
    const source = `import { cases } from '${from}';`;
    expect(await filesThatRun({ 'b/limits.spec.mts': source, 'a/__tests__/limits.ts': source })).toEqual(['a/__tests__/limits.ts', 'b/limits.spec.mts']);
  });

  it.each<[string, Files]>([
    ['a file that is no test', { 'convex/limits.ts': `import { cases } from '${from}';` }],
    ['a comment', { 'convex/limits.test.ts': `// import { cases } from '${from}';\n/**\n * import { cases } from '${from}';\n */` }],
    ['an import of types', { 'convex/limits.test.ts': `import type { Contract } from '${from}';` }],
    ['another package', { 'convex/limits.test.ts': `import { cases } from '@other/backbone/specs/${spec}';` }],
    ['a spec that is not there', { 'convex/limits.test.ts': `import { cases } from '${from}-nope';` }],
  ])('counts nothing in %s', async (_case, files) => {
    expect(await filesThatRun(files)).toEqual([]);
  });

  it('shows both kinds in the report, and fails nothing for a spec that is not run', async () => {
    writeRepo({ 'convex/limits.test.ts': `import { cases } from '${from}';` });
    const withSpec = await runChecks(DIR);
    expect(formatReport(withSpec)).toContain(`  ✔ ${spec} — convex/limits.test.ts`);
    writeRepo({ 'convex/limits.test.ts': '' });
    const without = await runChecks(DIR);
    expect(formatReport(without)).toContain(`  – ${spec} — no test imports it`);
    expect(without.results).toEqual(withSpec.results);
  });
});
