import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* Every addon the generated Storybook config names must be a package the scaffold installs. */

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const main = readFileSync(join(TEMPLATES, 'packages/ui/.storybook/main.ts'), 'utf8');
const rootPackage = JSON.parse(readFileSync(join(TEMPLATES, 'nx/package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

describe('Storybook addons', () => {
  const addons = [...(main.match(/addons:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]!);
  const installed = { ...rootPackage.dependencies, ...rootPackage.devDependencies };

  it.each(addons.length ? addons : ['(none)'])('installs %s', (addon) => {
    if (addon === '(none)') return;
    expect(installed).toHaveProperty([addon]);
  });
});
