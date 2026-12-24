import { describe, expect, it } from 'vitest';
import { moduleDependencies, type ModulesConfig, type Workspace } from '../architecture-modules.js';

// A workspace in Nx's shape. `ui` uses `util` in its code and `forms` only in a
// test; `forms` has a manifest and no alias; `docs-site` declares what it needs.
const workspace: Workspace = {
  graph: {
    nodes: {
      util: { type: 'lib', data: { root: 'packages/util', sourceRoot: 'packages/util/src' } },
      ui: { type: 'lib', data: { root: 'packages/ui', sourceRoot: 'packages/ui/src' } },
      forms: { type: 'lib', data: { root: 'packages/forms', metadata: { js: { packageName: '@demo/forms' } } } },
      'docs.site': { type: 'app', data: { root: 'apps/docs' } },
      shop: { type: 'app', data: { root: 'apps/shop' } },
      'shop-e2e': { type: 'e2e', data: { root: 'apps/shop-e2e' } },
      convex: { type: 'lib', data: { root: 'convex' } },
      test: { type: 'lib', data: { root: 'packages/test' } },
    },
    dependencies: {
      shop: [
        { target: 'ui', type: 'static' },
        { target: 'ui', type: 'dynamic' },
        { target: 'npm:react', type: 'static' },
        { target: 'convex', type: 'static' },
      ],
      ui: [
        { target: 'util', type: 'static' },
        { target: 'forms', type: 'static' },
      ],
      'docs.site': [{ target: 'ui', type: 'implicit' }],
      forms: [{ target: 'util', type: 'static' }],
      test: [{ target: 'util', type: 'static' }],
      'shop-e2e': [{ target: 'shop', type: 'implicit' }],
    },
  },
  files: {
    shop: [{ file: 'apps/shop/src/page.tsx', deps: ['npm:react', 'ui', ['convex', 'static'], ['ui', 'dynamic']] }],
    ui: [
      { file: 'packages/ui/src/Button.tsx', deps: [['packages/ui/src/Button.tsx', 'util', 'static']] },
      { file: 'packages/ui/src/__tests__/Button.test.tsx', deps: ['forms'] },
      { file: 'packages/ui/src/README.md' },
    ],
    'docs.site': [{ file: 'apps/docs/src/index.test.ts', deps: ['ui'] }],
    // In no file: a plugin read it from the manifest.
    forms: [{ file: 'packages/forms/package.json' }],
    test: [{ file: 'packages/test/src/render.ts', deps: ['util'] }],
  },
  aliases: {
    '@demo/util': ['packages/util/src/index.ts'],
    'flip': ['packages/ui/src/vendor/flip.ts'],
    '@demo/ui/*': ['packages/ui/src/*'],
    '@demo/backend/api': ['convex/_generated/api'],
  },
};
const none: ModulesConfig = { modules: {}, exclude: [] };

describe('moduleDependencies', () => {
  it('draws every project but the e2e ones, by class and name, and what its own code uses', () => {
    expect(moduleDependencies(workspace, none, 'convex')).toBe(`graph TD

  docs_site["apps/docs"]
  shop["apps/shop"]
  convex["convex/"]
  forms["@demo/forms"]
  test["packages/test"]
  ui["@demo/ui"]
  util["@demo/util"]

  docs_site --> ui
  forms --> util
  shop --> convex
  shop --> ui
  test --> util
  ui --> util

  classDef app fill:#4A90D9,color:#fff,stroke:#2171B5
  classDef backend fill:#E8954E,color:#fff,stroke:#C7622B
  classDef pkg fill:#5BAD72,color:#fff,stroke:#3A8A50
  class docs_site,shop app
  class convex backend
  class forms,test,ui,util pkg`);
  });

  it('puts the configured projects first, in their order, with their descriptions', () => {
    const lines = moduleDependencies(workspace, { modules: { ui: 'the "kit"', shop: '', 'shop-e2e': 'browser tests' }, exclude: [] }, 'convex').split('\n');
    expect(lines.slice(2, 6)).toEqual([
      '  ui["@demo/ui (the #quot;kit#quot;)"]',
      '  shop["apps/shop"]',
      '  shop_e2e["apps/shop-e2e (browser tests)"]',
      '  docs_site["apps/docs"]',
    ]);
  });

  it('leaves out an excluded project with its edges, and an excluded edge alone', () => {
    const text = moduleDependencies(workspace, { modules: {}, exclude: ['test', 'ui->util'] }, 'convex');
    expect(text).not.toContain('test');
    expect(text).not.toContain('ui --> util');
    expect(text).toContain('forms --> util');
  });

  it('refuses a configuration that names what is no longer there', () => {
    expect(() => moduleDependencies(workspace, { modules: { gone: 'x' }, exclude: [] })).toThrow('names "gone"');
    expect(() => moduleDependencies(workspace, { modules: {}, exclude: ['gone'] })).toThrow('names "gone"');
    expect(() => moduleDependencies(workspace, { modules: {}, exclude: ['util -> ui'] })).toThrow('excludes "util -> ui"');
  });

  it('has no backend class without a backend', () => {
    const text = moduleDependencies(workspace, none);
    expect(text).not.toContain('backend');
    expect(text).toContain('  class convex,forms,test,ui,util pkg');
  });
});
