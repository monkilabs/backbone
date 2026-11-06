/**
 * Normalise a Convex function reference to its `dir/fn` string, whether the
 * test got a plain-string ref (from a per-file `jest.mock('../_generated/api')`)
 * or the shared proxy mock from `mocks/generated_api.ts` (whose `.name` is the
 * full slash path). Routing ctx mocks on `refName(ref)` instead of comparing
 * `ref` directly makes them robust to which mock wins under jest scheduling —
 * the source of an order-dependent flake. See `mocks/generated_api.ts`.
 */
export function refName(ref: unknown): string {
  if (typeof ref === 'string') return ref;
  const name = (ref as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' ? name : String(ref);
}

type QueryChainOverrides = Partial<{
  first: () => Promise<any>;
  unique: () => Promise<any>;
  collect: () => Promise<any[]>;
  take: (n: number) => Promise<any[]>;
  paginate: (opts: { cursor: string | null; numItems: number }) => Promise<{
    page: any[];
    isDone: boolean;
    continueCursor: string;
  }>;
  /** When true, withIndex() invokes its callback with a mock query-builder stub. */
  invokeWithIndex: boolean;
}>;

export function createQueryChain(overrides: QueryChainOverrides = {}) {
  const chain: any = {
    filter: jest.fn(() => chain),
    order: jest.fn(() => chain),
    first: jest.fn(async () => null),
    unique: jest.fn(async () => null),
    collect: jest.fn(async () => []),
    // A page of what `collect` returns, so paged readers see the same rows.
    take: jest.fn(async (n: number) => (await chain.collect()).slice(0, n)),
    paginate: jest.fn(async () => ({ page: [], isDone: true, continueCursor: '' })),
  };

  if (overrides.invokeWithIndex) {
    const q: any = {};
    for (const op of ['eq', 'lt', 'gt', 'lte', 'gte']) {
      q[op] = jest.fn(() => q);
    }
    chain.withIndex = jest.fn((_name: string, cb: (q: any) => any) => { cb(q); return chain; });
  } else {
    chain.withIndex = jest.fn(() => chain);
  }

  if (overrides.first) chain.first = jest.fn(overrides.first);
  if (overrides.unique) chain.unique = jest.fn(overrides.unique);
  if (overrides.collect) chain.collect = jest.fn(overrides.collect);
  if (overrides.take) chain.take = jest.fn(overrides.take);
  if (overrides.paginate) chain.paginate = jest.fn(overrides.paginate);

  // `for await (const doc of query)` yields what `collect` would return, in that order.
  chain[Symbol.asyncIterator] = async function* () {
    yield* await chain.collect();
  };

  return chain;
}

export function createCtx(overrides: Partial<any> = {}) {
  const db = {
    query: jest.fn(() => createQueryChain()),
    get: jest.fn(async () => null),
    insert: jest.fn(async () => 'new-id'),
    patch: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
    // Stored files exist unless a test says otherwise.
    system: { get: jest.fn(async () => ({})) },
    ...overrides.db,
  };

  const ctx = {
    db,
    storage: {
      delete: jest.fn(async () => undefined),
      getUrl: jest.fn(async () => null),
      store: jest.fn(async () => 'storage-id'),
      getMetadata: jest.fn(async () => null),
      ...overrides.storage,
    },
    scheduler: {
      runAfter: jest.fn(async () => undefined),
      ...overrides.scheduler,
    },
    runQuery: jest.fn(async () => null),
    runMutation: jest.fn(async () => undefined),
    runAction: jest.fn(async () => undefined),
    ...(() => { const { db: _d, storage: _s, scheduler: _sc, ...rest } = overrides; return rest; })(),
  };

  return ctx;
}
