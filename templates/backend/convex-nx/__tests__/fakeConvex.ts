/**
 * A shared in-memory Convex backend for tests, ported from tinybear (MON-600).
 *
 * The hand-rolled ctx mocks most suites use (`testUtils.ts`) accept any table,
 * any index name and any range, and the suites call `handler` directly, so the
 * `args` and `returns` validators never run. A wrong index, a wrong field or a
 * flipped `gte` passes every one of those tests. This fake is strict exactly
 * where they are blind:
 *
 * - `db.query(table)` must name a table in schema.ts.
 * - `withIndex(name, range)` must name an index of that table, and the range must
 *   follow Convex's rules: equalities on the index fields in order, then at most
 *   one lower and one upper bound on the next field. The range is then applied
 *   (`eq`, `gt`, `gte`, `lt`, `lte`, compared the way Convex orders values) and
 *   rows come back in index order, reversed by `order('desc')`.
 * - `filter` evaluates `q.field`, `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `and`,
 *   `or` and `not`.
 * - Every write, and every seeded row, is checked against the table's validator.
 * - `run(fn, args)` checks `args` against the function's validator and the result
 *   against `returns`, and gives the handler the context its kind gets: a query
 *   cannot write, an action has no `db`, a mutation that throws is rolled back.
 * - `ctx.runQuery`, `runMutation` and `runAction` call the functions the test
 *   registered, through the same validators, and fail loudly for any other.
 * - `getAuthUserId` reads the identity `run` was given, as the real library does.
 *
 * Adopting it in a suite (see emailLocale.test.ts for a worked example):
 *
 *   import * as emailLocale from '../emailLocale';
 *   const t = fakeConvex({ functions: { emailLocale } });
 *   await t.run(emailLocale.storeLocale, { email: 'a@example.com', locale: 'en' });
 *   expect(await t.run(emailLocale.getLocale, { email: 'a@example.com' })).toBe('en');
 *
 * Ids are only the ones this backend issued (from `insert`, or an `_id` given to
 * a seeded row), so a made-up id or another table's id fails `v.id(...)` the way
 * it fails in Convex. Do not `jest.mock('../_generated/api')` in a suite that
 * uses this: the shared proxy mock names each reference `module/function`, which
 * is how `runQuery` finds the registered function.
 *
 * Why not `convex-test`: it is ESM-only, finds functions with Vite's
 * `import.meta.glob`, and needs the real `_generated/server`. This repo's Jest
 * runs CommonJS and maps `_generated/server` to a mock for all 71 suites, so
 * adopting it means a second Jest project in ESM mode (or Vitest). That is a
 * bigger move than the money, quota and auth tests needed; this file plugs
 * into the existing setup instead.
 */
import { asObjectValidator, compareValues } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import schema from '../schema';
import { FUNCTION_KIND, type FunctionKind } from './mocks/generated_server';
import { refName } from './testUtils';

type Row = { _id: string; _creationTime: number; [field: string]: unknown };
type Fields = Record<string, unknown>;
type FunctionDef = { args?: unknown; returns?: unknown; handler: (ctx: any, args: any) => unknown };
type Registered = FunctionDef | ((args: any) => unknown);
type Identity = { subject: string; tokenIdentifier: string; issuer: string } | null;
type IndexDef = { name: string; fields: string[] };
type Bound = { field: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: unknown };
type Range = { eqs: Array<[string, unknown]>; lower: Bound | null; upper: Bound | null };

export type ScheduledCall = { id: string; name: string; args: unknown; delayMs?: number; runAt?: number };

/** Tables Convex creates itself. Their rows are not validated against schema.ts. */
const SYSTEM_TABLES = new Set(['_storage', '_scheduled_functions']);

const TOKEN_SUB_CLAIM_DIVIDER = '|';

const userTables = schema.tables as unknown as Record<string, { validator: unknown; ' indexes'(): Array<{ indexDescriptor: string; fields: string[] }> }>;

function indexesOf(table: string): IndexDef[] {
  const declared = userTables[table]?.[' indexes']().map((i) => ({ name: i.indexDescriptor, fields: [...i.fields] })) ?? [];
  // Convex's built-in indexes, on every table.
  return [{ name: 'by_creation_time', fields: [] }, { name: 'by_id', fields: ['_id'] }, ...declared];
}

const fieldOf = (row: Fields, fieldPath: string): unknown =>
  fieldPath.split('.').reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Fields)[key] : undefined), row);

const show = (value: unknown): string => {
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));
  } catch {
    return String(value);
  }
};

// Realm-agnostic on purpose: `structuredClone` hands back objects built from
// Node's own Object.prototype, not the Jest sandbox's, so an identity check
// against `Object.prototype` would call every cloned object "not an object".
const isPlainObject = (value: unknown): value is Fields => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
};

const isBytes = (value: unknown): boolean => Object.prototype.toString.call(value) === '[object ArrayBuffer]';

/**
 * Checks `value` against a Convex validator. Returns what is wrong, or null.
 * Object fields set to `undefined` count as absent, as they do in Convex.
 */
export function checkValue(validator: any, value: unknown, at: string, idTableOf: (id: string) => string | undefined): string | null {
  switch (validator.kind) {
    case 'id': {
      if (typeof value !== 'string') return `${at} must be an id of "${validator.tableName}", got ${show(value)}`;
      const table = idTableOf(value);
      if (table === validator.tableName) return null;
      return `${at} must be an id of "${validator.tableName}", got ${table ? `an id of "${table}"` : `"${value}", which this backend never issued`}`;
    }
    case 'string':
      return typeof value === 'string' ? null : `${at} must be a string, got ${show(value)}`;
    case 'float64':
      return typeof value === 'number' ? null : `${at} must be a number, got ${show(value)}`;
    case 'int64':
      return typeof value === 'bigint' ? null : `${at} must be a bigint, got ${show(value)}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${at} must be a boolean, got ${show(value)}`;
    case 'null':
      return value === null ? null : `${at} must be null, got ${show(value)}`;
    case 'bytes':
      return isBytes(value) ? null : `${at} must be bytes, got ${show(value)}`;
    case 'any':
      return value === undefined ? `${at} is missing` : null;
    case 'literal':
      return value === validator.value ? null : `${at} must be ${show(validator.value)}, got ${show(value)}`;
    case 'array': {
      if (!Array.isArray(value)) return `${at} must be an array, got ${show(value)}`;
      for (let i = 0; i < value.length; i++) {
        const problem = checkValue(validator.element, value[i], `${at}[${i}]`, idTableOf);
        if (problem) return problem;
      }
      return null;
    }
    case 'record': {
      if (!isPlainObject(value)) return `${at} must be an object, got ${show(value)}`;
      for (const [key, item] of Object.entries(value)) {
        if (item === undefined) continue;
        const problem =
          checkValue(validator.key, key, `${at} key "${key}"`, idTableOf) ??
          checkValue(validator.value, item, `${at}.${key}`, idTableOf);
        if (problem) return problem;
      }
      return null;
    }
    case 'object': {
      if (!isPlainObject(value)) return `${at} must be an object, got ${show(value)}`;
      for (const [field, fieldValidator] of Object.entries(validator.fields as Record<string, any>)) {
        const item = value[field];
        if (item === undefined) {
          if (fieldValidator.isOptional === 'optional') continue;
          return `${at}.${field} is required`;
        }
        const problem = checkValue(fieldValidator, item, `${at}.${field}`, idTableOf);
        if (problem) return problem;
      }
      for (const [field, item] of Object.entries(value)) {
        if (item !== undefined && !(field in validator.fields)) return `${at}.${field} is not in the validator`;
      }
      return null;
    }
    case 'union': {
      const problems = (validator.members as unknown[]).map((member) => checkValue(member, value, at, idTableOf));
      if (problems.some((problem) => problem === null)) return null;
      return `${at} matches none of the union's members: ${problems.join('; ')}`;
    }
    default:
      return null;
  }
}

class FilterExpr {
  constructor(readonly evaluate: (row: Fields) => unknown) {}
}

const valueIn = (operand: unknown, row: Fields): unknown => (operand instanceof FilterExpr ? operand.evaluate(row) : operand);

const compareExpr = (accept: (order: number) => boolean) => (a: unknown, b: unknown) =>
  new FilterExpr((row) => accept(compareValues(valueIn(a, row) as any, valueIn(b, row) as any)));

const unsupported = (name: string) => () => {
  throw new Error(`fakeConvex: q.${name}() in a filter is not supported yet; add it to fakeConvex.ts`);
};

const filterBuilder = {
  field: (fieldPath: string) => new FilterExpr((row) => fieldOf(row, fieldPath)),
  eq: compareExpr((order) => order === 0),
  neq: compareExpr((order) => order !== 0),
  lt: compareExpr((order) => order < 0),
  lte: compareExpr((order) => order <= 0),
  gt: compareExpr((order) => order > 0),
  gte: compareExpr((order) => order >= 0),
  and: (...exprs: unknown[]) => new FilterExpr((row) => exprs.every((expr) => valueIn(expr, row) === true)),
  or: (...exprs: unknown[]) => new FilterExpr((row) => exprs.some((expr) => valueIn(expr, row) === true)),
  not: (expr: unknown) => new FilterExpr((row) => valueIn(expr, row) !== true),
  add: unsupported('add'),
  sub: unsupported('sub'),
  mul: unsupported('mul'),
  div: unsupported('div'),
  mod: unsupported('mod'),
  neg: unsupported('neg'),
};

/** Builds a `withIndex` range the way Convex's IndexRangeBuilder allows, or throws. */
function buildRange(table: string, index: IndexDef, build?: (q: any) => unknown): Range {
  // Every index ends in `_creationTime` (by_id aside, whose `_id` is unique anyway).
  const fields = index.name === 'by_id' ? index.fields : [...index.fields, '_creationTime'];
  const where = `withIndex('${index.name}') on "${table}" [${fields.join(', ')}]`;
  const range: Range = { eqs: [], lower: null, upper: null };
  const nextField = () => fields[range.eqs.length];
  const mustBeNext = (field: string, op: string) => {
    if (field !== nextField()) {
      throw new Error(`${where}: ${op}('${field}') must be on '${nextField() ?? '(no field left)'}'; index fields are compared in order`);
    }
  };
  const lowerBound = (op: 'gt' | 'gte') => (field: string, value: unknown) => {
    if (range.lower || range.upper) throw new Error(`${where}: ${op}('${field}') after another bound; a range has one lower bound, then one upper bound`);
    mustBeNext(field, op);
    range.lower = { field, op, value };
    return builder;
  };
  const upperBound = (op: 'lt' | 'lte') => (field: string, value: unknown) => {
    if (range.upper) throw new Error(`${where}: ${op}('${field}') after another upper bound`);
    if (range.lower) {
      if (field !== range.lower.field) {
        throw new Error(`${where}: ${op}('${field}') must bound the same field as ${range.lower.op}('${range.lower.field}')`);
      }
    } else {
      mustBeNext(field, op);
    }
    range.upper = { field, op, value };
    return builder;
  };
  const builder = {
    eq: (field: string, value: unknown) => {
      if (range.lower || range.upper) throw new Error(`${where}: eq('${field}') after a range bound`);
      mustBeNext(field, 'eq');
      range.eqs.push([field, value]);
      return builder;
    },
    gt: lowerBound('gt'),
    gte: lowerBound('gte'),
    lt: upperBound('lt'),
    lte: upperBound('lte'),
  };
  if (build && build(builder) !== builder) throw new Error(`${where}: the range callback must return the builder`);
  return range;
}

function inRange(row: Row, range: Range): boolean {
  for (const [field, value] of range.eqs) {
    if (compareValues(fieldOf(row, field) as any, value as any) !== 0) return false;
  }
  const { lower, upper } = range;
  if (lower) {
    const order = compareValues(fieldOf(row, lower.field) as any, lower.value as any);
    if (lower.op === 'gt' ? order <= 0 : order < 0) return false;
  }
  if (upper) {
    const order = compareValues(fieldOf(row, upper.field) as any, upper.value as any);
    if (upper.op === 'lt' ? order >= 0 : order > 0) return false;
  }
  return true;
}

export function fakeConvex(options: { seed?: Record<string, Fields[]>; functions?: Record<string, unknown> } = {}) {
  let tables = new Map<string, Row[]>();
  const idTable = new Map<string, string>();
  const registry = new Map<string, Registered>();
  const scheduled: ScheduledCall[] = [];
  let lastCreationTime = 0;
  let idCounter = 0;

  const idTableOf = (id: string) => idTable.get(id);
  const clone = <T>(value: T): T => structuredClone(value);

  const assertTable = (table: string, action: string) => {
    if (!(table in userTables) && !SYSTEM_TABLES.has(table)) throw new Error(`fakeConvex: ${action} on "${table}", which is not a table in schema.ts`);
  };
  const rowsOf = (table: string): Row[] => {
    if (!tables.has(table)) tables.set(table, []);
    return tables.get(table)!;
  };
  const locate = (id: unknown, action: string): { table: string; rows: Row[]; at: number } => {
    const table = typeof id === 'string' ? idTable.get(id) : undefined;
    if (!table) throw new Error(`fakeConvex: ${action}(${show(id)}): not an id this backend issued`);
    const rows = rowsOf(table);
    const at = rows.findIndex((row) => row._id === id);
    if (at === -1) throw new Error(`fakeConvex: ${action}(${show(id)}): no such document in "${table}" (deleted?)`);
    return { table, rows, at };
  };
  const validateDocument = (table: string, doc: Fields) => {
    if (SYSTEM_TABLES.has(table)) return;
    const { _id, _creationTime, ...fields } = doc;
    const problem = checkValue(userTables[table].validator, fields, `"${table}" document`, idTableOf);
    if (problem) throw new Error(`fakeConvex: the document does not match schema.ts: ${problem}`);
  };
  const withoutUndefined = (value: Fields): Fields =>
    Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined));

  function insertRow(table: string, value: Fields): string {
    assertTable(table, 'insert');
    const { _id: givenId, _creationTime: givenTime, ...fields } = value;
    const doc = withoutUndefined(clone(fields));
    validateDocument(table, doc);
    const id = typeof givenId === 'string' ? givenId : `${table}:${++idCounter}`;
    if (idTable.has(id)) throw new Error(`fakeConvex: id "${id}" is already used`);
    idTable.set(id, table);
    lastCreationTime = typeof givenTime === 'number' ? givenTime : Math.max(Date.now(), lastCreationTime + 0.001);
    rowsOf(table).push({ ...doc, _id: id, _creationTime: lastCreationTime });
    return id;
  }

  function query(table: string, source: () => Row[]) {
    let range: Range | null = null;
    let indexFields: string[] = ['_creationTime'];
    let started = false;
    let order: 'asc' | 'desc' | null = null;
    const predicates: FilterExpr[] = [];

    const results = (): Row[] => {
      const matching = source().filter((row) => (range ? inRange(row, range) : true) && predicates.every((p) => p.evaluate(row) === true));
      matching.sort((a, b) => {
        for (const field of indexFields) {
          const byField = compareValues(fieldOf(a, field) as any, fieldOf(b, field) as any);
          if (byField !== 0) return byField;
        }
        return 0;
      });
      return (order === 'desc' ? matching.reverse() : matching).map(clone);
    };

    const q = {
      withIndex(name: string, build?: (q: any) => unknown) {
        if (started) throw new Error(`fakeConvex: withIndex('${name}') must come straight after db.query('${table}')`);
        started = true;
        const index = indexesOf(table).find((candidate) => candidate.name === name);
        if (!index) {
          throw new Error(`fakeConvex: "${table}" has no index '${name}' in schema.ts (it has: ${indexesOf(table).map((i) => i.name).join(', ')})`);
        }
        range = buildRange(table, index, build);
        indexFields = name === 'by_id' ? index.fields : [...index.fields, '_creationTime'];
        return q;
      },
      fullTableScan() {
        started = true;
        return q;
      },
      order(direction: 'asc' | 'desc') {
        if (order !== null) throw new Error(`fakeConvex: order() called twice on "${table}"`);
        started = true;
        order = direction;
        return q;
      },
      filter(build: (q: typeof filterBuilder) => unknown) {
        started = true;
        const expr = build(filterBuilder);
        predicates.push(expr instanceof FilterExpr ? expr : new FilterExpr(() => expr));
        return q;
      },
      async collect() {
        return results();
      },
      async take(n: number) {
        return results().slice(0, n);
      },
      async first() {
        return results()[0] ?? null;
      },
      async unique() {
        const rows = results();
        if (rows.length > 1) throw new Error(`fakeConvex: unique() on "${table}" matched ${rows.length} documents`);
        return rows[0] ?? null;
      },
      async paginate({ numItems, cursor }: { numItems: number; cursor: string | null }) {
        const rows = results();
        const start = cursor ? Number(cursor) : 0;
        const end = start + numItems;
        return { page: rows.slice(start, end), isDone: end >= rows.length, continueCursor: String(Math.min(end, rows.length)) };
      },
      async *[Symbol.asyncIterator]() {
        yield* results();
      },
    };
    return q;
  }

  const reader = {
    get: async (id: string) => {
      const table = typeof id === 'string' ? idTable.get(id) : undefined;
      if (!table) throw new Error(`fakeConvex: db.get(${show(id)}): not an id this backend issued`);
      if (SYSTEM_TABLES.has(table)) throw new Error(`fakeConvex: db.get(${show(id)}) on a system table; use db.system.get`);
      const row = rowsOf(table).find((candidate) => candidate._id === id);
      return row ? clone(row) : null;
    },
    query: (table: string) => {
      assertTable(table, 'db.query');
      if (SYSTEM_TABLES.has(table)) throw new Error(`fakeConvex: db.query('${table}') on a system table; use db.system.query`);
      return query(table, () => rowsOf(table));
    },
    normalizeId: (table: string, id: string) => (idTable.get(id) === table ? id : null),
    system: {
      get: async (id: string) => {
        const table = idTable.get(id);
        if (!table || !SYSTEM_TABLES.has(table)) return null;
        const row = rowsOf(table).find((candidate) => candidate._id === id);
        return row ? clone(row) : null;
      },
      query: (table: string) => query(table, () => rowsOf(table)),
    },
  };

  const writer = {
    ...reader,
    insert: async (table: string, value: Fields) => {
      if ('_id' in value || '_creationTime' in value) throw new Error('fakeConvex: insert() must not set _id or _creationTime');
      if (SYSTEM_TABLES.has(table)) throw new Error(`fakeConvex: insert into system table "${table}"`);
      return insertRow(table, value);
    },
    patch: async (id: string, value: Fields) => {
      const { table, rows, at } = locate(id, 'db.patch');
      const next: Fields = { ...rows[at] };
      for (const [field, item] of Object.entries(clone(value))) {
        if (field === '_id' || field === '_creationTime') {
          if (item !== next[field]) throw new Error(`fakeConvex: db.patch cannot change ${field}`);
          continue;
        }
        if (item === undefined) delete next[field];
        else next[field] = item;
      }
      validateDocument(table, next);
      rows[at] = next as Row;
    },
    replace: async (id: string, value: Fields) => {
      const { table, rows, at } = locate(id, 'db.replace');
      const { _id, _creationTime, ...fields } = clone(value);
      const next = { ...withoutUndefined(fields), _id: rows[at]._id, _creationTime: rows[at]._creationTime };
      validateDocument(table, next);
      rows[at] = next;
    },
    delete: async (id: string) => {
      const { rows, at } = locate(id, 'db.delete');
      rows.splice(at, 1);
    },
  };

  const readOnly = (method: string) => async () => {
    throw new Error(`fakeConvex: db.${method}() in a query; queries are read-only`);
  };
  const queryDb = { ...reader, insert: readOnly('insert'), patch: readOnly('patch'), replace: readOnly('replace'), delete: readOnly('delete') };

  const storage = {
    getUrl: async (id: string) => (idTable.get(id) === '_storage' && rowsOf('_storage').some((row) => row._id === id) ? `https://storage.test/${id}` : null),
    getMetadata: async (id: string) => reader.system.get(id),
    delete: async (id: string) => {
      const { rows, at } = locate(id, 'storage.delete');
      rows.splice(at, 1);
    },
    store: async () => insertRow('_storage', { sha256: 'test', size: 0 }),
  };

  const schedule = (ref: unknown, args: unknown, when: { delayMs?: number; runAt?: number }) => {
    const name = refName(ref);
    const target = registry.get(name);
    if (target && typeof target !== 'function') checkArgs(target, args ?? {}, name);
    const id = insertRow('_scheduled_functions', { name, args: [args ?? {}], state: { kind: 'pending' } });
    scheduled.push({ id, name, args: clone(args ?? {}), ...when });
    return id;
  };
  const scheduler = {
    runAfter: async (delayMs: number, ref: unknown, args?: unknown) => schedule(ref, args, { delayMs }),
    runAt: async (runAt: number | Date, ref: unknown, args?: unknown) => schedule(ref, args, { runAt: Number(runAt) }),
    cancel: async (id: string) => {
      const at = scheduled.findIndex((call) => call.id === id);
      if (at >= 0) scheduled.splice(at, 1);
    },
  };

  function checkArgs(def: FunctionDef, args: unknown, name: string) {
    if (def.args === undefined) return;
    const problem = checkValue(asObjectValidator(def.args as any), args, 'args', idTableOf);
    if (problem) throw new Error(`ArgumentValidationError in ${name}: ${problem}`);
  }

  const kindOf = (def: unknown): FunctionKind | undefined =>
    def !== null && typeof def === 'object' ? (def as Record<symbol, FunctionKind | undefined>)[FUNCTION_KIND] : undefined;

  function contextFor(kind: FunctionKind['kind'], identity: Identity) {
    const auth = { getUserIdentity: async () => identity };
    const runQuery = (ref: unknown, args?: unknown) => call(ref, args, 'query', identity);
    const runMutation = (ref: unknown, args?: unknown) => call(ref, args, 'mutation', identity);
    const runAction = (ref: unknown, args?: unknown) => call(ref, args, 'action', identity);
    if (kind === 'query') return { db: queryDb, auth, storage: { getUrl: storage.getUrl, getMetadata: storage.getMetadata }, runQuery };
    if (kind === 'mutation') return { db: writer, auth, storage, scheduler, runQuery, runMutation };
    return { auth, storage, scheduler, runQuery, runMutation, runAction };
  }

  async function execute(def: unknown, args: unknown, identity: Identity, name: string, expected?: FunctionKind['kind']): Promise<unknown> {
    const meta = kindOf(def);
    if (!meta) throw new Error(`fakeConvex: ${name} is not a function built by the mocked _generated/server`);
    if (expected && meta.kind !== expected) throw new Error(`fakeConvex: ${name} is a ${meta.kind}, called as a ${expected}`);
    if (meta.kind === 'httpAction') throw new Error(`fakeConvex: ${name} is an httpAction; call it with t.actionContext() and a Request instead`);
    const fn = def as FunctionDef;
    // Convex serialises arguments: the handler gets its own copy.
    const ownArgs = clone(args ?? {});
    checkArgs(fn, ownArgs, name);
    const ctx = contextFor(meta.kind, identity);
    let result: unknown;
    if (meta.kind === 'mutation') {
      // A mutation is one transaction: if it throws, neither its writes nor
      // the functions it scheduled happen.
      const snapshot = new Map([...tables].map(([table, rows]) => [table, clone(rows)]));
      const scheduledBefore = scheduled.length;
      try {
        result = await fn.handler(ctx, ownArgs);
      } catch (error) {
        tables = snapshot;
        scheduled.splice(scheduledBefore);
        throw error;
      }
    } else {
      result = await fn.handler(ctx, ownArgs);
    }
    // A handler that returns nothing returns null to its caller.
    const returned = result === undefined ? null : result;
    if (fn.returns !== undefined) {
      const problem = checkValue(fn.returns, returned, 'return value', idTableOf);
      if (problem) throw new Error(`ReturnsValidationError in ${name}: ${problem}`);
    }
    return clone(returned);
  }

  async function call(ref: unknown, args: unknown, expected: FunctionKind['kind'], identity: Identity): Promise<unknown> {
    const name = refName(ref);
    const target = registry.get(name);
    if (target === undefined) throw new Error(`fakeConvex: no function registered for "${name}"; pass it (or a stub) in \`functions\``);
    if (typeof target === 'function') return clone(await target(clone(args ?? {})));
    return execute(target, args, identity, name, expected);
  }

  function register(name: string, value: unknown) {
    if (typeof value === 'function' || kindOf(value)) {
      registry.set(name, value as Registered);
      return;
    }
    for (const [exportName, exported] of Object.entries(value as Record<string, unknown>)) {
      if (kindOf(exported)) registry.set(`${name}/${exportName}`, exported as FunctionDef);
    }
  }

  // Mirrors @convex-dev/auth's own getAuthUserId: the user id is the part of
  // the identity's subject before the session id.
  (getAuthUserId as unknown as jest.Mock).mockImplementation(async (ctx: { auth: { getUserIdentity(): Promise<Identity> } }) => {
    const identity = await ctx.auth.getUserIdentity();
    return identity === null ? null : identity.subject.split(TOKEN_SUB_CLAIM_DIVIDER)[0];
  });

  for (const [name, value] of Object.entries(options.functions ?? {})) register(name, value);
  for (const [table, rows] of Object.entries(options.seed ?? {})) for (const row of rows) insertRow(table, row);

  const identityOf = (userId: string | null): Identity =>
    userId === null ? null : { subject: `${userId}${TOKEN_SUB_CLAIM_DIVIDER}session`, tokenIdentifier: `test|${userId}`, issuer: 'test' };

  return {
    /**
     * Runs a function as Convex would: validated args, the context its kind
     * gets, validated result. `userId` signs the call in as that user.
     */
    run: (fn: unknown, args: unknown = {}, { userId = null }: { userId?: string | null } = {}) =>
      execute(fn, args, identityOf(userId), 'run()'),
    /**
     * The context an action gets, for code that is not a function definition:
     * an `httpAction` handler, which reads a Request rather than validated args
     * (`await handler(t.actionContext(), request)`). Signed out by default, as a
     * webhook is.
     */
    actionContext: ({ userId = null }: { userId?: string | null } = {}) => contextFor('action', identityOf(userId)),
    /** Seeds a row, validated against schema.ts. May set `_id` and `_creationTime`. */
    insert: (table: string, value: Fields) => insertRow(table, value),
    /** A copy of every row in `table`, in insertion order. */
    rows: (table: string): Row[] => clone(rowsOf(table)),
    /** A copy of the document, or null once deleted. */
    doc: (id: string): Row | null => {
      const table = idTable.get(id);
      const row = table ? rowsOf(table).find((candidate) => candidate._id === id) : undefined;
      return row ? clone(row) : null;
    },
    /** Registers a function definition, a module of them, or a stub handler under `module/function`. */
    register,
    /** Every `scheduler.runAfter` / `runAt` call that has not been cancelled. */
    scheduled,
  };
}

export type FakeConvex = ReturnType<typeof fakeConvex>;
