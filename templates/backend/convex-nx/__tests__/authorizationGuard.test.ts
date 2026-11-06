/**
 * A public query, mutation or action can be called by anyone who has the
 * deployment URL, with any arguments. One that takes a document id must check
 * that the caller may touch that document; type-checking cannot tell whether
 * it does.
 *
 * This guard imports every module in convex/, reads each export's kind tag
 * (set by the generated-server mock) and its `args` validator, and fails when
 * a public function whose args take a `v.id(...)`, however deeply nested, has
 * no row in AUTHORIZED, or when a row names something that no longer is one.
 * So a new public function that takes an id cannot ship until someone has
 * written the test of who may call it, and named that test here.
 *
 * No template function takes an id today: they all act on the signed-in user.
 */
import { readdirSync } from 'fs';
import { join } from 'path';
import { asObjectValidator, v } from 'convex/values';
import { FUNCTION_KIND, type FunctionKind } from './mocks/generated_server';

// ESM-only packages this CommonJS Jest cannot load. Only their import-time
// surface is needed: nothing here calls a function. auth.ts wraps the
// provider's options.authorize as it loads, so the stand-in carries one, in
// the shape auth.test.ts gives it.
jest.mock('oslo/crypto', () => ({ generateRandomString: jest.fn(), alphabet: jest.fn() }));
jest.mock('@convex-dev/auth/providers/Password', () => ({
  Password: jest.fn((config: object) => ({ id: 'password', options: { ...config, authorize: async () => null } })),
}));

/**
 * `module.function` → the test that checks who may call it: signed out and as
 * another user refused, the owner allowed. A row without that test is the
 * hole this guard exists to close.
 */
const AUTHORIZED: Record<string, string> = {};

const CONVEX_DIR = join(__dirname, '..');

/**
 * Files that hold no function callable with validated args. http.ts is the
 * router: its handlers read a Request, and http.test.ts pins its routes.
 */
const NOT_FUNCTION_MODULES = new Set(['jest.config.ts', 'convex.config.ts', 'http.ts']);
const NOT_FUNCTION_DIRS = new Set(['__tests__', '_generated', 'node_modules']);

type Module = Record<string, unknown>;

/** Every module under convex/, by the path Convex names it by (`plans`, `dir/file`). */
function loadModules(dir: string, prefix = ''): [string, Module][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry): [string, Module][] => {
    if (entry.isDirectory()) {
      return NOT_FUNCTION_DIRS.has(entry.name) ? [] : loadModules(join(dir, entry.name), `${prefix}${entry.name}/`);
    }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.d.ts') || NOT_FUNCTION_MODULES.has(entry.name)) return [];
    return [[`${prefix}${entry.name.replace(/\.ts$/, '')}`, require(join(dir, entry.name)) as Module]];
  });
}

const kindOf = (value: unknown): FunctionKind | undefined =>
  value !== null && typeof value === 'object'
    ? (value as Record<symbol, FunctionKind | undefined>)[FUNCTION_KIND]
    : undefined;

type AnyValidator = {
  kind: string;
  tableName?: string;
  fields?: Record<string, AnyValidator>;
  element?: AnyValidator;
  key?: AnyValidator;
  value?: AnyValidator;
  members?: AnyValidator[];
};

/** The tables a validator names an id of, however deep. */
function idTables(validator: AnyValidator | undefined, found = new Set<string>()): Set<string> {
  switch (validator?.kind) {
    case 'id':
      found.add(validator.tableName ?? '?');
      break;
    case 'object':
      for (const field of Object.values(validator.fields ?? {})) idTables(field, found);
      break;
    case 'array':
      idTables(validator.element, found);
      break;
    case 'record':
      idTables(validator.key, found);
      idTables(validator.value, found);
      break;
    case 'union':
      for (const member of validator.members ?? []) idTables(member, found);
      break;
  }
  return found;
}

const argsTakeAnId = (args: unknown): boolean =>
  args !== undefined &&
  idTables(asObjectValidator(args as Parameters<typeof asObjectValidator>[0]) as unknown as AnyValidator).size > 0;

/** `module.function` for every public query, mutation and action, and whether its args take an id. */
function publicFunctions(): { name: string; takesId: boolean }[] {
  const found: { name: string; takesId: boolean }[] = [];
  for (const [moduleName, module] of loadModules(CONVEX_DIR)) {
    for (const [exportName, exported] of Object.entries(module)) {
      const kind = kindOf(exported);
      if (!kind || kind.visibility !== 'public' || kind.kind === 'httpAction') continue;
      found.push({ name: `${moduleName}.${exportName}`, takesId: argsTakeAnId((exported as { args?: unknown }).args) });
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

describe('authorization guard', () => {
  it('finds an id however deeply the args nest it', () => {
    // No real function takes an id yet, so without this the guard could pass
    // because it sees none at all.
    expect(argsTakeAnId({ userId: v.id('users') })).toBe(true);
    expect(argsTakeAnId(v.object({ ids: v.optional(v.array(v.union(v.null(), v.id('users')))) }))).toBe(true);
    expect(argsTakeAnId({ byUser: v.record(v.id('users'), v.string()) })).toBe(true);
    expect(argsTakeAnId({ email: v.string(), code: v.optional(v.string()) })).toBe(false);
    expect(argsTakeAnId(undefined)).toBe(false);
  });

  it('sees the public functions and none of the internal ones', () => {
    const names = publicFunctions().map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['userSettings.getSettings', 'plans.cancelPlan']));
    expect(names).not.toContain('rateLimit.guard');
  });

  it('has a row for every public function that takes a document id, and none for anything else', () => {
    const takingIds = publicFunctions()
      .filter((f) => f.takesId)
      .map((f) => f.name);
    expect({
      missingARow: takingIds.filter((name) => !(name in AUTHORIZED)),
      notAPublicFunctionTakingAnId: Object.keys(AUTHORIZED).filter((name) => !takingIds.includes(name)),
    }).toEqual({ missingARow: [], notAPublicFunctionTakingAnId: [] });
  });
});
