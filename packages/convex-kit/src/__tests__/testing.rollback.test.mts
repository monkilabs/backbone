import { v } from 'convex/values';
import { describe, expect, it } from 'vitest';
import { internal } from '../testing/api.js';
import { action, fakeConvex, internalMutation, internalQuery, mutation, query } from './app.mjs';

const counter = { name: 'x', start: 0, count: 1 };
const refs = internal['m']!;

const add = internalMutation({ args: { name: v.string() }, handler: async (ctx, { name }) => ctx.db.insert('counters', { ...counter, name }) });
const names = internalQuery({ args: {}, handler: async (ctx) => (await ctx.db.query('counters').collect()).map((row) => row.name) });
const namesIn = (t: ReturnType<typeof fakeConvex>) => t.rows('counters').map((row) => row['name']);

describe('a mutation that fails takes back what it wrote, and no more', () => {
  /** A step that waits until the test says so, to have two things happen at once. */
  const gate = () => {
    let open = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, opened };
  };
  /** A mutation that writes, waits, and throws. */
  const failing = (wait: Promise<void>, work: (ctx: Ctx) => Promise<unknown> = async () => {}) =>
    internalMutation({
      args: {},
      handler: async (ctx) => {
        await ctx.db.insert('counters', { ...counter, name: 'taken back' });
        await work(ctx as never);
        await wait;
        throw new Error('boom');
      },
    });
  type Db = Record<'insert' | 'patch' | 'delete', (...args: unknown[]) => Promise<string>>;
  type Scheduler = { runAfter(ms: number, ref: unknown, args?: unknown): Promise<string>; cancel(id: string): Promise<void> };
  type Run = (ref: unknown, args?: unknown) => Promise<unknown>;
  type Files = { store(file: Blob): Promise<string>; get(id: string): Promise<Blob | null>; delete(id: string): Promise<void> };
  type Ctx = { db: Db; storage: Files; scheduler: Scheduler; runMutation: Run };

  it('keeps the file an action stored beside it, and the call it scheduled', async () => {
    const { open, opened } = gate();
    const t = fakeConvex({ functions: { m: { failing: failing(opened), names } } });
    const work = action({
      args: {},
      handler: async (ctx): Promise<unknown> => {
        const failed = ctx.runMutation(refs['failing']!, {}).catch((error: Error) => error.message);
        await Promise.resolve();
        const file = await ctx.storage.store(new Blob(['abc']));
        const later = await ctx.scheduler.runAfter(1, refs['names']!, {});
        // A query sees the file, and nothing of the mutation yet.
        const seen: unknown = await ctx.runQuery(refs['names']!, {});
        open();
        return [file, later, seen, await failed];
      },
    });
    const [file, later, seen, failed] = await t.run<[string, string, string[], string]>(work);
    expect([seen, failed]).toEqual([[], 'boom']);
    expect(t.rows('counters')).toEqual([]);
    expect(await (await t.actionContext().storage.get(file))?.text()).toBe('abc');
    expect(t.scheduled.map((call) => call.id)).toEqual([later]);
    expect(t.doc(later)).toMatchObject({ state: { kind: 'pending' } });
  });

  it('shows a query what an action did beside it, and not what it did itself', async () => {
    const { open, opened } = gate();
    const t = fakeConvex();
    const [changed, removed] = [t.insert('counters', { ...counter, name: 'a' }), t.insert('counters', { ...counter, name: 'b' })];
    const files = query({ args: {}, handler: async (ctx) => (await ctx.db.system.query('_storage').collect()).length });
    const running = t.run(failing(opened, async (ctx) => { await ctx.db.patch(changed, { name: 'x' }); await ctx.db.patch(changed, { name: 'y' }); await ctx.db.delete(removed); }));
    running.catch(() => {});
    for (let i = 0; i < 10; i++) await null;
    t.insert('counters', { ...counter, name: 'c' });
    await t.actionContext().storage.store(new Blob(['abc']));
    expect(namesIn(t)).toEqual(['y', 'taken back', 'c']);
    expect([await t.run(names), await t.run(files)]).toEqual([['a', 'b', 'c'], 1]);
    open();
    await expect(running).rejects.toThrow('boom');
    expect([namesIn(t), t.rows('_storage').length]).toEqual([['a', 'b', 'c'], 1]);
  });

  it('puts back what it deleted and cancelled, in the old order, and drops the file it stored and the call it scheduled', async () => {
    const t = fakeConvex();
    const file = t.upload(new Blob(['abc']));
    t.insert('counters', { ...counter, name: 'last' });
    const before = [t.rows('counters'), t.rows('_storage')];
    const { scheduler } = t.actionContext();
    const [first, second] = [await scheduler.runAfter(1, 'm/a'), await scheduler.runAfter(2, 'm/b')];
    const work = failing(Promise.resolve(), async (ctx) => {
      await ctx.storage.delete(file);
      expect(await ctx.storage.get(await ctx.storage.store(new Blob(['new'])))).toMatchObject({ size: 3 });
      for (const id of [first, await ctx.scheduler.runAfter(3, 'm/c')]) await ctx.scheduler.cancel(id);
    });
    await expect(t.run(work)).rejects.toThrow('boom');
    expect([t.rows('counters'), t.rows('_storage')]).toEqual(before);
    expect(t.scheduled.map(({ id, name }) => [id, name])).toEqual([[first, 'm/a'], [second, 'm/b']]);
    expect(t.rows('_scheduled_functions')).toMatchObject([{ state: { kind: 'pending' } }, { state: { kind: 'pending' } }]);
    expect(await (await t.actionContext().storage.get(file))?.text()).toBe('abc');
  });

  it('takes back what a mutation and a stub it called did, and spares what its caller did beside it', async () => {
    const { open, opened } = gate();
    const t = fakeConvex();
    t.register('m', { add, inner: failing(opened, async (ctx) => { await ctx.runMutation(refs['add'], { name: 'inner' }); await ctx.runMutation(refs['stub']); }) });
    t.register('m/stub', async () => {
      // An action's own, although the stub is the mutation's.
      void t.actionContext().scheduler.runAfter(1, 'm/kept');
      t.insert('counters', { ...counter, name: 'by the stub' });
    });
    const outer = mutation({
      args: {},
      handler: async (ctx) => {
        const failed = (ctx.runMutation as unknown as Run)(refs['inner']).catch((error: Error) => error.message);
        for (let i = 0; i < 50; i++) await null;
        await ctx.db.insert('counters', { ...counter, name: 'outer' });
        const during = (await ctx.db.query('counters').collect()).map((row) => row.name);
        open();
        return [during, await failed];
      },
    });
    expect(await t.run(outer)).toEqual([['taken back', 'inner', 'by the stub', 'outer'], 'boom']);
    expect(namesIn(t)).toEqual(['outer']);
    expect(t.scheduled).toMatchObject([{ name: 'm/kept' }]);
  });

  it('undoes each write once, when the caller of a mutation that failed fails as well', async () => {
    const t = fakeConvex();
    const [id, waiting] = [t.insert('counters', { ...counter, name: 'a' }), await t.actionContext().scheduler.runAfter(1, 'm/a')];
    t.register('m/inner', failing(Promise.resolve(), async (ctx) => { await ctx.db.patch(id, { name: 'b' }); await ctx.scheduler.cancel(waiting); }));
    const outer = failing(Promise.resolve(), async (ctx) => {
      await expect(ctx.runMutation(refs['inner'])).rejects.toThrow('boom');
      // Taken back already, so the row is anybody's again.
      t.patch(id, { name: 'c' });
    });
    await expect(t.run(outer)).rejects.toThrow('boom');
    expect([namesIn(t), t.scheduled.map((call) => call.id)]).toEqual([['c'], [waiting]]);
  });

  it('refuses a second writer of a row it wrote, whose work it could not tell from its own', async () => {
    const { open, opened } = gate();
    const t = fakeConvex();
    const id = t.insert('counters', { ...counter, name: 'a' });
    const other = t.insert('counters', { ...counter, name: 'b' });
    const running = t.run(failing(opened, (ctx) => ctx.db.patch(id, { count: 2 })));
    running.catch(() => {});
    for (let i = 0; i < 10; i++) await null;
    expect(() => t.patch(id, { count: 3 })).toThrow(/"counters:1" was written by a mutation that is still running/);
    expect(() => t.delete(id)).toThrow(/still running/);
    t.patch(other, { count: 3 });
    open();
    await expect(running).rejects.toThrow('boom');
    t.patch(id, { name: 'c' });
    expect(t.rows('counters')).toMatchObject([{ name: 'c', count: 1 }, { name: 'b', count: 3 }]);
  });

  it('refuses its caller too, but only for what a mutation that still runs has written', async () => {
    const { open, opened } = gate();
    const t = fakeConvex();
    const [mine, done] = [t.insert('counters', { ...counter, name: 'a' }), t.insert('counters', { ...counter, name: 'b' })];
    const rename = internalMutation({ args: {}, handler: async (ctx) => ctx.db.patch(done as never, { name: 'renamed' }) });
    t.register('m', { rename, inner: failing(opened, (ctx) => ctx.db.patch(mine, { name: 'x' })) });
    const outer = mutation({
      args: {},
      handler: async (ctx) => {
        const [db, run] = [ctx.db as unknown as Db, ctx.runMutation as unknown as Run];
        await run(refs['rename']);
        const failed = run(refs['inner']).catch((error: Error) => error.message);
        for (let i = 0; i < 20; i++) await null;
        await expect(db.patch(mine, { name: 'y' })).rejects.toThrow(/still running/);
        await db.patch(done, { name: 'twice' });
        open();
        return failed;
      },
    });
    expect(await t.run(outer)).toBe('boom');
    expect(namesIn(t)).toEqual(['a', 'twice']);
  });

  it('lets a caller write over what a mutation it called has finished, and takes both back with it', async () => {
    const t = fakeConvex({ functions: { m: { rename: internalMutation({ args: { id: v.id('counters'), name: v.string() }, handler: async (ctx, { id, name }) => ctx.db.patch(id, { name }) }) } } });
    const id = t.insert('counters', { ...counter, name: 'a' });
    const twice = failing(Promise.resolve(), async (ctx) => {
      await ctx.runMutation(refs['rename'], { id, name: 'b' });
      await ctx.db.patch(id, { name: 'c' });
      await ctx.runMutation(refs['rename'], { id, name: 'd' });
      expect(namesIn(t)).toEqual(['d', 'taken back']);
    });
    await expect(t.run(twice)).rejects.toThrow('boom');
    expect(namesIn(t)).toEqual(['a']);
  });

  // Convex drops what a mutation has not done when it ends, so nothing it left behind can still write.
  it.each<[string, (ctx: Ctx, file: string) => Promise<unknown>]>([
    ['an insert', (ctx) => ctx.db.insert('counters', { ...counter, name: 'late' })],
    ['a delete', (ctx, file) => ctx.storage.delete(file)],
    ['a stored file', (ctx) => ctx.storage.store(new Blob(['late']))],
    ['a scheduled call', (ctx) => ctx.scheduler.runAfter(0, 'm/late')],
    ['a mutation it calls', (ctx) => ctx.runMutation(refs['add'], { name: 'late' })],
  ])('refuses %s that comes when it has ended, thrown or returned', async (_what, late) => {
    for (const fails of [true, false]) {
      const { open, opened } = gate();
      const t = fakeConvex({ functions: { m: { add } } });
      const file = t.upload(new Blob(['abc']));
      let forgotten: Promise<unknown> = Promise.resolve();
      const work = mutation({
        args: {},
        handler: async (ctx) => {
          forgotten = opened.then(() => late(ctx as unknown as Ctx, file));
          if (fails) throw new Error('boom');
        },
      });
      await (fails ? expect(t.run(work)).rejects.toThrow('boom') : t.run(work));
      open();
      await expect(forgotten).rejects.toThrow(/run\(\) has ended, and something it did not wait for still writes or schedules/);
      expect([namesIn(t), t.rows('_storage').map((row) => row._id), t.scheduled]).toEqual([[], [file], []]);
      await t.run(add, { name: 'next' });
      expect(await t.run(names)).toEqual(['next']);
    }
  });

  it('keeps nothing of two things it did at once when the first of them throws', async () => {
    const t = fakeConvex();
    const both = mutation({
      args: {},
      handler: async (ctx) => {
        await Promise.all([
          Promise.reject(new Error('boom')),
          (async () => { await ctx.db.query('counters').collect(); await ctx.db.insert('counters', { ...counter, name: 'late' }); })(),
        ]);
      },
    });
    await expect(t.run(both)).rejects.toThrow('boom');
    for (let i = 0; i < 10; i++) await null;
    expect(namesIn(t)).toEqual([]);
  });

  it('takes back what a mutation has written that it called and did not wait for', async () => {
    const { open, opened } = gate();
    const t = fakeConvex();
    const id = t.insert('counters', { ...counter, name: 'a' });
    const slow = internalMutation({ args: {}, handler: async (ctx) => { await ctx.db.patch(id as never, { name: 'b' }); await opened; await ctx.db.insert('counters', counter); } });
    t.register('m', { add, slow });
    let forgotten: Promise<unknown> = Promise.resolve();
    const hasty = mutation({
      args: {},
      handler: async (ctx) => {
        const run = ctx.runMutation as unknown as Run;
        await run(refs['add'], { name: 'done' });
        forgotten = run(refs['slow']);
        for (let i = 0; i < 20; i++) await null;
      },
    });
    await t.run(hasty);
    expect(namesIn(t)).toEqual(['a', 'done']);
    open();
    await expect(forgotten).rejects.toThrow(/run\(\) has ended/);
    expect(namesIn(t)).toEqual(['a', 'done']);
  });
});
