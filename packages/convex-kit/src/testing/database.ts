import type { Author } from './journal.js';
import { charge, type ReadMeter } from './meter.js';
import { createQuery, type QueryInitializer } from './query.js';
import { isSystemTable, type Row, type Store } from './store.js';
import { copy, show, type Fields } from './values.js';

/** What a transaction sees of a table. */
export type View = (table: string) => readonly Row[];

type IdArguments = [id: string] | [table: string, id: string];

/** `db.get(id)` and `db.get(table, id)`: Convex takes both, and refuses an id that is not of the table named. */
function idIn(store: Store, args: readonly unknown[], method: string): string {
  const [table, id] = args.length > 1 ? args : [undefined, args[0]];
  const actual = store.tableOf(id);
  if (actual === undefined) throw new Error(`fakeConvex: ${method}(${show(id)}): not an id this backend issued`);
  if (table !== undefined && table !== actual) throw new Error(`fakeConvex: ${method}('${String(table)}', ${show(id)}): an id of "${actual}"`);
  return id as string;
}

export type SystemReader = {
  get(...args: IdArguments): Promise<Row | null>;
  query(table: string): QueryInitializer;
  normalizeId(table: string, id: string): string | null;
};
export type DatabaseReader = SystemReader & { system: SystemReader };
export type DatabaseWriter = DatabaseReader & {
  insert(table: string, value: Fields): Promise<string>;
  patch(...args: [...IdArguments, value: Fields]): Promise<void>;
  replace(...args: [...IdArguments, value: Fields]): Promise<void>;
  delete(...args: IdArguments): Promise<void>;
};

export function createReader(store: Store, view: View, meter: ReadMeter | null): DatabaseReader {
  const side = (system: boolean): SystemReader => {
    const db = system ? 'db.system' : 'db';
    // Convex keeps its own tables and the app's apart, on both sides.
    const assertSide = (table: string, action: string) => {
      if (isSystemTable(table) !== system) throw new Error(`fakeConvex: ${action} on a ${system ? 'user' : 'system'} table; use ${system ? 'db' : 'db.system'}`);
    };
    return {
      get: async (...args) => {
        const id = idIn(store, args, `${db}.get`);
        const table = store.tableOf(id) as string;
        assertSide(table, `${db}.get(${show(id)})`);
        const row = view(table).find((candidate) => candidate._id === id);
        charge(meter, row ? [row] : [], 1);
        return row ? copy(row) : null;
      },
      query: (table) => {
        store.assertTable(table, `${db}.query`);
        assertSide(table, `${db}.query('${table}')`);
        return createQuery(store, table, () => view(table), meter);
      },
      normalizeId: (table, id) => {
        store.assertTable(table, `${db}.normalizeId`);
        assertSide(table, `${db}.normalizeId('${table}')`);
        return store.tableOf(id) === table ? id : null;
      },
    };
  };
  return { ...side(false), system: side(true) };
}

export function createWriter(store: Store, view: View, meter: ReadMeter | null, author: Author | null): DatabaseWriter {
  const target = (args: readonly unknown[], method: string) => {
    const found = store.locate(idIn(store, args, method), method);
    if (isSystemTable(found.table)) throw new Error(`fakeConvex: ${method}(${show(found.row._id)}): system tables are read-only`);
    return found;
  };
  const signed = <T>(work: () => T): T => store.journal.as(author, work);
  return {
    ...createReader(store, view, meter),
    insert: async (table, value) => {
      if (isSystemTable(table)) throw new Error(`fakeConvex: insert into system table "${table}"`);
      if (Object.hasOwn(value, '_id') || Object.hasOwn(value, '_creationTime')) throw new Error('fakeConvex: insert() must not set _id or _creationTime');
      return signed(() => store.insert(table, value));
    },
    patch: async (...args) => signed(() => store.patch(target(args.slice(0, -1), 'db.patch'), args.at(-1) as Fields, 'db.patch')),
    replace: async (...args) => signed(() => store.replace(target(args.slice(0, -1), 'db.replace'), args.at(-1) as Fields, 'db.replace')),
    delete: async (...args) => signed(() => store.remove(target(args, 'db.delete'))),
  };
}

/** The reader a query gets. A write is refused in words, where a missing method would only be a TypeError. */
export function createQueryDatabase(store: Store, view: View, meter: ReadMeter | null): DatabaseWriter {
  const readOnly = (method: string) => async (): Promise<never> => {
    throw new Error(`fakeConvex: db.${method}() in a query; queries are read-only`);
  };
  return { ...createReader(store, view, meter), insert: readOnly('insert'), patch: readOnly('patch'), replace: readOnly('replace'), delete: readOnly('delete') };
}
