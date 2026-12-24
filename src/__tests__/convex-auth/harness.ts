/**
 * Runs the generated app's real Convex auth: templates/backend/convex/auth.ts
 * and its code providers, on the real @convex-dev/auth signIn action and store
 * mutation, against an in-memory database.
 *
 * Only the Convex runtime is a stand-in, and only as far as these functions
 * need it: `ctx.db`, `runMutation`/`runQuery` by function name, a mutation that
 * throws rolling its writes back, a ConvexError keeping its data across the
 * runMutation boundary, and Resend's HTTP API (`fetch`) collecting the mail.
 *
 * It reaches the library only through what auth.ts imports (its public
 * entry points), never into its dist/ files, so a release that moves those
 * files can't break the harness. What it does rely on is convex/server's
 * `_handler` on registered functions (convex-test reads it too);
 * `handlerOf` fails loudly if that goes away.
 *
 * Calling `_handler` skips Convex's argument and schema validators, so a call
 * real Convex would refuse for its shape (an array email, say) reaches the
 * handlers here. That only makes the harness more permissive: every attack in
 * library.test.ts is one a well-formed call can make.
 */
import { generateKeyPairSync } from 'node:crypto';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';

type Doc = Record<string, unknown> & { _id: string; _creationTime: number };
export type Tables = Record<string, Record<string, Doc>>;
type Handler = (ctx: unknown, args: unknown) => Promise<unknown>;
export type Mail = { to: string; subject: string; code: string };

/** What a client would get back from `auth:signIn`. */
export type Answer =
  | { tokens: true }
  | { tokens: null }
  | { started: true }
  | { convexError: unknown }
  // Any other error: a production deployment shows it as "Server Error".
  | { serverError: string };

export function handlerOf(name: string, fn: unknown): Handler {
  const handler = (fn as { _handler?: unknown } | null)?._handler;
  if (typeof handler !== 'function') {
    throw new Error(
      `convex-auth harness: ${name} has no _handler. convex/server no longer exposes a registered ` +
        "function's handler there; update handlerOf for the convex version in package.json.",
    );
  }
  return handler as Handler;
}

/** Keys and URLs the library reads when it issues a session's tokens. */
export function setAuthEnv(): void {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.JWT_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.CONVEX_SITE_URL = 'https://example.convex.site';
  process.env.SITE_URL = 'https://example.com';
  // The library logs every refused code at INFO or WARN; the answers are what the tests check.
  process.env.AUTH_LOG_LEVEL = 'ERROR';
}

/** An in-memory `ctx.db` over `world.tables`. */
export function database(world: { tables: Tables; seq: number }) {
  // Not `|`: the auth library ends a user's ID there when it reads a session (`<user>|<session>`).
  const tableOf = (id: string) => id.split(':')[0]!;
  const rowsOf = (table: string) => Object.values(world.tables[table] ?? {});

  type Expr = { field: string } | { op: string; args: unknown[] };
  const filterBuilder = {
    field: (field: string): Expr => ({ field }),
    eq: (...args: unknown[]): Expr => ({ op: 'eq', args }),
    neq: (...args: unknown[]): Expr => ({ op: 'neq', args }),
    and: (...args: unknown[]): Expr => ({ op: 'and', args }),
    or: (...args: unknown[]): Expr => ({ op: 'or', args }),
    not: (...args: unknown[]): Expr => ({ op: 'not', args }),
  };
  const evaluate = (expr: unknown, row: Doc): unknown => {
    if (expr !== null && typeof expr === 'object' && 'field' in expr) return row[(expr as { field: string }).field];
    if (expr !== null && typeof expr === 'object' && 'op' in expr) {
      const { op, args } = expr as { op: string; args: unknown[] };
      const values = args.map((arg) => evaluate(arg, row));
      if (op === 'eq') return values[0] === values[1];
      if (op === 'neq') return values[0] !== values[1];
      if (op === 'and') return values.every(Boolean);
      if (op === 'or') return values.some(Boolean);
      if (op === 'not') return !values[0];
      throw new Error(`convex-auth harness: filter op ${op} is not implemented`);
    }
    return expr;
  };

  function query(table: string) {
    const conditions: Array<(row: Doc) => boolean> = [];
    let descending = false;
    const matching = () => {
      const rows = rowsOf(table)
        .filter((row) => conditions.every((condition) => condition(row)))
        .sort((a, b) => a._creationTime - b._creationTime);
      return (descending ? rows.reverse() : rows).map((row) => structuredClone(row));
    };
    const builder = {
      withIndex(_index: string, range?: (q: unknown) => unknown) {
        const compare = (test: (value: unknown, bound: unknown) => boolean) => (field: string, bound: unknown) => {
          conditions.push((row) => test(row[field], bound));
          return bounds;
        };
        const bounds = {
          eq: compare((value, bound) => value === bound),
          gt: compare((value, bound) => (value as number) > (bound as number)),
          gte: compare((value, bound) => (value as number) >= (bound as number)),
          lt: compare((value, bound) => (value as number) < (bound as number)),
          lte: compare((value, bound) => (value as number) <= (bound as number)),
        };
        range?.(bounds);
        return builder;
      },
      filter(predicate: (q: typeof filterBuilder) => unknown) {
        const expr = predicate(filterBuilder);
        conditions.push((row) => Boolean(evaluate(expr, row)));
        return builder;
      },
      order(order: 'asc' | 'desc') {
        descending = order === 'desc';
        return builder;
      },
      async collect() {
        return matching();
      },
      async take(n: number) {
        return matching().slice(0, n);
      },
      async first() {
        return matching()[0] ?? null;
      },
      async unique() {
        const rows = matching();
        if (rows.length > 1) throw new Error(`unique() matched ${rows.length} rows in ${table}`);
        return rows[0] ?? null;
      },
      async *[Symbol.asyncIterator]() {
        yield* matching();
      },
    };
    return builder;
  }

  const located = (id: string, action: string) => {
    const row = world.tables[tableOf(id)]?.[id];
    if (!row) throw new Error(`convex-auth harness: ${action} of a document that does not exist: ${id}`);
    return row;
  };
  return {
    query,
    async get(id: string) {
      const row = world.tables[tableOf(id)]?.[id];
      return row ? structuredClone(row) : null;
    },
    async insert(table: string, doc: Record<string, unknown>) {
      const _id = `${table}:${++world.seq}`;
      const fields = Object.fromEntries(Object.entries(doc).filter(([, value]) => value !== undefined));
      (world.tables[table] ??= {})[_id] = structuredClone({ ...fields, _id, _creationTime: world.seq });
      return _id;
    },
    async patch(id: string, fields: Record<string, unknown>) {
      const row = located(id, 'patch');
      for (const [key, value] of Object.entries(fields)) {
        if (value === undefined) delete row[key];
        else row[key] = structuredClone(value);
      }
    },
    async replace(id: string, doc: Record<string, unknown>) {
      const { _creationTime } = located(id, 'replace');
      world.tables[tableOf(id)]![id] = structuredClone({ ...doc, _id: id, _creationTime });
    },
    async delete(id: string) {
      located(id, 'delete');
      delete world.tables[tableOf(id)]![id];
    },
    normalizeId(table: string, id: string) {
      return id.startsWith(`${table}:`) && world.tables[table]?.[id] ? id : null;
    },
  };
}

/**
 * A backend holding the given Convex modules, keyed the way Convex names their
 * functions (`auth:store`, `rateLimit:guard`, …).
 */
export function convexBackend(modules: Record<string, Record<string, unknown>>) {
  const world = { tables: {} as Tables, seq: 0 };
  const db = database(world);
  const functions = new Map<string, Handler>();
  for (const [moduleName, exports] of Object.entries(modules)) {
    for (const [exportName, fn] of Object.entries(exports)) {
      if ((fn as { _handler?: unknown } | null)?._handler !== undefined) functions.set(`${moduleName}:${exportName}`, handlerOf(`${moduleName}:${exportName}`, fn));
    }
  }
  const handler = (ref: unknown) => {
    const name = typeof ref === 'string' ? ref : getFunctionName(ref as never);
    const found = functions.get(name);
    if (!found) throw new Error(`convex-auth harness: no function ${name} in the backend`);
    return found;
  };

  const mailbox: Mail[] = [];
  const fetchStub = (async (url: unknown, init?: { body?: unknown }) => {
    if (String(url) !== 'https://api.resend.com/emails') throw new Error(`convex-auth harness: unexpected fetch to ${String(url)}`);
    const body = JSON.parse(String(init?.body)) as { to: string[]; subject: string; html: string };
    mailbox.push({ to: body.to[0]!, subject: body.subject, code: /\b(\d{8})\b/.exec(body.html)?.[1] ?? '' });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const noIdentity = { getUserIdentity: async () => null };
  const scheduler = {
    runAfter: async () => {
      throw new Error('convex-auth harness: nothing in these flows schedules a function');
    },
  };
  const mutationCtx = { db, auth: noIdentity, scheduler };

  /** One transaction: a throw rolls its writes back, and crosses to the caller as Convex sends it. */
  async function runMutation(ref: unknown, args: unknown): Promise<unknown> {
    const run = handler(ref);
    const snapshot = structuredClone(world.tables);
    const seq = world.seq;
    try {
      return structuredClone(await run(mutationCtx, structuredClone(args)));
    } catch (error) {
      world.tables = snapshot;
      world.seq = seq;
      if (error instanceof ConvexError) throw new ConvexError(structuredClone(error.data));
      throw new Error(error instanceof Error ? error.message : String(error));
    }
  }
  async function runQuery(ref: unknown, args: unknown): Promise<unknown> {
    return structuredClone(await handler(ref)({ db, auth: noIdentity }, structuredClone(args)));
  }
  const actionCtx = {
    auth: noIdentity,
    runMutation,
    runQuery,
    runAction: async () => {
      throw new Error('convex-auth harness: nothing in these flows runs an action');
    },
    scheduler,
  };

  return {
    mailbox,
    fetchStub,
    /** Calls `auth:signIn` as the client does, and returns what the client would see. */
    async signIn(provider: string | undefined, params: Record<string, unknown>): Promise<Answer> {
      try {
        const result = (await handler('auth:signIn')(actionCtx, { provider, params })) as { tokens?: unknown; started?: boolean };
        if (result.started) return { started: true };
        if (result.tokens === null) return { tokens: null };
        if (result.tokens) return { tokens: true };
        throw new Error(`convex-auth harness: signIn answered ${JSON.stringify(result)}`);
      } catch (error) {
        if (error instanceof ConvexError) return { convexError: error.data };
        if (error instanceof Error && error.message.startsWith('convex-auth harness:')) throw error;
        return { serverError: error instanceof Error ? error.message : String(error) };
      }
    },
    rows(table: string): Doc[] {
      return Object.values(world.tables[table] ?? {}).map((row) => structuredClone(row));
    },
  };
}
