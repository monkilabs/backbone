import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEMPLATE_VERSIONS } from '../cli/versions.js';

// Reads the REAL template (no memfs): the manifest governs generator code via
// imports, but templates/nx/package.json is a static file — this test is the
// guard that keeps the two from drifting apart (the Phase-0 stripe ^17 vs
// ^22 bug, mechanized).
const TEMPLATES_NX = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates/nx');

describe('TEMPLATE_VERSIONS ↔ templates/nx/package.json consistency', () => {
  const pkg = JSON.parse(readFileSync(join(TEMPLATES_NX, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };

  it('stripe matches the workspace template', () => {
    expect(pkg.dependencies['stripe']).toBe(TEMPLATE_VERSIONS.stripe);
  });

  it('nx and every @nx/* package match the workspace template', () => {
    const nxPackages = Object.entries(pkg.devDependencies).filter(
      ([name]) => name === 'nx' || name.startsWith('@nx/'),
    );
    expect(nxPackages.length).toBeGreaterThan(1);
    for (const [name, version] of nxPackages) {
      expect(version, name).toBe(TEMPLATE_VERSIONS.nx);
    }
  });

  it('typescript matches the workspace template', () => {
    expect(pkg.devDependencies['typescript']).toBe(TEMPLATE_VERSIONS.typescript);
  });

  // Exact, so everyone's `opencastle sync` writes the same files.
  it('opencastle matches the workspace template, as an exact devDependency', () => {
    expect(pkg.devDependencies['opencastle']).toBe(TEMPLATE_VERSIONS.opencastle);
    expect(TEMPLATE_VERSIONS.opencastle).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies['opencastle']).toBeUndefined();
  });

  it('manifest entries are caret ranges, except the exact opencastle pin', () => {
    for (const [name, version] of Object.entries(TEMPLATE_VERSIONS)) {
      if (name === 'opencastle') continue;
      expect(version, `${name} should be a caret range`).toMatch(/^\^\d+\.\d+\.\d+$/);
    }
  });
});
