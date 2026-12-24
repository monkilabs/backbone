/**
 * A small Convex backend whose functions share one guard, the way an app follows
 * the active-user spec, and the two adapters such an app can choose from: one
 * runs the functions on `convex-test`, the other calls their handlers with a
 * context made by hand. Both read the session with the real `getAuthUserId`.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { defineTestApp } from 'convex-test';
import { defineSchema, defineTable, getFunctionName, type GenericActionCtx, type GenericQueryCtx } from 'convex/server';
import type { DataModelFromSchemaDefinition } from 'convex/server';
import { ConvexError, v, type GenericId } from 'convex/values';
import type { SignedInFunctions, StoredAs } from '../../specs/active-user/index.cjs';
import { database, handlerOf, type Tables } from '../convex-auth/harness.js';

const schema = defineSchema({
  users: defineTable({ name: v.string(), blockedAt: v.optional(v.number()), deletingSince: v.optional(v.number()) }),
  notes: defineTable({ owner: v.id('users'), text: v.string() }).index('by_owner', ['owner']),
  exports: defineTable({ owner: v.id('users') }).index('by_owner', ['owner']),
});

type DataModel = DataModelFromSchemaDefinition<typeof schema>;
type UserId = GenericId<'users'>;

const app = defineTestApp({ schema });

const isActive = (user: DataModel['users']['document'] | null): boolean =>
  user !== null && user.blockedAt === undefined && user.deletingSince === undefined;

const isActiveUser = app.internalQuery({
  args: { userId: v.id('users') },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => isActive(await ctx.db.get(userId)),
});

/** The guard. An action has no `db`, so there it asks a query. */
async function activeUserId(ctx: GenericQueryCtx<DataModel> | GenericActionCtx<DataModel>): Promise<UserId | null> {
  const userId = (await getAuthUserId(ctx)) as UserId | null;
  if (userId === null) return null;
  const active: boolean = 'db' in ctx ? isActive(await ctx.db.get(userId)) : await ctx.runQuery(internal.functions.isActiveUser, { userId });
  return active ? userId : null;
}

async function requireActiveUserId(ctx: GenericQueryCtx<DataModel> | GenericActionCtx<DataModel>): Promise<UserId> {
  const userId = await activeUserId(ctx);
  if (userId === null) throw new ConvexError({ code: 'NotSignedIn' });
  return userId;
}

const viewer = app.query({
  args: {},
  handler: async (ctx) => {
    const userId = await activeUserId(ctx);
    return userId === null ? null : { name: (await ctx.db.get(userId))?.name };
  },
});

const listNotes = app.query({
  args: {},
  handler: async (ctx) => {
    const userId = await activeUserId(ctx);
    if (userId === null) return [];
    const notes = await ctx.db.query('notes').withIndex('by_owner', (q) => q.eq('owner', userId)).collect();
    return notes.map(({ text }) => text);
  },
});

const editNote = app.mutation({
  args: { note: v.id('notes'), text: v.string() },
  handler: async (ctx, { note, text }) => {
    const userId = await requireActiveUserId(ctx);
    if ((await ctx.db.get(note))?.owner !== userId) throw new ConvexError({ code: 'NotFound' });
    await ctx.db.patch(note, { text });
  },
});

const storeExport = app.internalMutation({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) => {
    await ctx.db.insert('exports', { owner: userId });
  },
});

const startExport = app.action({
  args: {},
  handler: async (ctx) => {
    const userId = await requireActiveUserId(ctx);
    await ctx.runMutation(internal.functions.storeExport, { userId });
  },
});

const functions = { isActiveUser, viewer, listNotes, editNote, storeExport, startExport };
const { api, internal, createTest } = app.defineModules({ functions });

const NAMES = ['viewer', 'listNotes', 'editNote', 'startExport'] as const;
type Name = (typeof NAMES)[number];

/** What both adapters need: rows, and a way to call a function with or without a session. */
interface Backend {
  insertUser(user: { name: string; blockedAt?: number; deletingSince?: number }): Promise<string>;
  insertNote(owner: string): Promise<string>;
  patchUser(id: string, fields: { blockedAt?: number | undefined; deletingSince?: number | undefined }): Promise<void>;
  deleteUserAndRows(id: string): Promise<void>;
  rows(): Promise<unknown>;
  call(name: Name, args: Record<string, string>, userId: string | null): Promise<unknown>;
}

function signedInFunctions(backend: Backend): SignedInFunctions {
  const notes = new Map<string, string>();
  const call = (name: string, person: string, userId: string | null) => {
    const args: Record<string, string> = name === 'editNote' ? { note: notes.get(person)!, text: 'Edited' } : {};
    return backend.call(name as Name, args, userId);
  };
  return {
    names: NAMES,
    async addAccount(storedAs: StoredAs) {
      const person = await backend.insertUser({
        name: 'Ann',
        ...(storedAs === 'blocked' && { blockedAt: 1 }),
        ...(storedAs === 'being deleted' && { deletingSince: 1 }),
      });
      notes.set(person, await backend.insertNote(person));
      return person;
    },
    call: (name, person) => call(name, person, person),
    callSignedOut: (name, person) => call(name, person, null),
    block: (person) => backend.patchUser(person, { blockedAt: 2 }),
    unblock: (person) => backend.patchUser(person, { blockedAt: undefined }),
    beginDeletion: (person) => backend.patchUser(person, { deletingSince: 2 }),
    finishDeletion: (person) => backend.deleteUserAndRows(person),
    stored: () => backend.rows(),
  };
}

export function onConvexTest(): SignedInFunctions {
  const t = createTest();
  return signedInFunctions({
    insertUser: (user) => t.run((ctx) => ctx.db.insert('users', user)),
    insertNote: (owner) => t.run((ctx) => ctx.db.insert('notes', { owner: owner as UserId, text: 'First' })),
    patchUser: (id, fields) => t.run((ctx) => ctx.db.patch(id as UserId, fields)),
    deleteUserAndRows: (id) =>
      t.run(async (ctx) => {
        const owner = id as UserId;
        for (const note of await ctx.db.query('notes').withIndex('by_owner', (q) => q.eq('owner', owner)).collect()) await ctx.db.delete(note._id);
        for (const row of await ctx.db.query('exports').withIndex('by_owner', (q) => q.eq('owner', owner)).collect()) await ctx.db.delete(row._id);
        await ctx.db.delete(owner);
      }),
    rows: () => t.run(async (ctx) => [await ctx.db.query('users').collect(), await ctx.db.query('notes').collect(), await ctx.db.query('exports').collect()]),
    call(name, args, userId) {
      // The library puts the session's ID behind the user's.
      const caller = userId === null ? t : t.withIdentity({ subject: `${userId}|session` });
      if (name === 'editNote') return caller.mutation(api.functions.editNote, args as { note: GenericId<'notes'>; text: string });
      return name === 'startExport' ? caller.action(api.functions.startExport, {}) : caller.query(api.functions[name], {});
    },
  });
}

export function onAContextMadeByHand(): SignedInFunctions {
  const world = { tables: {} as Tables, seq: 0 };
  const db = database(world);
  const handler = (name: string) => handlerOf(name, functions[name as keyof typeof functions]);
  return signedInFunctions({
    insertUser: (user) => db.insert('users', user),
    insertNote: (owner) => db.insert('notes', { owner, text: 'First' }),
    patchUser: (id, fields) => db.patch(id, fields),
    async deleteUserAndRows(id) {
      for (const row of [...(await db.query('notes').collect()), ...(await db.query('exports').collect())]) {
        if (row.owner === id) await db.delete(row._id);
      }
      await db.delete(id);
    },
    rows: async () => world.tables,
    call(name, args, userId) {
      const auth = { getUserIdentity: async () => (userId === null ? null : { subject: `${userId}|session` }) };
      const run = (ref: unknown, runArgs: unknown) => handler(getFunctionName(ref as never).split(':')[1]!)({ db, auth }, runArgs);
      return handler(name)(name === 'startExport' ? { auth, runQuery: run, runMutation: run } : { db, auth }, args);
    },
  });
}
