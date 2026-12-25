import { v } from 'convex/values';
import { describe, expect, it } from 'vitest';
import { fakeConvex, internalQuery, mutation } from './app.mjs';

// The backend is only worth having if it fails where Convex fails. Each test is
// a mistake that hand-written `ctx` mocks let through.

const DAY = 24 * 60 * 60 * 1000;

const ordersSince = internalQuery({
  args: { userId: v.id('users'), since: v.number() },
  returns: v.array(v.number()),
  handler: async (ctx, { userId, since }) => {
    const rows = await ctx.db.query('orders').withIndex('by_user_date', (q) => q.eq('userId', userId).gte('createdAt', since)).collect();
    return rows.map((row) => row.cents);
  },
});

const ordersBetween = internalQuery({
  args: { userId: v.id('users'), from: v.number(), to: v.number() },
  handler: async (ctx, { userId, from, to }) => {
    const rows = await ctx.db.query('orders').withIndex('by_user_date', (q) => q.eq('userId', userId).gt('createdAt', from).lt('createdAt', to)).order('desc').collect();
    return rows.map((row) => row.cents);
  },
});

function seeded() {
  const t = fakeConvex();
  const alice = t.insert('users', { name: 'Alice' });
  const bob = t.insert('users', { name: 'Bob' });
  const now = Date.now();
  t.insert('orders', { userId: alice, createdAt: now - 10 * DAY, cents: 10 });
  t.insert('orders', { userId: alice, createdAt: now - 2 * DAY, cents: 20 });
  t.insert('orders', { userId: alice, createdAt: now - DAY, cents: 30 });
  t.insert('orders', { userId: bob, createdAt: now - DAY, cents: 400 });
  return { t, alice, bob, now };
}

/** Runs a query that breaks a rule its types would catch, as code behind an `any` does. */
const running = (handler: (db: never) => unknown) => {
  const t = fakeConvex();
  t.insert('counters', { name: 'a', start: 1, count: 1 });
  return t.run(internalQuery({ args: {}, handler: async (ctx) => handler(ctx.db as never) }));
};
type LooseQuery = { withIndex(name: string, range?: (q: LooseRange) => LooseRange | undefined): LooseQuery; order(o: string): LooseQuery; filter(f: (q: Record<string, (...a: unknown[]) => unknown>) => unknown): LooseQuery; collect(): unknown; first(): unknown; take(n: unknown): unknown; paginate(o: object): unknown; withSearchIndex(name: string): LooseQuery };
type LooseRange = Record<'eq' | 'gt' | 'gte' | 'lt' | 'lte', (field: string, value: unknown) => LooseRange>;
type LooseDb = { query(table: string): LooseQuery; get(...args: unknown[]): unknown; normalizeId(table: string, id: string): unknown; system: LooseDb };
const loosely = (handler: (db: LooseDb) => unknown) => running(handler as never);

describe('indexes and ranges', () => {
  it('applies eq and gte, so other users and older rows stay out', async () => {
    const { t, alice, now } = seeded();
    expect(await t.run(ordersSince, { userId: alice, since: now - 3 * DAY })).toEqual([20, 30]);
  });

  it('applies gt and lt, in descending index order', async () => {
    const { t, alice, now } = seeded();
    expect(await t.run(ordersBetween, { userId: alice, from: now - 11 * DAY, to: now - 1.5 * DAY })).toEqual([20, 10]);
  });

  it('leaves the bound itself out for gt and lt, and in for gte and lte', async () => {
    const t = fakeConvex();
    for (const start of [1, 2, 3]) t.insert('counters', { name: 'x', start, count: 0 });
    const starts = (lower: 'gt' | 'gte', upper: 'lt' | 'lte') =>
      t.run(internalQuery({ args: {}, handler: async (ctx) => (await ctx.db.query('counters').withIndex('by_start', (q) => q[lower]('start', 1)[upper]('start', 3)).collect()).map((row) => row.start) }));
    expect(await starts('gt', 'lt')).toEqual([2]);
    expect(await starts('gte', 'lte')).toEqual([1, 2, 3]);
  });

  it('orders values of different types as Convex does, a missing field first', async () => {
    const t = fakeConvex();
    for (const value of ['b', 2, null, undefined, true, 'a', 1n]) t.insert('anything', { value });
    const rows = await t.run<Array<{ value?: unknown }>>(internalQuery({ args: {}, handler: async (ctx) => ctx.db.query('anything').withIndex('by_value').collect() }));
    expect(rows.map((row) => row.value)).toEqual([undefined, null, 1n, 2, true, 'a', 'b']);
  });

  it('rejects an index the table does not have, naming the ones it does', async () => {
    await expect(loosely((db) => db.query('plans').withIndex('by_userId').first())).rejects.toThrow(/"plans" has no index 'by_userId'.*by_user/);
  });

  it('rejects a table that is not in the schema, one named like a method of every object included', async () => {
    await expect(loosely((db) => db.query('plan').first())).rejects.toThrow(/"plan", which is not a table in schema.ts/);
    await expect(loosely((db) => db.query('constructor').first())).rejects.toThrow(/"constructor", which is not a table in schema.ts/);
  });

  it.each<[string, (q: LooseRange) => LooseRange | undefined, RegExp]>([
    ['fields out of order', (q) => q.eq('createdAt', 1), /eq\('createdAt'\) must be on 'userId'/],
    ['an equality after a bound', (q) => q.gte('userId', 'a').eq('createdAt', 1), /eq\('createdAt'\) after a range bound/],
    ['two lower bounds', (q) => q.gt('userId', 'a').gte('userId', 'b'), /gte\('userId'\) after another bound/],
    ['two upper bounds', (q) => q.lt('userId', 'b').lte('userId', 'a'), /lte\('userId'\) after another upper bound/],
    ['a lower bound after the upper one', (q) => q.lt('userId', 'b').gt('userId', 'a'), /gt\('userId'\) after another bound/],
    ['bounds on two fields', (q) => q.gt('userId', 'a').lt('createdAt', 1), /must bound the same field as gt\('userId'\)/],
    ['more fields than the index has', (q) => q.eq('userId', 'a').eq('createdAt', 1).eq('_creationTime', 1).eq('cents', 1), /must be on '\(no field left\)'/],
    ['a callback that forgets to return', (q) => void q.eq('userId', 'a'), /must return the builder/],
    ['a callback that returns something else', () => ({}) as LooseRange, /must return the builder/],
    ['a builder that is returned after a step was taken from it', (q) => { q.eq('userId', 'a'); return q; }, /IndexRangeBuilder has already been used.*chain them/],
    ['two steps from one builder', (q) => { q.eq('userId', 'a'); return q.gt('userId', 'b'); }, /IndexRangeBuilder has already been used/],
    ['two ends from one builder', (q) => { const user = q.eq('userId', 'a'); user.gt('createdAt', 1); return user.lt('createdAt', 9); }, /IndexRangeBuilder has already been used/],
    ['a Date as a bound', (q) => q.eq('userId', 'a').gt('createdAt', new Date(0)), /gt\('createdAt'\): Date .*is not a supported Convex type/],
    ['a Date in an equality', (q) => q.eq('userId', new Date(0)), /eq\('userId'\): Date .*is not a supported Convex type/],
    ['a Date as an upper bound', (q) => q.lte('userId', new Date(0)), /lte\('userId'\): Date .*is not a supported Convex type/],
  ])('rejects a range with %s', async (_what, range, message) => {
    await expect(loosely((db) => db.query('orders').withIndex('by_user_date', range).collect())).rejects.toThrow(message);
  });

  it('takes undefined in a range: it is what a missing field compares as', async () => {
    const t = fakeConvex();
    for (const value of [undefined, null, 1]) t.insert('anything', { value });
    const values = (range: (q: LooseRange) => LooseRange) =>
      t.run<Array<{ value?: unknown }>>(internalQuery({ args: {}, handler: async (ctx) => (ctx.db as unknown as LooseDb).query('anything').withIndex('by_value', range).collect() as never })).then((rows) => rows.map((row) => row.value));
    expect(await values((q) => q.eq('value', undefined))).toEqual([undefined]);
    expect(await values((q) => q.gt('value', undefined))).toEqual([null, 1]);
    expect(await values((q) => q)).toEqual([undefined, null, 1]);
  });
});

describe('reading a query', () => {
  it('filters, takes, pages, and enforces unique()', async () => {
    const { t, alice } = seeded();
    const probe = internalQuery({
      args: { userId: v.id('users') },
      handler: async (ctx, { userId }) => {
        const filtered = await ctx.db
          .query('orders')
          .filter((q) => q.and(q.eq(q.field('userId'), userId), q.or(q.gte(q.field('cents'), 20), q.not(q.neq(q.field('cents'), 10)))))
          .collect();
        const firstPage = await ctx.db.query('orders').paginate({ numItems: 3, cursor: null });
        const secondPage = await ctx.db.query('orders').paginate({ numItems: 3, cursor: firstPage.continueCursor });
        const iterated: number[] = [];
        for await (const row of ctx.db.query('orders').order('desc')) iterated.push(row.cents);
        return {
          filtered: filtered.map((row) => row.cents),
          firstTwo: (await ctx.db.query('orders').take(2)).map((row) => row.cents),
          pages: [firstPage.page.length, firstPage.isDone, secondPage.page.length, secondPage.isDone],
          iterated,
        };
      },
    });
    expect(await t.run(probe, { userId: alice })).toEqual({ filtered: [10, 20, 30], firstTwo: [10, 20], pages: [3, false, 1, true], iterated: [400, 30, 20, 10] });
    await expect(t.run(internalQuery({ args: {}, handler: async (ctx) => ctx.db.query('orders').unique() }))).rejects.toThrow(/matched more than one document/);
  });

  // `gt(5)` reads like "a number above 5". Convex has one order for all values, a
  // missing field first and then by type, and compares by it in a filter as in an index.
  it('compares values of different types in a filter by the order an index has them in', async () => {
    const t = fakeConvex();
    for (const value of ['b', 2, null, undefined, true, 1n, 0]) t.insert('anything', { value });
    const values = (above: boolean, how: 'index' | 'filter') =>
      t.run<Array<{ value?: unknown }>>(
        internalQuery({
          args: {},
          handler: async (ctx) => {
            const op = above ? 'gt' : 'lt';
            const rows = ctx.db.query('anything');
            return how === 'index' ? rows.withIndex('by_value', (q) => q[op]('value', 1)).collect() : rows.withIndex('by_value').filter((q) => q[op](q.field('value'), 1)).collect();
          },
        }),
      ).then((found) => found.map((row) => row.value));
    expect(await values(true, 'filter')).toEqual([2, true, 'b']);
    expect(await values(false, 'filter')).toEqual([undefined, null, 1n, 0]);
    for (const above of [true, false]) expect(await values(above, 'index')).toEqual(await values(above, 'filter'));
  });

  it('checks a value in a filter when the filter is built, rows or none, and may use an expression twice', async () => {
    const t = fakeConvex();
    const filtered = (build: (q: Record<string, (...a: unknown[]) => unknown>) => unknown) =>
      t.run(internalQuery({ args: {}, handler: async (ctx) => (ctx.db as unknown as LooseDb).query('anything').filter(build).collect() as never }));
    const unsupported = /a value in a filter: Date .*is not a supported Convex type/;
    await expect(filtered((q) => q['gt']!(q['field']!('value'), new Date(0)))).rejects.toThrow(unsupported);
    await expect(filtered((q) => q['and']!(true, new Date(0)))).rejects.toThrow(unsupported);
    await expect(filtered((q) => q['not']!(new Date(0)))).rejects.toThrow(unsupported);
    await expect(filtered(() => new Date(0))).rejects.toThrow(unsupported);
    for (const value of [undefined, 1, 2]) t.insert('anything', { value });
    expect(await filtered((q) => { const value = q['field']!('value'); return q['or']!(q['eq']!(value, undefined), q['eq']!(value, 2)); })).toMatchObject([{}, { value: 2 }]);
    expect(await filtered(() => true)).toHaveLength(3);
  });

  it('refuses a query object that is used twice, where the second use would build on the first', async () => {
    await expect(
      loosely((db) => {
        const ordered = db.query('counters').order('asc');
        ordered.filter((q) => q['eq']!(1, 2));
        return ordered.collect();
      }),
    ).rejects.toThrow(/collect\(\) on a query of "counters" that was chained or read before/);
  });

  it('refuses to read a table after a step whose result was dropped, which Convex would read whole', async () => {
    await expect(
      loosely((db) => {
        const counters = db.query('counters');
        counters.filter((q) => q['eq']!(1, 2));
        return counters.collect();
      }),
    ).rejects.toThrow(/collect\(\) on db\.query\('counters'\) after filter\(\), whose result nothing used/);
  });

  it('lets db.query(table) itself start two queries, as Convex does', async () => {
    const both = await loosely(async (db) => {
      const counters = db.query('counters');
      return [await counters.collect(), await counters.collect()].map((rows) => (rows as unknown[]).length);
    });
    expect(both).toEqual([1, 1]);
  });

  it.each<[string, (db: LooseDb) => unknown, RegExp]>([
    ['order() twice', (db) => db.query('counters').order('asc').order('desc').collect(), /order\(\) called twice/],
    ['withIndex() after order()', (db) => db.query('counters').order('asc').withIndex('by_name').collect(), /withIndex\('by_name'\) must come straight after/],
    ['take() of a fraction', (db) => db.query('counters').take(1.5), /non-negative integer/],
    ['take() of less than nothing', (db) => db.query('counters').take(-1), /non-negative integer/],
    ['paginate() without a size', (db) => db.query('counters').paginate({ cursor: null }), /numItems must be a positive number/],
    ['paginate() with an option it lacks', (db) => db.query('counters').paginate({ cursor: null, numItems: 1, maximumRowsRead: 5 }), /maximumRowsRead.*not supported yet/],
    ['a filter operator it lacks', (db) => db.query('counters').filter((q) => q['add']!(1, 2)).collect(), /q\.add\(\) in a filter is not supported yet/],
    ['text search', (db) => db.query('counters').withSearchIndex('search').collect(), /withSearchIndex\('search'\).*is not supported yet: this backend has no text search/],
    ['a system table through db', (db) => db.query('_storage').collect(), /db\.query\('_storage'\) on a system table; use db\.system/],
    ['a user table through db.system', (db) => db.system.query('counters').collect(), /db\.system\.query\('counters'\) on a user table; use db/],
    ['db.system.get() of a user id', (db) => db.system.get('counters:1'), /on a user table; use db/],
    ['db.get() of an id it never issued', (db) => db.get('nobody'), /not an id this backend issued/],
    ['db.get() with the wrong table', (db) => db.get('users', 'counters:1'), /db\.get\('users', "counters:1"\): an id of "counters"/],
    ['normalizeId() of a table that does not exist', (db) => db.normalizeId('counter', 'counters:1'), /"counter", which is not a table/],
    ['normalizeId() of a system table through db', (db) => db.normalizeId('_storage', 'counters:1'), /on a system table; use db\.system/],
  ])('refuses %s', async (_what, handler, message) => {
    await expect(loosely(handler)).rejects.toThrow(message);
  });

  it('gets a document by its id alone, or by table and id, and normalises an id to its own table', async () => {
    expect(
      await loosely(async (db) => [
        ((await db.get('counters:1')) as { name: string }).name,
        ((await db.get('counters', 'counters:1')) as { name: string }).name,
        db.normalizeId('counters', 'counters:1'),
        db.normalizeId('users', 'counters:1'),
        db.normalizeId('users', 'made up'),
      ]),
    ).toEqual(['a', 'a', 'counters:1', null, null]);
  });
});

describe('cursors', () => {
  const page = internalQuery({
    args: { from: v.union(v.number(), v.null()), cursor: v.union(v.string(), v.null()), desc: v.optional(v.boolean()) },
    handler: async (ctx, { from, cursor, desc }) => {
      const range = ctx.db.query('counters').withIndex('by_start', (q) => q.gte('start', from as number));
      return (desc ? range.order('desc') : range).paginate({ numItems: 2, cursor });
    },
  });
  type Page = { page: Array<{ start: number }>; isDone: boolean; continueCursor: string };
  const withFive = () => {
    const t = fakeConvex();
    for (let start = 0; start < 5; start++) t.insert('counters', { name: 'x', start, count: 1 });
    return t;
  };
  const all = async (t: ReturnType<typeof fakeConvex>, args: object) => {
    const seen: number[] = [];
    let cursor: string | null = null;
    for (;;) {
      const next: Page = await t.run<Page>(page, { from: 0, cursor, ...args });
      seen.push(...next.page.map((row) => row.start));
      if (next.isDone) return seen;
      cursor = next.continueCursor;
    }
  };

  it('continue the same query, in either order', async () => {
    expect(await all(withFive(), {})).toEqual([0, 1, 2, 3, 4]);
    expect(await all(withFive(), { desc: true })).toEqual([4, 3, 2, 1, 0]);
  });

  it('belong to it alone: another bound, another order, or one it never issued is refused', async () => {
    const t = withFive();
    const { continueCursor } = await t.run<Page>(page, { from: 0, cursor: null });
    await expect(t.run(page, { from: 1, cursor: continueCursor })).rejects.toThrow(/InvalidCursor/);
    await expect(t.run(page, { from: null, cursor: continueCursor })).rejects.toThrow(/InvalidCursor/);
    await expect(t.run(page, { from: 0, cursor: continueCursor, desc: true })).rejects.toThrow(/InvalidCursor/);
    await expect(t.run(page, { from: 0, cursor: '100' })).rejects.toThrow(/InvalidCursor/);
    await expect(t.run(page, { from: 0, cursor: '' })).rejects.toThrow(/InvalidCursor/);
  });

  // An offset would skip a row for every row the page before had moved out of
  // the range, which is what a sweep does to the rows it settles.
  it('go on after the last row returned, when that page moved its rows out of the range', async () => {
    const t = fakeConvex();
    for (let start = 0; start < 5; start++) t.insert('counters', { name: 'sweep', start, count: 0 });
    const settle = mutation({
      args: { cursor: v.union(v.string(), v.null()) },
      handler: async (ctx, { cursor }) => {
        const found = await ctx.db.query('counters').withIndex('by_name', (q) => q.eq('name', 'sweep')).paginate({ numItems: 2, cursor });
        for (const row of found.page) await ctx.db.patch(row._id, { name: 'settled' });
        return { seen: found.page.map((row) => row.start), isDone: found.isDone, cursor: found.continueCursor };
      },
    });
    const seen: number[] = [];
    for (let cursor: string | null = null, isDone = false; !isDone; ) {
      const result: { seen: number[]; isDone: boolean; cursor: string } = await t.run(settle, { cursor });
      seen.push(...result.seen);
      ({ cursor, isDone } = result);
    }
    expect(seen).toEqual([0, 1, 2, 3, 4]);
    expect(t.rows('counters').map((row) => row['name'])).toEqual(Array(5).fill('settled'));
  });

  it('do not skip a row among rows of one creation time', async () => {
    const t = fakeConvex();
    for (let start = 0; start < 5; start++) t.insert('counters', { _creationTime: 7, name: 'x', start: 0, count: start });
    const counts: number[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 3; i++) {
      const next: { page: Array<{ count: number }>; continueCursor: string } = await t.run(page, { from: 0, cursor });
      counts.push(...next.page.map((row) => row.count));
      cursor = next.continueCursor;
    }
    expect(counts).toEqual([0, 1, 2, 3, 4]);
  });

  it('are not the last while rows are left that the filter rejects: Convex has yet to read them', async () => {
    const t = withFive();
    const firstTwo = internalQuery({
      args: { numItems: v.number(), cursor: v.union(v.string(), v.null()) },
      handler: async (ctx, options) => ctx.db.query('counters').withIndex('by_start').filter((q) => q.lt(q.field('start'), 2)).paginate(options),
    });
    const first = await t.run<Page>(firstTwo, { numItems: 2, cursor: null });
    expect([first.page.length, first.isDone]).toEqual([2, false]);
    expect(await t.run(firstTwo, { numItems: 2, cursor: first.continueCursor })).toMatchObject({ page: [], isDone: true });
    // One that has to look for more reads to the end, and one that is full with the last row knows it.
    expect(await t.run(firstTwo, { numItems: 3, cursor: null })).toMatchObject({ page: [{ start: 0 }, { start: 1 }], isDone: true });
    expect(await t.run(internalQuery({ args: {}, handler: async (ctx) => ctx.db.query('counters').paginate({ numItems: 5, cursor: null }) }))).toMatchObject({ isDone: true });
    expect(await t.run(firstTwo, { numItems: 0, cursor: null })).toMatchObject({ page: [], isDone: false });
  });

  it('carry an int64 in their key', async () => {
    const t = fakeConvex();
    for (const value of [1n, 2n, 3n]) t.insert('anything', { value });
    const values = internalQuery({
      args: { cursor: v.union(v.string(), v.null()) },
      handler: async (ctx, { cursor }) => ctx.db.query('anything').withIndex('by_value', (q) => q.gte('value', 1n)).paginate({ numItems: 2, cursor }),
    });
    const first = await t.run<{ continueCursor: string }>(values, { cursor: null });
    expect(await t.run(values, { cursor: first.continueCursor })).toMatchObject({ page: [{ value: 3n }], isDone: true });
  });
});
