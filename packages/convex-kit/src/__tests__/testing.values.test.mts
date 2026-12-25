import { v, type GenericValidator } from 'convex/values';
import { describe, expect, it, vi } from 'vitest';
import { READ_LIMITS, checkValue, createFakeConvex } from '../testing/index.js';
import { internal } from '../testing/api.js';
import { action, fakeConvex, internalQuery, mutation, query, schema } from './app.mjs';

const refs = internal['m']!;

describe('checkValue', () => {
  const tableOf = (id: string) => ({ u1: 'users', o1: 'orders' })[id];
  const bytes = new ArrayBuffer(1);

  it.each<[GenericValidator, unknown[], unknown[]]>([
    [v.string(), ['', 'x'], [1, null, undefined]],
    [v.number(), [0, Number.NaN], ['1', 1n]],
    [v.int64(), [1n], [1]],
    [v.boolean(), [false], [0, 'true']],
    [v.null(), [null], [undefined, 0]],
    [v.bytes(), [bytes], [new Uint8Array(1), 'x']],
    [v.any(), [null, 1, {}], [undefined]],
    [v.literal('a'), ['a'], ['b']],
    [v.id('users'), ['u1'], ['o1', 'made up', 1]],
    [v.array(v.string()), [[], ['a']], ['a', ['a', 1], { 0: 'a' }]],
    [v.record(v.string(), v.number()), [{}, { a: 1, b: undefined }], [{ a: 'x' }, [1], null, new Date()]],
    [v.record(v.id('users'), v.number()), [{ u1: 1 }], [{ o1: 1 }]],
    [v.object({ a: v.string(), b: v.optional(v.number()) }), [{ a: 'x' }, { a: 'x', b: undefined }, Object.create(null, { a: { value: 'x', enumerable: true } })], [{}, { a: 'x', b: null }, { a: 'x', c: 1 }, [], { a: 'x', constructor: 1 }]],
    [v.object({ toString: v.string() }), [{ toString: 'x' }], [{}]],
    [v.union(v.string(), v.object({ a: v.literal(1) })), ['x', { a: 1 }], [1, { a: 2 }]],
  ])('%j', (validator, right, wrong) => {
    for (const value of right) expect(checkValue(validator, value, 'it', tableOf)).toBeNull();
    for (const value of wrong) expect(checkValue(validator, value, 'it', tableOf)).toMatch(/^it/);
  });

  it('says where, what was due and what came', () => {
    const validator = v.object({ rows: v.array(v.object({ userId: v.id('users') })) });
    expect(checkValue(validator, { rows: [{ userId: 'u1' }, { userId: 'o1' }] }, 'args', tableOf)).toBe('args.rows[1].userId must be an id of "users", got an id of "orders"');
    expect(checkValue(v.union(v.literal('a'), v.null()), 1n, 'plan', tableOf)).toBe('plan matches none of the union\'s members: plan must be "a", got "1n"; plan must be null, got "1n"');
  });

  it('throws for a kind it does not know, instead of passing whatever comes', () => {
    expect(() => checkValue(v.commitTs(), 1n, 'at', tableOf)).toThrow(/v\.commitTs\(\) at at is not supported yet/);
  });
});

describe('what crosses into and out of a function', () => {
  const echo = query({ args: { value: v.any() }, handler: async (_ctx, { value }) => value as unknown });

  it.each([
    ['a Date', new Date(0), /Date .*is not a supported Convex type/],
    ['a Map', new Map(), /Map.*is not a supported Convex type/],
    ['a function', { f: () => 1 }, /is not a supported Convex type/],
    ['a gap in an array', [undefined], /undefined is not a valid Convex value/],
    ['a field Convex reserves', { $ref: 1 }, /starts with a '\$'/],
  ])('is refused when it holds %s: as an argument, a result, a document and a scheduled argument', async (_what, value, message) => {
    const t = fakeConvex();
    const schedules = mutation({ args: {}, handler: async (ctx) => ctx.scheduler.runAfter(0, refs['f']!, { value }) });
    await expect(t.run(echo, { value })).rejects.toThrow(message);
    await expect(t.run(query({ args: {}, handler: async () => value as never }))).rejects.toThrow(message);
    await expect(t.run(schedules)).rejects.toThrow(message);
    expect(() => t.insert('anything', { value })).toThrow(message);
  });

  it('is a copy without the undefined fields, so what one side changes later does not reach the other', async () => {
    const t = fakeConvex();
    const value = { list: [{ a: 1, b: undefined }], bytes: new Uint8Array([7]).buffer };
    t.register('m/echo', echo);
    const back = await t.run<typeof value>(action({ args: {}, handler: async (ctx) => ctx.runQuery(refs['echo']!, { value }) }));
    expect(back).toStrictEqual({ list: [{ a: 1 }], bytes: new Uint8Array([7]).buffer });
    const id = t.insert('anything', { value });
    value.list[0]!.a = 2;
    new Uint8Array(value.bytes)[0] = 8;
    expect(t.doc(id)?.['value']).toStrictEqual(back);
    (t.doc(id)?.['value'] as typeof value).list.length = 0;
    expect(t.doc(id)?.['value']).toStrictEqual(back);
  });

  it('is null for nothing, and the arguments are an object or left out', async () => {
    const t = fakeConvex();
    expect(await t.run(query({ args: {}, returns: v.null(), handler: async () => undefined as unknown as null }))).toBeNull();
    for (const args of [null, 'x', [1]]) await expect(t.run(echo, args)).rejects.toThrow(/the arguments of run\(\) must be an object/);
  });

  it('is checked against `args` and `returns`, written as validators or as an object of them', async () => {
    const t = fakeConvex();
    const setPlan = mutation({ args: { plan: v.union(v.literal('free'), v.literal('paid')) }, returns: v.null(), handler: async () => null });
    await expect(t.run(setPlan, { plan: 'gold' })).rejects.toThrow(/ArgumentValidationError.*args\.plan matches none/);
    await expect(t.run(setPlan, { plan: 'paid', extra: 1 })).rejects.toThrow(/args\.extra is not in the validator/);
    expect(await t.run(setPlan, { plan: 'paid' })).toBeNull();
    const counts = (returns: object) => query({ args: {}, returns, handler: async () => ({ count: 'x' }) } as never);
    await expect(t.run(counts(v.object({ count: v.number() })))).rejects.toThrow(/ReturnsValidationError.*return value\.count must be a number/);
    await expect(t.run(counts({ count: v.number() }))).rejects.toThrow(/ReturnsValidationError.*return value\.count must be a number/);
  });

  it('refuses the id of another table, and one this backend never issued', async () => {
    const t = fakeConvex();
    const get = query({ args: { userId: v.id('users') }, handler: async (ctx, { userId }) => ctx.db.get(userId) });
    const userId = t.insert('users', {});
    const plan = t.insert('plans', { userId, plan: 'free', createdAt: 1 });
    await expect(t.run(get, { userId: plan })).rejects.toThrow(/args\.userId must be an id of "users", got an id of "plans"/);
    await expect(t.run(get, { userId: 'u1' })).rejects.toThrow(/"u1", which this backend never issued/);
    await t.run(mutation({ args: {}, handler: async (ctx) => ctx.db.delete(userId as never) }));
    expect(await t.run(get, { userId })).toBeNull();
  });
});

describe('documents', () => {
  it('match the schema, seeded or written', async () => {
    const t = fakeConvex();
    const userId = t.insert('users', {});
    expect(() => t.insert('plans', { userId, plan: 'free' })).toThrow(/does not match schema\.ts: "plans" document\.createdAt is required/);
    expect(() => t.insert('plans', { userId, plan: 'gold', createdAt: 1 })).toThrow(/\.plan matches none/);
    expect(() => t.insert('plans', { userId, plan: 'free', createdAt: 1, colour: 'red' })).toThrow(/\.colour is not in the validator/);
    expect(() => t.insert('nope', {})).toThrow(/not a table in schema\.ts/);
    expect(() => t.rows('nope')).toThrow(/not a table in schema\.ts/);
    expect(() => fakeConvex({ seed: { plans: [{ userId: 'x', plan: 'free', createdAt: 1 }] } })).toThrow(/never issued/);
    const patches = mutation({ args: { id: v.id('users') }, handler: async (ctx, { id }) => ctx.db.patch(id, { name: 1 } as never) });
    await expect(t.run(patches, { id: userId })).rejects.toThrow(/\.name must be a string, got 1/);
  });

  it('are seeded with an id and a time of their own, once', () => {
    const t = fakeConvex({ seed: { users: [{ _id: 'ada', _creationTime: 5, name: 'Ada' }, { name: 'Bob' }] } });
    expect(t.rows('users')).toEqual([{ _id: 'ada', _creationTime: 5, name: 'Ada' }, { _id: 'users:1', _creationTime: expect.any(Number), name: 'Bob' }]);
    expect(() => t.insert('users', { _id: 'ada' })).toThrow(/id "ada" is already used/);
    expect(() => t.insert('users', { _id: 7 })).toThrow(/_id must be a string/);
  });

  it('are created one after another, on a clock that stands still or goes back as well', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const t = fakeConvex({ seed: { users: [{}, {}] } });
    now.mockReturnValue(900);
    t.insert('users', {});
    now.mockRestore();
    const times = t.rows('users').map((row) => row._creationTime);
    expect(times[0]).toBe(1000);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
  });

  it('are read as copies, so what a function does to one is no write', async () => {
    const t = fakeConvex();
    const id = t.insert('users', { name: 'Ada' });
    const spoil = mutation({
      args: {},
      handler: async (ctx) => {
        for (const row of [await ctx.db.get(id as never), await ctx.db.query('users').first()]) (row as { name?: string }).name = 'Bob';
      },
    });
    await t.run(spoil);
    (t.rows('users')[0] as { name?: string }).name = 'Cyd';
    expect(t.doc(id)).toMatchObject({ name: 'Ada' });
  });

  it('keep a field that a test tries to remove through an argument, and the test is told', async () => {
    const t = fakeConvex();
    const id = t.insert('users', { name: 'Ada' });
    const patchRow = mutation({ handler: async (ctx, { fields }: { fields: object }) => ctx.db.patch(id as never, fields) });
    await expect(t.run(patchRow, { fields: { name: undefined } })).rejects.toThrow(/args\.fields\.name is undefined, which Convex drops/);
    await expect(t.run(patchRow, { fields: { tags: [{ a: undefined }] } })).rejects.toThrow(/args\.fields\.tags\[0\]\.a is undefined/);
    // An argument of its own may be: that is how a caller leaves an optional one out.
    await t.run(query({ args: { cursor: v.optional(v.string()) }, handler: async () => null }), { cursor: undefined });
  });

  it('can be changed and deleted by the test itself, under the same rules', () => {
    const t = fakeConvex();
    const id = t.insert('users', { name: 'Ada' });
    t.patch(id, { name: undefined });
    expect(t.doc(id)).toStrictEqual({ _id: id, _creationTime: expect.any(Number) });
    expect(() => t.patch(id, { name: 1 })).toThrow(/\.name must be a string/);
    const file = t.upload({ size: 1 });
    for (const gone of [id, file]) t.delete(gone);
    expect([t.doc(id), t.doc(file)]).toEqual([null, null]);
    expect(() => t.delete(id)).toThrow(/no such document/);
  });

  type Writes = Record<'insert' | 'patch' | 'replace' | 'delete', (...args: unknown[]) => Promise<unknown>>;
  const write = (t: ReturnType<typeof fakeConvex>, work: (db: Writes) => Promise<unknown>) => t.run(mutation({ args: {}, handler: async (ctx) => work(ctx.db as unknown as Writes) }));

  it('are patched field by field, replaced whole, and deleted, by id or by table and id', async () => {
    const t = fakeConvex();
    const userId = t.insert('users', {});
    const id = t.insert('orders', { userId, cents: 1, createdAt: 1, note: { text: 'a' } });
    const system = { _id: id, _creationTime: t.doc(id)?._creationTime };
    await write(t, (db) => db.patch(id, { cents: 2, note: undefined }));
    expect(t.doc(id)).toStrictEqual({ ...system, userId, cents: 2, createdAt: 1 });
    await write(t, (db) => db.patch('orders', id, { note: { text: undefined } }));
    expect(t.doc(id)).toStrictEqual({ ...system, userId, cents: 2, createdAt: 1, note: {} });
    await write(t, (db) => db.replace('orders', id, { ...system, userId, cents: 3, createdAt: 3 }));
    expect(t.doc(id)).toStrictEqual({ ...system, userId, cents: 3, createdAt: 3 });
    // Unlike `patch`, `replace` drops what is undefined before it is sent.
    await write(t, (db) => db.replace(id, { _id: undefined, userId, cents: 4, createdAt: 3 }));
    expect(t.doc(id)).toStrictEqual({ ...system, userId, cents: 4, createdAt: 3 });
    await write(t, (db) => db.delete('orders', id));
    expect(t.doc(id)).toBeNull();
  });

  it.each<[string, (db: Writes, id: string) => Promise<unknown>, RegExp]>([
    ['an insert that sets its id', (db) => db.insert('users', { _id: 'x' }), /must not set _id or _creationTime/],
    ['an insert into a system table', (db) => db.insert('_storage', {}), /insert into system table "_storage"/],
    ['a delete of a stored file, which goes through ctx.storage', (db) => db.delete('_storage:2'), /db\.delete\("_storage:2"\): system tables are read-only/],
    ['a patch that changes the id', (db, id) => db.patch(id, { _id: 'x' }), /db\.patch cannot change _id/],
    ['a patch that removes the id', (db, id) => db.patch(id, { _id: undefined }), /db\.patch cannot change _id/],
    ['a patch that removes the time', (db, id) => db.patch(id, { _creationTime: undefined }), /db\.patch cannot change _creationTime/],
    ['a replace that changes the time', (db, id) => db.replace(id, { _creationTime: 1 }), /db\.replace cannot change _creationTime/],
    ['a patch with no fields', (db, id) => db.patch(id, undefined), /the fields must be an object, got undefined/],
    ['a write under another table', (db, id) => db.patch('orders', id, {}), /db\.patch\('orders', "users:1"\): an id of "users"/],
    ['a delete under another table', (db, id) => db.delete('orders', id), /db\.delete\('orders', "users:1"\): an id of "users"/],
    ['a patch of a deleted document', async (db, id) => { await db.delete(id); await db.patch(id, {}); }, /no such document in "users" \(deleted\?\)/],
    ['a delete of an id it never issued', (db) => db.delete('x'), /db\.delete\("x"\): not an id this backend issued/],
  ])('refuse %s', async (_what, work, message) => {
    const t = fakeConvex();
    const id = t.insert('users', { name: 'Ada' });
    t.upload({ size: 1 });
    await expect(write(t, (db) => work(db, id))).rejects.toThrow(message);
    expect(t.doc(id)).toMatchObject({ name: 'Ada' });
  });
});

describe('files', () => {
  it('are stored with their size and type, read back, and deleted', async () => {
    const t = fakeConvex();
    const ctx = t.actionContext();
    const id = await ctx.storage.store(new Blob(['abc'], { type: 'text/plain' }));
    expect(t.doc(id)).toMatchObject({ size: 3, contentType: 'text/plain', sha256: expect.any(String) });
    expect(await ctx.storage.getUrl(id)).toBe(`https://storage.test/${id}`);
    expect(await ctx.storage.getMetadata(id)).toEqual({ storageId: id, size: 3, contentType: 'text/plain', sha256: expect.any(String) });
    expect(await (await ctx.storage.get(id))?.text()).toBe('abc');
    await ctx.storage.delete(id);
    expect([await ctx.storage.getUrl(id), await ctx.storage.getMetadata(id), await ctx.storage.get(id)]).toEqual([null, null, null]);
    await expect(ctx.storage.delete(id)).rejects.toThrow(/no such document in "_storage"/);
    await expect(ctx.storage.delete(t.insert('users', {}))).rejects.toThrow(/not an id of a file/);
    await expect(ctx.storage.store('abc' as never)).rejects.toThrow(/expects a Blob, got "abc"/);
  });

  // A suite on fake timers steps them by hand: a harness that waited on a thread
  // or a real timer would let the next step pass before the app set its timer.
  it('are stored, and every kind of function answers, without waiting on anything outside the microtask queue', async () => {
    const save = mutation({ args: { file: v.string() }, handler: async (ctx, { file }) => ctx.db.insert('users', { name: file }) });
    const list = query({ args: {}, handler: async (ctx) => ctx.db.query('users').collect() });
    const t = fakeConvex({ functions: { m: { save, list } } });
    const work = action({
      args: {},
      handler: async (ctx) => {
        const file = await ctx.storage.store(new Blob(['abc']));
        await ctx.runMutation(refs['save']!, { file });
        await ctx.scheduler.runAfter(0, refs['save']!, { file });
        return ctx.runQuery(refs['list']!, {});
      },
    });
    let answer: unknown;
    void t.run(work).then((result) => (answer = result));
    // Nothing else gets a turn while microtasks follow each other.
    for (let i = 0; i < 1000; i++) await null;
    expect(answer).toHaveLength(1);
  });

  it('go through one storage object, so a suite can spy on what its functions do', async () => {
    const t = fakeConvex();
    const id = t.upload({ size: 1 });
    const { storage } = t.actionContext();
    const [deleted, asked] = [vi.spyOn(storage, 'delete'), vi.spyOn(storage, 'getUrl').mockResolvedValue('https://cdn.example.com/x')];
    expect(await t.run(query({ args: {}, handler: async (ctx) => ctx.storage.getUrl(id as never) }))).toBe('https://cdn.example.com/x');
    await t.run(mutation({ args: {}, handler: async (ctx) => ctx.storage.delete(id as never) }));
    expect([deleted.mock.calls, asked.mock.calls]).toEqual([[[id]], [[id]]]);
  });

  it('arrive by upload(), with their content or without', async () => {
    const t = fakeConvex();
    const [small, whole] = [t.upload({ size: 10, contentType: 'image/webp' }), t.upload(new Blob(['x']))];
    const listed = query({ args: {}, handler: async (ctx) => [await ctx.db.system.query('_storage').collect(), await ctx.db.system.get(small as never)] });
    expect(await t.run(listed)).toMatchObject([[{ _id: small, size: 10, contentType: 'image/webp' }, { _id: whole, size: 1 }], { _id: small }]);
    expect(new Set(t.rows('_storage').map((row) => row['sha256'])).size).toBe(2);
    expect(await (await t.actionContext().storage.get(whole))?.text()).toBe('x');
    await expect(t.actionContext().storage.get(small)).rejects.toThrow(/put there without its content/);
    const url = mutation({ args: {}, handler: async (ctx) => ctx.storage.generateUploadUrl() });
    expect(await t.run(url)).toMatch(/^https:\/\/storage\.test\/upload\?token=/);
  });
});

describe('read limits', () => {
  const readAll = internalQuery({ args: {}, handler: async (ctx) => (await ctx.db.query('counters').filter((q) => q.eq(q.field('count'), -1)).collect()).length });
  const readTwo = internalQuery({ args: {}, handler: async (ctx) => (await ctx.db.query('counters').take(2)).length });
  const seed = (t: ReturnType<typeof fakeConvex>, n: number, name = 'x'.repeat(100)) => {
    for (let start = 0; start < n; start++) t.insert('counters', { name, start, count: 1 });
  };

  it('count every document a query scans, the ones its filter rejects included, and their bytes', async () => {
    const t = fakeConvex({ functions: { m: { readAll } } });
    seed(t, 10);
    expect(await t.run(readAll)).toBe(0);
    expect(t.transactions).toEqual([{ name: 'm/readAll', documents: 10, bytes: expect.any(Number), ranges: 1 }]);
    expect(t.transactions[0]!.bytes).toBeGreaterThan(10 * 100);
  });

  it('count a loop only as far as it goes, and a get as one range', async () => {
    const t = fakeConvex();
    seed(t, 5);
    const some = query({ args: {}, handler: async (ctx) => { for await (const row of ctx.db.query('counters')) if (row.start === 1) break; await ctx.db.get('counters:1' as never); } });
    await t.run(some);
    expect(t.transactions).toMatchObject([{ documents: 3, ranges: 2 }]);
  });

  it.each([
    ['32,000 documents', READ_LIMITS.documents + 1, 'x', /read too much in one transaction: 32001 documents \(limit 32000\)/],
    ['16 MiB', 17, 'x'.repeat(1024 * 1024), /read too much in one transaction: \d+ bytes \(limit 16777216\)/],
  ])('fail a transaction that reads more than %s', async (_what, rows, name, message) => {
    const t = fakeConvex();
    seed(t, rows, name);
    await expect(t.run(readAll)).rejects.toThrow(message);
  });

  it('fail a transaction that reads more than 4,096 index ranges', async () => {
    const t = fakeConvex();
    const many = query({ args: { n: v.number() }, handler: async (ctx, { n }) => { for (let i = 0; i < n; i++) await ctx.db.query('counters').first(); } });
    await t.run(many, { n: 4_096 });
    await expect(t.run(many, { n: 4_097 })).rejects.toThrow(/4097 index ranges \(limit 4096\)/);
  });

  it("measure each of an action's calls on its own, and a mutation's calls with the mutation", async () => {
    const functions = { m: { readTwo } };
    const twice = async (ctx: { runQuery: (ref: never, args: object) => Promise<number> }) => (await ctx.runQuery(refs['readTwo'] as never, {})) + (await ctx.runQuery(refs['readTwo'] as never, {}));
    const t = fakeConvex({ functions });
    seed(t, 5);
    expect(await t.run(action({ args: {}, handler: twice as never }))).toBe(4);
    expect(t.transactions.splice(0)).toMatchObject([{ name: 'm/readTwo', documents: 2 }, { name: 'm/readTwo', documents: 2 }]);
    expect(await t.run(mutation({ args: {}, handler: twice as never }))).toBe(4);
    expect(t.transactions).toMatchObject([{ name: 'run()', documents: 4, ranges: 2 }]);
  });

  it('are off for a suite, or a whole app, that says so', async () => {
    for (const t of [fakeConvex({ readLimits: false }), createFakeConvex({ schema, readLimits: false })()]) {
      seed(t, 3);
      await t.run(readAll);
      expect(t.transactions).toEqual([]);
    }
    const on = createFakeConvex({ schema, readLimits: false })({ readLimits: true });
    await on.run(readAll);
    expect(on.transactions).toHaveLength(1);
  });
});
