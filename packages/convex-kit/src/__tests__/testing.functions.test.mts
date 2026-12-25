import { ConvexError, v } from 'convex/values';
import { makeFunctionReference } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import { FUNCTION_KIND, createFakeConvex, isPublic, kindOf, refName } from '../testing/index.js';
import { internal } from '../testing/api.js';
import { action, auth, fakeConvex, httpAction, internalMutation, internalQuery, mutation, query, schema } from './app.mjs';

const counter = { name: 'x', start: 0, count: 1 };
const refs = internal['m']!;

const add = internalMutation({
  args: { name: v.string(), fail: v.optional(v.boolean()) },
  handler: async (ctx, { name, fail }) => {
    const id = await ctx.db.insert('counters', { ...counter, name });
    if (fail) throw new Error(`no ${name}`);
    return id;
  },
});
const names = internalQuery({ args: {}, returns: v.array(v.string()), handler: async (ctx) => (await ctx.db.query('counters').collect()).map((row) => row.name) });
const namesIn = (t: ReturnType<typeof fakeConvex>) => t.rows('counters').map((row) => row['name']);

describe('what each kind of function may do', () => {
  it('refuses a write in a query', async () => {
    const writes = query({ args: {}, handler: async (ctx) => (ctx.db as unknown as { insert(table: string, value: object): Promise<string> }).insert('counters', counter) });
    await expect(fakeConvex().run(writes)).rejects.toThrow(/db\.insert\(\) in a query; queries are read-only/);
  });

  it('gives an action no db, and a query no scheduler and no writable storage', async () => {
    const keys = async (ctx: object) => Object.keys(ctx).sort();
    const t = fakeConvex();
    expect(await t.run(action({ args: {}, handler: keys }))).toEqual(['auth', 'runAction', 'runMutation', 'runQuery', 'scheduler', 'storage', 'vectorSearch']);
    expect(await t.run(mutation({ args: {}, handler: keys }))).toEqual(['auth', 'db', 'runMutation', 'runQuery', 'scheduler', 'storage']);
    expect(await t.run(query({ args: {}, handler: keys }))).toEqual(['auth', 'db', 'runQuery', 'storage']);
    expect(await t.run(query({ args: {}, handler: async (ctx) => Object.keys(ctx.storage).sort() }))).toEqual(['getMetadata', 'getUrl']);
  });

  it('says that it has no vector search', async () => {
    const search = action({ args: {}, handler: async (ctx) => (ctx.vectorSearch as unknown as (...args: unknown[]) => Promise<unknown>)('anything', 'by_embedding', { vector: [1] }) });
    await expect(fakeConvex().run(search)).rejects.toThrow(/ctx\.vectorSearch\('anything', 'by_embedding'\) is not supported yet/);
  });

  it('refuses what no stand-in for _generated/server built, and points an httpAction to actionContext()', async () => {
    const t = fakeConvex();
    await expect(t.run({ args: {}, handler: async () => 1 })).rejects.toThrow(/not a function built by the stand-in/);
    const hook = httpAction(async (ctx, request) => new Response(`${await request.text()} ${String(await ctx.auth.getUserIdentity())}`));
    await expect(t.run(hook)).rejects.toThrow(/is an httpAction; call it with t\.actionContext\(\)/);
    const handler = hook as unknown as (ctx: unknown, request: Request) => Promise<Response>;
    expect(await (await handler(t.actionContext(), new Request('https://example.com', { method: 'POST', body: 'hello' }))).text()).toBe('hello null');
  });

  it('tells public functions from internal ones, and leaves a definition as it was', () => {
    const definition = { args: {}, handler: async () => null };
    const tagged = query(definition);
    expect(kindOf(tagged)).toEqual({ kind: 'query', visibility: 'public' });
    expect([tagged, add, httpAction(async () => new Response()), { args: {} }, null].map(isPublic)).toEqual([true, false, false, false, false]);
    expect(tagged).toEqual(definition);
    expect(Object.keys(tagged)).toEqual(['args', 'handler']);
    expect(Object.getOwnPropertySymbols({ ...tagged })).toEqual([]);
  });
});

describe('a mutation is a transaction', () => {
  it('takes its writes, its schedules and its cancellations back when it throws', async () => {
    const later = internalMutation({ args: {}, handler: async (ctx) => ctx.scheduler.runAfter(1, refs['add']!, { name: 'later' }) });
    const t = fakeConvex({ functions: { m: { add, later } } });
    const id = t.insert('counters', counter);
    const waiting = await t.run<string>(later);
    const undone = mutation({
      args: {},
      handler: async (ctx) => {
        await ctx.db.patch(id as never, { count: 99 });
        await ctx.db.insert('counters', counter);
        await ctx.scheduler.runAfter(0, refs['add']!, { name: 'never' });
        await ctx.scheduler.cancel(waiting as never);
        throw new Error('boom');
      },
    });
    await expect(t.run(undone)).rejects.toThrow('boom');
    expect(t.rows('counters')).toEqual([{ ...counter, _id: id, _creationTime: expect.any(Number) }]);
    expect(t.scheduled).toEqual([{ id: waiting, name: 'm/add', args: { name: 'later' }, delayMs: 1 }]);
    expect(t.rows('_scheduled_functions')).toMatchObject([{ _id: waiting, state: { kind: 'pending' } }]);
  });

  it('takes its writes back when its result is not what `returns` promises', async () => {
    const t = fakeConvex();
    const wrong = mutation({ args: {}, returns: v.string(), handler: async (ctx) => { await ctx.db.insert('counters', counter); return 1 as unknown as string; } });
    await expect(t.run(wrong)).rejects.toThrow(/ReturnsValidationError.*return value must be a string, got 1/);
    expect(t.rows('counters')).toEqual([]);
  });

  it('takes turns with others: two that read, wait and write lose no update', async () => {
    const t = fakeConvex();
    const id = t.insert('counters', { ...counter, count: 0 });
    const increment = mutation({
      args: {},
      handler: async (ctx) => {
        const row = await ctx.db.get(id as never) as { count: number };
        await new Promise((resolve) => setTimeout(resolve, 1));
        await ctx.db.patch(id as never, { count: row.count + 1 });
      },
    });
    await Promise.all([t.run(increment), t.run(increment), t.run(increment)]);
    expect(t.doc(id)).toMatchObject({ count: 3 });
  });

  it('shows no write to a query that runs beside it, and none of its own later writes to one that began before', async () => {
    const t = fakeConvex({ functions: { m: { names } } });
    t.insert('counters', { ...counter, name: 'before' });
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = mutation({ args: {}, handler: async (ctx) => { await ctx.db.insert('counters', { ...counter, name: 'new' }); await gate; } });
    const running = t.run(slow);
    await Promise.resolve();
    expect(namesIn(t)).toEqual(['before', 'new']);
    expect(await t.run(names)).toEqual(['before']);
    const slowRead = query({
      args: {},
      handler: async (ctx) => {
        const first = (await ctx.db.query('counters').collect()).length;
        release();
        await running;
        return [first, (await ctx.db.query('counters').collect()).length];
      },
    });
    expect(await t.run(slowRead)).toEqual([1, 1]);
    expect(await t.run(names)).toEqual(['before', 'new']);
    const beside = query({
      args: {},
      handler: async (ctx) => {
        await t.run(add, { name: 'beside' });
        return (await ctx.db.query('counters').collect()).length;
      },
    });
    expect([await t.run(beside), namesIn(t).length]).toEqual([2, 3]);
  });

  it('runs a mutation it calls as a part of itself, which can fail on its own', async () => {
    const parent = mutation({
      args: { fail: v.boolean() },
      handler: async (ctx, { fail }) => {
        await ctx.db.insert('counters', { ...counter, name: 'parent' });
        await Promise.allSettled([ctx.runMutation(refs['add']!, { name: 'lost', fail: true }), ctx.runMutation(refs['add']!, { name: 'child' })]);
        const seen: string[] = await ctx.runQuery(refs['names']!, {});
        if (fail) throw new Error('all of it');
        return seen;
      },
    });
    const t = fakeConvex({ functions: { m: { add, names } } });
    await expect(t.run(parent, { fail: true })).rejects.toThrow('all of it');
    expect(namesIn(t)).toEqual([]);
    expect(await t.run(parent, { fail: false })).toEqual(['parent', 'child']);
  });
});

describe('calling other functions', () => {
  const callsNames = action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runQuery(refs['names']!, {}) });

  it('goes to the registered one, through its validators', async () => {
    const wrong = action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runMutation(refs['add']!, { nam: 'x' }) });
    const t = fakeConvex({ functions: { m: { add, names, helper: () => 'not a function of the app' } } });
    expect(await t.run(callsNames)).toEqual([]);
    await expect(t.run(wrong)).rejects.toThrow(/ArgumentValidationError in m\/add: args\.name is required/);
    await expect(t.run(action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runQuery(refs['helper']!, {}) }))).rejects.toThrow(/no function registered for "m\/helper"/);
  });

  it('refuses a function of another kind', async () => {
    const t = fakeConvex({ functions: { m: { add } } });
    await expect(t.run(action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runQuery(refs['add']!, { name: 'x' }) }))).rejects.toThrow(/m\/add is a mutation, called as a query/);
  });

  it('fails for a function nobody registered, and calls a stub with the arguments', async () => {
    const t = fakeConvex();
    await expect(t.run(callsNames)).rejects.toThrow(/no function registered for "m\/names"; pass it \(or a stub\)/);
    const stub = vi.fn<(args: unknown) => unknown>(() => ['stubbed']);
    t.register('m/names', stub);
    expect(await t.run(callsNames)).toEqual(['stubbed']);
    expect(stub).toHaveBeenCalledWith({});
    stub.mockReturnValueOnce(undefined);
    expect(await t.run(callsNames)).toBeNull();
    expect(() => t.register('m', undefined)).toThrow(/"m" is registered as undefined/);
  });

  it('understands the references of the real generated api too', async () => {
    const t = fakeConvex({ functions: { m: { names } } });
    const real = makeFunctionReference<'query'>('m:names');
    expect(await t.run(action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runQuery(real, {}) }))).toEqual([]);
    // A library that calls the app's functions names them so itself, and a suite may register them so.
    const byColon = fakeConvex({ functions: { 'm:names': () => ['by colon'] } });
    expect(await byColon.run(callsNames)).toEqual(['by colon']);
    expect([refs['names'], 'm/names', 'm:names', real, { name: 'm/names' }].map(refName)).toEqual(Array(5).fill('m/names'));
    expect(() => refName(undefined)).toThrow(/undefined is not a function reference/);
    expect([`${String(internal['a']!['b'])}`, internal['a']!['b']!.name]).toEqual(['a/b', 'a/b']);
  });

  it('delivers an error as Convex does: a ConvexError with its data, any other with its message alone', async () => {
    const throws = (error: unknown) => internalQuery({ args: {}, handler: async (): Promise<never> => { throw error; } });
    const caught = action({
      args: { name: v.string() },
      handler: async (ctx, { name }): Promise<unknown> => {
        try {
          return await ctx.runQuery(refs[name]!, {});
        } catch (error) {
          return { isConvexError: error instanceof ConvexError, isError: error instanceof Error, message: (error as Error).message, data: (error as { data?: unknown }).data, permanent: (error as { permanent?: unknown }).permanent };
        }
      },
    });
    const functions = {
      m: { coded: throws(new ConvexError({ code: 'Taken' })), plain: throws(Object.assign(new TypeError('broken'), { permanent: true })) },
      'm/stubbed': () => { throw 'a string'; },
    };
    const t = fakeConvex({ functions });
    expect(await t.run(caught, { name: 'coded' })).toMatchObject({ isConvexError: true, data: { code: 'Taken' } });
    expect(await t.run(caught, { name: 'plain' })).toEqual({ isConvexError: false, isError: true, message: 'broken' });
    expect(await t.run(caught, { name: 'stubbed' })).toEqual({ isConvexError: false, isError: true, message: 'a string' });
    // The object that was thrown, for a suite that is about the object.
    expect(await fakeConvex({ functions, convexErrors: false }).run(caught, { name: 'plain' })).toMatchObject({ permanent: true });
  });
});

describe('scheduling', () => {
  const schedule = (how: (scheduler: Record<'runAfter' | 'runAt', (when: unknown, ref: unknown, args?: unknown) => Promise<string>>) => Promise<string>) =>
    mutation({ args: {}, handler: async (ctx) => how(ctx.scheduler as never) });

  it('records the call with its row, once its arguments are checked', async () => {
    vi.useFakeTimers({ now: 1_000 });
    try {
      const t = fakeConvex({ functions: { m: { add } } });
      const id = await t.run<string>(schedule((s) => s.runAfter(5, refs['add'], { name: 'x', fail: undefined })));
      const at = await t.run<string>(schedule((s) => s.runAt(new Date(2_000), 'm/unregistered')));
      expect(t.scheduled).toStrictEqual([{ id, name: 'm/add', args: { name: 'x' }, delayMs: 5 }, { id: at, name: 'm/unregistered', args: {}, runAt: 2_000 }]);
      expect(t.doc(id)).toMatchObject({ name: 'm/add', args: [{ name: 'x' }], scheduledTime: 1_005, state: { kind: 'pending' } });
      await expect(t.run(schedule((s) => s.runAfter(0, refs['add'], { name: 1 })))).rejects.toThrow(/args\.name must be a string/);
      expect(t.scheduled).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([-1, Number.NaN, Infinity, '5', undefined])('refuses a delay of %s', async (delay) => {
    await expect(fakeConvex().run(schedule((s) => s.runAfter(delay, 'm/f')))).rejects.toThrow(/must be a finite number, and not negative/);
  });

  it('cancels one, and only an id of a scheduled function', async () => {
    const t = fakeConvex();
    const id = await t.run<string>(schedule((s) => s.runAfter(5, 'm/f')));
    const cancel = mutation({ args: { id: v.string() }, handler: async (ctx, args) => ctx.scheduler.cancel(args.id as never) });
    await expect(t.run(cancel, { id: t.insert('users', {}) })).rejects.toThrow(/scheduler\.cancel\("users:2"\): an id of "users"/);
    await t.run(cancel, { id });
    expect(t.scheduled).toEqual([]);
    expect(t.doc(id)).toMatchObject({ state: { kind: 'canceled' } });
  });
});

describe('who is calling', () => {
  const whoAmI = query({ args: {}, handler: async (ctx): Promise<unknown> => [await auth.getAuthUserId(ctx), await auth.getAuthSessionId(ctx), (await ctx.auth.getUserIdentity())?.subject] });

  it('is the given user, in the given session, or nobody', async () => {
    const t = fakeConvex();
    const userId = t.insert('users', {});
    const sessionId = t.insert('authSessions', { userId, expirationTime: 1 });
    expect(await t.run(whoAmI, {}, { userId, sessionId })).toEqual([userId, sessionId, `${userId}|${sessionId}`]);
    await expect(t.run(whoAmI)).rejects.toThrow(/undefined is not a valid Convex value/);
    expect(await auth.getAuthUserId(t.actionContext())).toBeNull();
    expect(await auth.getAuthUserId(t.actionContext({ userId }))).toBe(userId);
  });

  it('reaches the functions it calls', async () => {
    const t = fakeConvex({ functions: { m: { whoAmI } } });
    expect(await t.run(action({ args: {}, handler: async (ctx): Promise<unknown> => ctx.runQuery(refs['whoAmI']!, {}) }), {}, { userId: 'ada' })).toEqual(['ada', 'session', 'ada|session']);
  });

  it('loses its sessions and their refresh tokens to invalidateSessions, but the ones to keep', async () => {
    const t = fakeConvex();
    const [ada, bob] = [t.insert('users', {}), t.insert('users', {})];
    const [kept, ended, other] = [ada, ada, bob].map((userId) => t.insert('authSessions', { userId, expirationTime: 1 }));
    for (const sessionId of [kept, ended, other]) t.insert('authRefreshTokens', { sessionId, expirationTime: 1 });
    await auth.invalidateSessions({}, { userId: ada, except: [kept] });
    expect(t.rows('authSessions').map((row) => row._id)).toEqual([kept, other]);
    expect(t.rows('authRefreshTokens').map((row) => row['sessionId'])).toEqual([kept, other]);
  });

  it('can be left to the app: no mocks, a factory that lacks some, but never a function that is no mock', () => {
    expect(() => createFakeConvex({ schema })()).not.toThrow();
    expect(() => createFakeConvex({ schema, auth: { getAuthUserId: vi.fn(), getAuthSessionId: undefined } })()).not.toThrow();
    expect(() => createFakeConvex({ schema, auth: { getAuthUserId: async () => null } })()).toThrow(/auth\.getAuthUserId must be a mock function/);
  });
});
