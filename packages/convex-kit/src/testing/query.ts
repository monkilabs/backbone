import { convexToJson, jsonToConvex, type JSONValue, type Value } from 'convex/values';
import { compare, expressionOf, fieldOf, filterBuilder, type FilterExpression } from './filter.js';
import { charge, type ReadMeter } from './meter.js';
import { buildRange, inRange, orderedFields, type Range, type RangeBuilder } from './range.js';
import type { Row, Store } from './store.js';
import { copy, isPlainObject, show } from './values.js';

type Order = 'asc' | 'desc';
type Plan = { indexName: string; indexFields: readonly string[]; range: Range | null; order: Order | null; predicates: FilterExpression[] };
type PaginationOptions = { numItems: number; cursor: string | null };
type Page = { page: Row[]; isDone: boolean; continueCursor: string };

export type Query = {
  order(direction: Order): Query;
  filter(build: (q: typeof filterBuilder) => unknown): Query;
  collect(): Promise<Row[]>;
  take(n: number): Promise<Row[]>;
  first(): Promise<Row | null>;
  unique(): Promise<Row | null>;
  paginate(options: PaginationOptions): Promise<Page>;
  withIndex(name: string, build?: (q: RangeBuilder) => unknown): Query;
  [Symbol.asyncIterator](): AsyncGenerator<Row, void, undefined>;
};

export type QueryInitializer = Query & {
  fullTableScan(): Query;
  withSearchIndex(name: string): never;
};

// `undefined` (a missing field) is kept apart from null: Convex orders them apart.
const toWire = (value: unknown): JSONValue => (value === undefined ? { missing: true } : { value: convexToJson(value as Value) });
const fromWire = (part: unknown): unknown => (isPlainObject(part) && 'value' in part ? jsonToConvex(part['value'] as JSONValue) : undefined);

const compareKeys = (a: readonly unknown[], b: readonly unknown[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const order = compare(a[i], b[i]);
    if (order !== 0) return order;
  }
  return 0;
};

/** What `db.query(table)` gives: `rows` is what the transaction sees of the table. */
export function createQuery(store: Store, table: string, rows: () => readonly Row[], meter: ReadMeter | null): QueryInitializer {
  function build(plan: Plan, state = { used: false }): Query {
    // Convex runs a query object once.
    const use = (method: string) => {
      if (state.used) throw new Error(`fakeConvex: ${method}() on a query of "${table}" that was chained or read before; Convex refuses that, so build the query again`);
      state.used = true;
    };
    const { range, order, indexName, indexFields, predicates } = plan;
    const keyOf = (row: Row) => [...indexFields.map((field) => fieldOf(row, field)), store.orderOf(row._id)];
    const passes = (row: Row) => predicates.every((predicate) => predicate.evaluate(row) === true);

    /** The rows of the index range, in index order (reversed by `order('desc')`), before any filter. */
    const ordered = (): Row[] => {
      const keyed = rows()
        .filter((row) => (range ? inRange(row, range) : true))
        .map((row) => ({ row, key: keyOf(row) }));
      keyed.sort((a, b) => compareKeys(a.key, b.key));
      if (order === 'desc') keyed.reverse();
      return keyed.map(({ row }) => row);
    };
    /** Walks `source` as Convex scans it, until `limit` rows have passed the filter: every row read counts, the rejected ones included. */
    const scan = (source: readonly Row[], limit = Infinity): Row[] => {
      const read: Row[] = [];
      const kept: Row[] = [];
      for (const row of source) {
        if (kept.length >= limit) break;
        read.push(row);
        if (passes(row)) kept.push(row);
      }
      charge(meter, read, 1);
      return kept;
    };
    const take = (n: number) => scan(ordered(), n).map(copy);

    /** Convex takes a cursor only from the same query: index, bounds and order. A bound computed from the clock makes another query, and the next page fails. */
    const fingerprint = () =>
      JSON.stringify({
        table,
        indexName,
        eqs: range?.eqs.map(([field, value]) => [field, toWire(value)]) ?? [],
        bounds: [range?.lower, range?.upper].map((bound) => (bound ? [bound.op, bound.field, toWire(bound.value)] : null)),
        order: order ?? 'asc',
      });
    const keyIn = (cursor: string, query: string): unknown[] => {
      try {
        const issued: unknown = JSON.parse(cursor);
        if (isPlainObject(issued) && issued['query'] === query && Array.isArray(issued['key'])) return issued['key'].map(fromWire);
      } catch {
        // Not JSON, so not a cursor from here: refused below.
      }
      throw new Error(`fakeConvex: InvalidCursor: paginate() on "${table}" was given a cursor from a different query (or one it never issued): ${cursor}`);
    };

    return {
      order(direction) {
        use('order');
        if (order !== null) throw new Error(`fakeConvex: order() called twice on "${table}"`);
        return build({ ...plan, order: direction });
      },
      filter(predicate) {
        use('filter');
        return build({ ...plan, predicates: [...predicates, expressionOf(predicate(filterBuilder))] });
      },
      async collect() {
        use('collect');
        return take(Infinity);
      },
      async take(n) {
        use('take');
        if (!Number.isInteger(n) || n < 0) throw new Error(`fakeConvex: take(${show(n)}) on "${table}": the number of documents must be a non-negative integer`);
        return take(n);
      },
      async first() {
        use('first');
        return take(1)[0] ?? null;
      },
      async unique() {
        use('unique');
        const [row, another] = take(2);
        if (another) throw new Error(`fakeConvex: unique() on "${table}" matched more than one document`);
        return row ?? null;
      },
      async paginate(options) {
        use('paginate');
        const { numItems, cursor, ...rest } = options;
        if (typeof numItems !== 'number' || !(numItems >= 0)) throw new Error(`fakeConvex: paginate() on "${table}": numItems must be a positive number, got ${show(numItems)}`);
        for (const option of ['endCursor', 'maximumRowsRead', 'maximumBytesRead']) {
          if (((rest as Record<string, unknown>)[option] ?? null) !== null) throw new Error(`fakeConvex: paginate({ ${option} }) is not supported yet; add it to query.ts in convex-kit`);
        }
        const query = fingerprint();
        const after = (cursor ?? null) === null ? null : keyIn(cursor as string, query);
        const all = ordered();
        // Past the cursor's key: after it in index order, before it in `desc`.
        const remaining = after === null ? all : all.filter((row) => (order === 'desc' ? compareKeys(keyOf(row), after) < 0 : compareKeys(keyOf(row), after) > 0));
        const page = scan(remaining, numItems);
        const last = page.at(-1);
        return {
          page: page.map(copy),
          // Rows left in the range mean another page, although the filter may reject
          // them all: Convex has not read them, so it cannot know. A caller has to cope
          // with an empty last page.
          isDone: page.length < numItems || remaining.at(-1) === last,
          continueCursor: JSON.stringify({ query, key: (last ? keyOf(last) : (after ?? [])).map(toWire) }),
        };
      },
      withIndex(name) {
        throw new Error(`fakeConvex: withIndex('${name}') must come straight after db.query('${table}')`);
      },
      async *[Symbol.asyncIterator]() {
        use('for await');
        // Charged a row at a time, as Convex reads them, so a loop that stops early is not charged for the rest.
        charge(meter, [], 1);
        for (const row of ordered()) {
          charge(meter, [row], 0);
          if (passes(row)) yield copy(row);
        }
      },
    };
  }

  // `db.query(table)` itself may be used again, as in Convex: each use starts a query of its own.
  const wholeTable: Plan = { indexName: 'by_creation_time', indexFields: ['_creationTime'], range: null, order: null, predicates: [] };
  let step: { method: string; state: { used: boolean } } | null = null;
  const chain = (method: string, plan = wholeTable) => {
    step = { method, state: { used: false } };
    return build(plan, step.state);
  };
  const read = (method: string) => {
    // `if (mine) q.filter(…); return q.collect();` reads the whole table in Convex.
    if (step && !step.state.used) throw new Error(`fakeConvex: ${method}() on db.query('${table}') after ${step.method}(), whose result nothing used; each step returns a new query, so go on with that`);
    return build(wholeTable);
  };
  return {
    fullTableScan: () => chain('fullTableScan'),
    withIndex(name, buildFrom) {
      const index = store.indexesOf(table).find((candidate) => candidate.name === name);
      if (!index) throw new Error(`fakeConvex: "${table}" has no index '${name}' in schema.ts (it has: ${store.indexesOf(table).map((i) => i.name).join(', ')})`);
      return chain('withIndex', { ...wholeTable, indexName: name, indexFields: orderedFields(index), range: buildRange(table, index, buildFrom) });
    },
    withSearchIndex(name) {
      throw new Error(`fakeConvex: withSearchIndex('${name}') on "${table}" is not supported yet: this backend has no text search`);
    },
    order: (direction) => chain('order', { ...wholeTable, order: direction }),
    filter: (predicate) => chain('filter', { ...wholeTable, predicates: [expressionOf(predicate(filterBuilder))] }),
    collect: () => read('collect').collect(),
    take: (n) => read('take').take(n),
    first: () => read('first').first(),
    unique: () => read('unique').unique(),
    paginate: (options) => read('paginate').paginate(options),
    [Symbol.asyncIterator]: () => read('for await')[Symbol.asyncIterator](),
  };
}
