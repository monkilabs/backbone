import { describe, it, expect, beforeEach, vi } from 'vitest';
import { vol } from 'memfs';
import { join } from 'node:path';

vi.mock('node:fs', async () => {
  const { fs } = await import('memfs');
  return { ...fs, default: fs };
});
vi.mock('node:fs/promises', async () => {
  const { fs } = await import('memfs');
  return { ...fs.promises, default: fs.promises };
});

const OUT_DIR = '/test-output';

import type { CliOptions } from '../../cli/types.js';
function makeOptions(overrides: Partial<CliOptions> = {}): CliOptions {
  return { projectName: 'test-app', monorepo: 'nx', framework: 'nextjs', backend: 'convex', cms: 'none', testing: 'cypress', deployment: 'none', mobile: 'none', packages: { uiLib: true, emailLib: true, llmLib: true }, payments: 'none', observability: 'none', ...overrides };
}

describe('generateCypress', () => {
  beforeEach(() => {
    vol.reset();
  });

  it('resolves without throwing', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await expect(generateCypress('my-project', OUT_DIR, makeOptions())).resolves.toBeUndefined();
  });

  it('creates cypress.config.ts', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'cypress', 'cypress.config.ts'))).toBe(true);
  });

  it('cypress config contains baseUrl with localhost:3000 for nextjs', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'cypress', 'cypress.config.ts'), 'utf8') as string;
    expect(content).toContain('http://localhost:3000');
  });

  it('creates e2e/home.cy.ts', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'cypress', 'e2e', 'home.cy.ts'))).toBe(true);
  });

  it('creates support/commands.ts', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    expect(vol.existsSync(join(OUT_DIR, 'cypress', 'support', 'commands.ts'))).toBe(true);
  });

  it("creates support/e2e.ts with import './commands'", async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'cypress', 'support', 'e2e.ts'), 'utf8') as string;
    expect(content).toContain("import './commands'");
  });

  it('creates tsconfig.json with cypress type', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions());

    const content = vol.readFileSync(join(OUT_DIR, 'cypress', 'tsconfig.json'), 'utf8') as string;
    expect(content).toContain('cypress');
  });

  it('uses port 4321 for astro framework', async () => {
    const { generateCypress } = await import('../../cli/generators/cypress.js');
    await generateCypress('my-project', OUT_DIR, makeOptions({ framework: 'astro' }));

    const content = vol.readFileSync(join(OUT_DIR, 'cypress', 'cypress.config.ts'), 'utf8') as string;
    expect(content).toContain('http://localhost:4321');
    expect(content).not.toContain('http://localhost:3000');
  });
});
