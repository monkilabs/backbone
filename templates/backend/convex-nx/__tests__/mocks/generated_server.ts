// Each wrapper hands back the config it was given, so suites call
// `mod.fn.handler(ctx, args)` directly. It also tags the config with the
// function's kind and visibility, so the shared fake backend
// (`../fakeConvex.ts`) can give a handler the context Convex would (no db in
// an action, no writes in a query) and tell public functions from internal
// ones. The tag is a non-enumerable symbol: a suite that compares or spreads a
// definition still sees exactly the config it passed.
export const FUNCTION_KIND = Symbol.for('convex.test.functionKind');

export type FunctionKind = {
  kind: 'query' | 'mutation' | 'action' | 'httpAction';
  visibility: 'public' | 'internal';
};

const define = (kind: FunctionKind['kind'], visibility: FunctionKind['visibility']) => (cfg: any) => {
  Object.defineProperty(cfg, FUNCTION_KIND, { value: { kind, visibility }, configurable: true });
  return cfg;
};

export const action = define('action', 'public');
export const httpAction = define('httpAction', 'public');
export const internalAction = define('action', 'internal');
export const internalMutation = define('mutation', 'internal');
export const internalQuery = define('query', 'internal');
export const mutation = define('mutation', 'public');
export const query = define('query', 'public');
