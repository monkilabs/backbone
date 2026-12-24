import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { callGraph, convexModules, entityRelationships, functionMap } from '../architecture-convex.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function convex(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'convex '));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe('entityRelationships', () => {
  const schema = `
export default defineSchema({
  users: defineTable({
    name: v.string(),
    age: v.optional(v.number()),
    tags: v.array(v.string()),
    kind: v.union(v.literal('a'), v.literal('b')),
    role: v.optional(roleValidator),
  }).index('by_name', ['name']),
  orders: defineTable({
    user: v.id('users'),
    referrer:
      v.optional(v.id('users')),
    file: v.optional(v.id('_storage')),
  }),
});
`;

  it('lists the tables with their fields, and the references between them', () => {
    expect(entityRelationships(convex({ 'schema.ts': schema }))).toBe(`erDiagram

  USERS {
    string name
    number_opt age
    array tags
    union kind
    unknown_opt role
  }
  ORDERS {
    id_users user
    id__storage_opt file
    id_users referrer
  }

  USERS ||--o{ ORDERS : "user"
  USERS ||--o{ ORDERS : "referrer"`);
  });

  it('says that the auth tables are missing where a schema has them', () => {
    const text = entityRelationships(convex({ 'schema.ts': `import { authTables } from '@convex-dev/auth/server';${schema}` }));
    expect(text.split('\n')[1]).toContain('Auth tables');
  });

  it('says so when there is no schema', () => {
    expect(entityRelationships(convex({}))).toBe('erDiagram\n  %% schema.ts not found');
  });
});

describe('the functions and calls', () => {
  const files = {
    'http.ts': 'export const hook = httpAction(async (ctx) => { await ctx.runMutation(internal.checkout.settle, {}); });',
    'checkout.ts': `
export const start = action({ handler: async (ctx) => {
  await ctx.runQuery(internal.admin.users.find, {});
  await ctx.runMutation(internal.checkout.settle, {});
  await ctx.scheduler.runAfter(0, internal.end.finish, {});
} });
export const settle = internalMutation({});
const hidden = query({});
`,
    'admin/users.ts': 'export const find = internalQuery({});\nexport const list = query({});',
    'end.ts': 'export const finish = internalAction({ handler: (ctx) => ctx.runQuery(api.gone.missing, {}) });',
    // None of these is a module of the deployment.
    '_generated/api.ts': 'export const generated = query({});',
    '__tests__/checkout.test.ts': 'export const inTests = query({});',
    'checkout.test.ts': 'export const beside = query({});',
    'types.d.ts': 'export const declared = query({});',
  };

  it('lists every exported function by module and kind', () => {
    expect(functionMap(convexModules(convex(files)))).toBe(`graph LR

  subgraph admin_users["admin/users"]
    admin_users_find["find [iQ]"]
    admin_users_list["list [Q]"]
  end

  subgraph checkout["checkout"]
    checkout_start["start [A]"]
    checkout_settle["settle [iM]"]
  end

  subgraph end_["end"]
    end__finish["finish [iA]"]
  end

  subgraph http["http"]
    http_hook["hook [HTTP]"]
  end
`);
  });

  it('draws the calls between modules, a folder and a reserved word included', () => {
    expect(callGraph(convexModules(convex(files)))).toBe(`graph TD

  admin_users["admin/users"]
  end_["end"]
  checkout --> admin_users
  checkout --> end_
  http --> checkout`);
  });

  it('says so when there is nothing to draw', () => {
    const modules = convexModules(convex({ 'util.ts': 'export const one = 1;' }));
    expect(functionMap(modules)).toBe('graph LR\n  %% No Convex functions found');
    expect(callGraph(modules)).toBe('graph TD\n  %% No cross-module calls detected');
  });
});
