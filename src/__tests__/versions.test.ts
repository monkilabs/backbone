import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { highestMajor } from '../cli/check/tool-versions.js';
import { TEMPLATE_NODE_MAJOR, TEMPLATE_VERSIONS } from '../cli/versions.js';

// Reads the REAL template (no memfs): the manifest governs generator code via
// imports, but templates/nx/package.json is a static file — this test is the
// guard that keeps the two from drifting apart (the Phase-0 stripe ^17 vs
// ^22 bug, mechanized).
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const TEMPLATES_NX = join(TEMPLATES, 'nx');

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

  it('tsx matches the workspace template', () => {
    expect(pkg.devDependencies['tsx']).toBe(TEMPLATE_VERSIONS.tsx);
  });

  // `backbone check` tells an existing repo it is behind by these.
  it.each([
    ['next', TEMPLATE_VERSIONS.next],
    ['react', TEMPLATE_VERSIONS.react],
    ['tailwindcss', TEMPLATE_VERSIONS.tailwindcss],
    ['@ionic/react', TEMPLATE_VERSIONS.ionicReact],
    ['@capacitor/core', TEMPLATE_VERSIONS.capacitorCore],
    ['eslint', TEMPLATE_VERSIONS.eslint],
    ['jest', TEMPLATE_VERSIONS.jest],
  ])('%s matches the workspace template', (name, version) => {
    expect({ ...pkg.dependencies, ...pkg.devDependencies }[name]).toBe(version);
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

describe('TEMPLATE_NODE_MAJOR', () => {
  const files = readdirSync(TEMPLATES, { recursive: true, encoding: 'utf8' }).filter((file) => /(\.ya?ml|Dockerfile)$/.test(file));
  const pins = files.flatMap((file) =>
    [...readFileSync(join(TEMPLATES, file), 'utf8').matchAll(/\bnode-version:\s*["']?([\w.]+)|^FROM (?:\S+\/)?node:(\d+)/gm)].map(
      ([, workflow, image]) => [file, workflow ?? image] as const,
    ),
  );

  it('is the Node.js every template workflow and image pins', () => {
    expect(pins.length).toBeGreaterThan(5);
    for (const [file, version] of pins) expect(version, file).toBe(String(TEMPLATE_NODE_MAJOR));
  });

  it('is let in by the `engines` of the workspace template, and has its types', () => {
    const { engines, devDependencies } = JSON.parse(readFileSync(join(TEMPLATES_NX, 'package.json'), 'utf8')) as {
      engines: { node: string };
      devDependencies: Record<string, string>;
    };
    expect(engines.node).toMatch(new RegExp(`^>=${TEMPLATE_NODE_MAJOR}\\b`));
    expect(highestMajor(devDependencies['@types/node']!)).toBe(TEMPLATE_NODE_MAJOR);
  });
});
