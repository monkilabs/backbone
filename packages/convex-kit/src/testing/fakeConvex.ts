import { ConvexError, asObjectValidator, type PropertyValidators, type Value } from 'convex/values';
import type { ValidatorLike } from '../validator.js';
import { bindAuth, identityOf, type AuthMocks, type Identity } from './auth.js';
import { createQueryDatabase, createWriter, type View } from './database.js';
import { Files, type Upload } from './files.js';
import { kindOf, refName, type FunctionKind } from './functions.js';
import type { Author } from './journal.js';
import type { ReadMeter } from './meter.js';
import { Store, type Row, type SchemaLike } from './store.js';
import { checkValue } from './validators.js';
import { copy, droppedField, isPlainObject, send, show, type Fields } from './values.js';

type Definition = { args?: unknown; returns?: unknown; handler: (ctx: unknown, args: unknown) => unknown };
/** Stands in for a function a suite does not want to run. It is called with the arguments. */
type Stub = (args: unknown) => unknown;

export type ScheduledCall = { id: string; name: string; args: unknown; delayMs?: number; runAt?: number };

type Switches = {
  /** Meters every query and mutation, and fails one that reads past Convex's limits (`READ_LIMITS`). On unless set to false. */
  readLimits?: boolean;
  /**
   * What a function throws reaches its caller (`ctx.runQuery`, `runMutation`,
   * `runAction`) as Convex delivers it: a `ConvexError` with its `data`, and
   * anything else as a new `Error` with the message alone. On unless set to false.
   */
  convexErrors?: boolean;
};

export type BackendOptions = Switches & {
  /** Rows per table, checked against the schema. */
  seed?: Record<string, Fields[]>;
  /** What `ctx.runQuery` and its siblings can call: modules by name (`{ reports }`), or a definition or a stub by `module/function`. */
  functions?: Record<string, unknown>;
};

export type AppOptions = Switches & {
  /** The app's own `schema.ts`. */
  schema: SchemaLike;
  /** The app's mocks of `@convex-dev/auth/server`. Each backend a test makes gives them their behaviour again. */
  auth?: AuthMocks;
};

/** Runs its work one after another. */
class Turns {
  private last: Promise<unknown> = Promise.resolve();

  take<T>(work: () => T | Promise<T>): Promise<T> {
    const mine = this.last.then(work);
    this.last = mine.catch(() => undefined);
    return mine;
  }
}

/** `author` signs what is written in it: the mutation, or the one that called this query. */
type Transaction = { view: View; meter: ReadMeter | null; turns: Turns; author: Author | null };
type Call = { identity: Identity; name: string; expected?: FunctionKind['kind']; parent?: Transaction | undefined };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What a caller gets when the function it called throws, as Convex's `performAsyncSyscall` builds it. A property set on the error does not cross. */
function acrossCall(error: unknown): Error {
  if (typeof error !== 'object' || error === null || !(Symbol.for('ConvexError') in error)) return new Error(messageOf(error));
  const rethrown = new ConvexError<Value>(messageOf(error));
  rethrown.data = send((error as ConvexError<Value>).data, 'the data of a ConvexError');
  return rethrown;
}

function createBackend(app: AppOptions, options: BackendOptions) {
  const readLimits = options.readLimits ?? app.readLimits ?? true;
  const convexErrors = options.convexErrors ?? app.convexErrors ?? true;
  const store = new Store(app.schema);
  const files = new Files(store);
  const registry = new Map<string, Definition | Stub>();
  const scheduled: ScheduledCall[] = [];
  const transactions: ReadMeter[] = [];
  const live: View = (table) => store.rows(table);

  // Convex runs mutations as serializable transactions: two that race end as if
  // one ran after the other. Two async handlers run here at once would
  // interleave at every await, so mutations take turns, and a query reads the
  // tables as they were when it began, without a running mutation's writes.
  const turns = new Turns();

  /** What a transaction calls runs inside it: on its view, and on its meter. */
  function begin(name: string, view: View, author: Author | null, parent?: Transaction): Transaction {
    const meter = parent ? parent.meter : readLimits ? { name, documents: 0, bytes: 0, ranges: 0 } : null;
    if (meter && !parent) transactions.push(meter);
    return { view, meter, turns: new Turns(), author };
  }

  function beginQuery(name: string, parent?: Transaction): Transaction {
    if (parent) return begin(name, parent.view, parent.author, parent);
    const tables = store.committed();
    return begin(name, (table) => tables.get(table) ?? [], null);
  }

  function checkArgs(definition: Definition, args: Fields, name: string): void {
    if (definition.args === undefined) return;
    const problem = checkValue(asObjectValidator(definition.args as PropertyValidators), args, 'args', store.tableOf);
    if (problem) throw new Error(`ArgumentValidationError in ${name}: ${problem}`);
  }

  /** The arguments as the function gets them: a copy, and an empty object for none. */
  function argumentsFor(name: string, args: unknown): Fields {
    const given = args === undefined ? {} : args;
    if (!isPlainObject(given)) throw new Error(`fakeConvex: the arguments of ${name} must be an object, got ${show(given)}`);
    return send(given, `the arguments of ${name}`);
  }

  function schedule(ref: unknown, args: unknown, when: { delayMs: number } | { runAt: number }): string {
    const name = refName(ref);
    const [option, ms] = 'delayMs' in when ? ['delayMs', when.delayMs] : ['runAt', when.runAt];
    if (typeof ms !== 'number' || !Number.isFinite(ms) || (option === 'delayMs' && ms < 0)) {
      throw new Error(`fakeConvex: ${name} was scheduled with ${option} ${show(ms)}; it must be a finite number${option === 'delayMs' ? ', and not negative' : ''}`);
    }
    const own = argumentsFor(name, args);
    const target = registry.get(name);
    if (target && typeof target !== 'function') checkArgs(target, own, name);
    const scheduledTime = 'delayMs' in when ? Date.now() + when.delayMs : when.runAt;
    const id = store.insert('_scheduled_functions', { name, args: [own], scheduledTime, state: { kind: 'pending' } });
    scheduled.push({ id, name, args: copy(own), ...when });
    store.journal.aside(() => void unschedule(id));
    return id;
  }

  function cancel(id: string): void {
    const found = store.locate(id, 'scheduler.cancel');
    if (found.table !== '_scheduled_functions') throw new Error(`fakeConvex: scheduler.cancel(${show(id)}): an id of "${found.table}"`);
    store.patch(found, { state: { kind: 'canceled' } }, 'scheduler.cancel');
    for (const call of unschedule(id)) {
      store.journal.aside(() => {
        scheduled.push(call);
        scheduled.sort((a, b) => store.orderOf(a.id) - store.orderOf(b.id));
      });
    }
  }

  function unschedule(id: string): ScheduledCall[] {
    const at = scheduled.findIndex((call) => call.id === id);
    return at === -1 ? [] : scheduled.splice(at, 1);
  }

  const schedulerOf = (author: Author | null) => {
    const signed = <T>(work: () => T): T => store.journal.as(author, work);
    return {
      runAfter: async (delayMs: number, ref: unknown, args?: unknown) => signed(() => schedule(ref, args, { delayMs })),
      runAt: async (time: number | Date, ref: unknown, args?: unknown) => signed(() => schedule(ref, args, { runAt: typeof time === 'number' ? time : Number(time ?? NaN) })),
      cancel: async (id: string) => signed(() => cancel(id)),
    };
  };

  const vectorSearch = async (table: string, index: string): Promise<never> => {
    throw new Error(`fakeConvex: ctx.vectorSearch('${table}', '${index}') is not supported yet: this backend has no vector search`);
  };

  const authOf = (identity: Identity) => ({ getUserIdentity: async () => identity });
  const calls = (identity: Identity, parent?: Transaction) => {
    const to = (expected: FunctionKind['kind']) => (ref: unknown, args?: unknown) => call(ref, args, { identity, expected, parent });
    return { runQuery: to('query'), runMutation: to('mutation'), runAction: to('action') };
  };
  const queryContext = (identity: Identity, transaction: Transaction) => ({
    db: createQueryDatabase(store, transaction.view, transaction.meter),
    auth: authOf(identity),
    storage: files.reader(),
    runQuery: calls(identity, transaction).runQuery,
  });
  const mutationContext = (identity: Identity, transaction: Transaction) => ({
    db: createWriter(store, transaction.view, transaction.meter, transaction.author),
    auth: authOf(identity),
    storage: files.writer(transaction.author),
    scheduler: schedulerOf(transaction.author),
    runQuery: calls(identity, transaction).runQuery,
    runMutation: calls(identity, transaction).runMutation,
  });
  const actionContext = (identity: Identity) => ({ auth: authOf(identity), storage: files.storage, scheduler: schedulerOf(null), vectorSearch, ...calls(identity) });

  async function execute(fn: unknown, args: unknown, { identity, name, expected, parent }: Call): Promise<unknown> {
    const kind = kindOf(fn)?.kind;
    if (!kind) throw new Error(`fakeConvex: ${name} is not a function built by the stand-in for _generated/server`);
    if (expected && kind !== expected) throw new Error(`fakeConvex: ${name} is a ${kind}, called as a ${expected}`);
    if (kind === 'httpAction') throw new Error(`fakeConvex: ${name} is an httpAction; call it with t.actionContext() and a Request instead`);
    const definition = fn as Definition;
    const own = argumentsFor(name, args);
    checkArgs(definition, own, name);
    const answer = async (ctx: unknown): Promise<unknown> => {
      // A handler that returns nothing returns null to its caller.
      const result = send((await definition.handler(ctx, own)) ?? null, `the result of ${name}`);
      if (definition.returns !== undefined) {
        const problem = checkValue(asObjectOrValidator(definition.returns), result, 'return value', store.tableOf);
        if (problem) throw new Error(`ReturnsValidationError in ${name}: ${problem}`);
      }
      return result;
    };
    if (kind === 'query') return answer(queryContext(identity, beginQuery(name, parent)));
    if (kind === 'action') return answer(actionContext(identity));
    const author: Author = { name, parent: parent?.author ?? null, over: false };
    return (parent?.turns ?? turns).take(() => store.atomically(author, () => answer(mutationContext(identity, begin(name, live, author, parent)))));
  }

  async function call(ref: unknown, args: unknown, { identity, expected, parent }: Omit<Call, 'name'>): Promise<unknown> {
    const name = refName(ref);
    const target = registry.get(name);
    if (target === undefined) throw new Error(`fakeConvex: no function registered for "${name}"; pass it (or a stub) in \`functions\``);
    try {
      if (typeof target === 'function') {
        const own = argumentsFor(name, args);
        return send((await store.journal.as(parent?.author ?? null, () => target(own))) ?? null, `the result of the stub for ${name}`);
      }
      return await execute(target, args, { identity, name, parent, ...(expected ? { expected } : {}) });
    } catch (error) {
      throw convexErrors ? acrossCall(error) : error;
    }
  }

  function register(givenName: string, value: unknown): void {
    // A library that calls the app's functions names them `module:function`.
    const name = refName(givenName);
    if (typeof value === 'function' || kindOf(value)) {
      registry.set(name, value as Definition | Stub);
      return;
    }
    if (value === null || typeof value !== 'object') throw new Error(`fakeConvex: "${name}" is registered as ${show(value)}, which is no function and no module`);
    for (const [exported, definition] of Object.entries(value)) {
      if (kindOf(definition)) registry.set(`${name}/${exported}`, definition as Definition);
    }
  }

  if (app.auth) bindAuth(app.auth, store);
  for (const [name, value] of Object.entries(options.functions ?? {})) register(name, value);
  for (const [table, rows] of Object.entries(options.seed ?? {})) for (const row of rows) store.insert(table, row);

  return {
    /**
     * Runs a function as Convex would: checked arguments, the context its kind
     * gets, a checked result. `userId` signs the call in as that user, in the
     * `authSessions` row `sessionId` when the test has one.
     *
     * An `undefined` inside an argument is refused. Convex drops it on the way,
     * so a helper such as `t.run(patchRow, { id, fields: { paidAt: undefined } })`
     * would leave the row as it was, and its test could pass without testing
     * anything. `patch` below removes a field.
     */
    run: async <Result = unknown>(fn: unknown, args: unknown = {}, { userId = null, sessionId }: { userId?: string | null; sessionId?: string } = {}) => {
      const name = [...registry].find(([, registered]) => registered === fn)?.[0] ?? 'run()';
      const dropped = droppedField(args);
      if (dropped) throw new Error(`fakeConvex: run(): args${dropped} is undefined, which Convex drops before the function sees it; leave it out, or remove a row's field with patch()`);
      return (await execute(fn, args, { identity: identityOf(userId, sessionId), name })) as Result;
    },
    /**
     * The context an action gets, for code that is no function definition: an
     * `httpAction` handler (`await handler(t.actionContext(), request)`), or a
     * callback a library runs in an action. Signed out unless `userId` is given.
     */
    actionContext: ({ userId = null, sessionId }: { userId?: string | null; sessionId?: string } = {}) => actionContext(identityOf(userId, sessionId)),
    /** Seeds a row, checked against the schema. May set `_id` and `_creationTime`. */
    insert: (table: string, value: Fields): string => store.insert(table, value),
    /** Changes a row between two calls: sets the fields given, and removes those given as `undefined`. */
    patch: (id: string, fields: Fields): void => store.patch(store.locate(id, 'patch'), fields, 'patch'),
    /** Deletes a row between two calls, a stored file among them. */
    delete: (id: string): void => store.remove(store.locate(id, 'delete')),
    /** Puts a file in storage as the browser's POST to an upload URL leaves it: a Blob, or its `size` and `contentType`. */
    upload: (file: Upload): string => files.upload(file),
    /** A copy of every row of `table`, in the order they were inserted. */
    rows: (table: string): Row[] => {
      store.assertTable(table, 'rows()');
      return store.rows(table).map(copy);
    },
    /** A copy of the document, or null once it is deleted. */
    doc: (id: string): Row | null => copy(store.find(id) ?? null),
    /** Registers a definition, a module of them, or a stub, as `functions` does. */
    register,
    /** Every `scheduler.runAfter` and `runAt` call that was not cancelled, in order. */
    scheduled,
    /** What each query and mutation read, in the order they began. Empty with `readLimits: false`. */
    transactions,
  };
}

/** `returns` may be a validator, or an object of them, as `args` may. */
const asObjectOrValidator = (returns: unknown) => asObjectValidator(returns as PropertyValidators) as unknown as ValidatorLike;

export type FakeConvex = ReturnType<typeof createBackend>;

/** Makes an app's `fakeConvex`: each call of it is an empty backend with the app's schema. */
export function createFakeConvex(app: AppOptions): (options?: BackendOptions) => FakeConvex {
  return (options = {}) => createBackend(app, options);
}
