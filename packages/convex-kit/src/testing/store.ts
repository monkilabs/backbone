import type { ValidatorLike } from '../validator.js';
import { Journal, type Author } from './journal.js';
import type { IndexDefinition } from './range.js';
import { checkValue } from './validators.js';
import { isPlainObject, send, show, type Fields } from './values.js';

export type Row = { _id: string; _creationTime: number; [field: string]: unknown };
export type Tables = Map<string, Row[]>;

/** A document, and where it is. */
export type Located = { table: string; row: Row; at: number };

/** What this harness reads of a schema: `defineSchema(…)` is one, whichever build of Convex made it. */
export type SchemaLike = {
  readonly tables: Record<string, { readonly validator: ValidatorLike; ' indexes'(): ReadonlyArray<{ indexDescriptor: string; fields: readonly string[] }> }>;
};

/** Tables Convex creates itself. Their rows are not checked against the schema. */
const SYSTEM_TABLES = ['_storage', '_scheduled_functions'];

export const isSystemTable = (table: string) => table.startsWith('_');

/** The rows, their ids, and what the schema says about them. A stored row is never changed in place: a write puts a new object there. */
export class Store {
  private readonly tables: Tables = new Map();
  private readonly tableOfId = new Map<string, string>();
  private readonly insertionOrder = new Map<string, number>();
  private lastCreationTime = 0;
  private lastId = 0;
  readonly journal = new Journal((id) => this.orderOf(id));

  constructor(private readonly schema: SchemaLike) {}

  /** The table an id belongs to, whether its document still exists or not. Undefined for an id this backend never issued. */
  readonly tableOf = (id: unknown): string | undefined => (typeof id === 'string' ? this.tableOfId.get(id) : undefined);

  /** Convex breaks index ties by document id. Insertion order stands in for it, so a page boundary among rows of one time skips none. */
  orderOf(id: string): number {
    return this.insertionOrder.get(id) ?? 0;
  }

  assertTable(table: string, action: string): void {
    if (!Object.hasOwn(this.schema.tables, table) && !SYSTEM_TABLES.includes(table)) {
      throw new Error(`fakeConvex: ${action} on "${table}", which is not a table in schema.ts`);
    }
  }

  indexesOf(table: string): IndexDefinition[] {
    const declared = this.schema.tables[table]?.[' indexes']() ?? [];
    // Convex's own indexes, on every table.
    const builtIn = [{ name: 'by_creation_time', fields: [] }, { name: 'by_id', fields: ['_id'] }];
    return [...builtIn, ...declared.map((index) => ({ name: index.indexDescriptor, fields: index.fields }))];
  }

  rows(table: string): Row[] {
    const rows = this.tables.get(table) ?? [];
    this.tables.set(table, rows);
    return rows;
  }

  find(id: string): Row | undefined {
    const table = this.tableOf(id);
    return table === undefined ? undefined : this.rows(table).find((row) => row._id === id);
  }

  locate(id: unknown, action: string): Located {
    const table = this.tableOf(id);
    if (table === undefined) throw new Error(`fakeConvex: ${action}(${show(id)}): not an id this backend issued`);
    const at = this.rows(table).findIndex((row) => row._id === id);
    const row = this.rows(table)[at];
    if (!row) throw new Error(`fakeConvex: ${action}(${show(id)}): no such document in "${table}" (deleted?)`);
    return { table, row, at };
  }

  /** May set `_id` and `_creationTime`, as a seeded row does. */
  insert(table: string, value: Fields): string {
    this.assertTable(table, 'insert');
    const { _id: givenId, _creationTime: givenTime, ...fields } = value;
    const document = send(fields, `"${table}" document`);
    this.validate(table, document);
    if (givenId !== undefined && typeof givenId !== 'string') throw new Error(`fakeConvex: _id must be a string, got ${show(givenId)}`);
    const id = givenId ?? `${table}:${++this.lastId}`;
    if (this.tableOfId.has(id)) throw new Error(`fakeConvex: id "${id}" is already used`);
    this.tableOfId.set(id, table);
    this.insertionOrder.set(id, this.insertionOrder.size + 1);
    this.lastCreationTime = typeof givenTime === 'number' ? givenTime : Math.max(Date.now(), this.lastCreationTime + 0.001);
    this.rows(table).push({ ...document, _id: id, _creationTime: this.lastCreationTime });
    this.journal.changed(table, id, null);
    return id;
  }

  /** Sets the fields given, and removes the ones given as `undefined`, as `db.patch` does. */
  patch(found: Located, value: Fields, action: string): void {
    const changes = this.own(found.row, value, action);
    const next = this.own(found.row, found.row, action);
    // `send` drops what is `undefined`, so what to remove is read off the original.
    for (const [field, item] of Object.entries(changes)) if (item === undefined) delete next[field];
    this.put(found, { ...next, ...send(changes, action) });
  }

  /** Puts these fields in the place of all the document has. */
  replace(found: Located, value: Fields, action: string): void {
    this.put(found, this.own(found.row, send(value, action), action));
  }

  /** `value` without the system fields. A write may repeat them, and never change them. */
  private own(row: Row, value: Fields, action: string): Fields {
    if (!isPlainObject(value)) throw new Error(`fakeConvex: ${action}(${show(row._id)}): the fields must be an object, got ${show(value)}`);
    for (const field of ['_id', '_creationTime']) {
      if (Object.hasOwn(value, field) && value[field] !== row[field]) throw new Error(`fakeConvex: ${action} cannot change ${field}`);
    }
    const { _id, _creationTime, ...fields } = value;
    return fields;
  }

  private put({ table, at, row }: Located, fields: Fields): void {
    this.validate(table, fields);
    this.journal.assertFree(row._id);
    this.rows(table)[at] = { ...fields, _id: row._id, _creationTime: row._creationTime };
    this.journal.changed(table, row._id, row);
  }

  remove({ table, at, row }: Located): void {
    this.journal.assertFree(row._id);
    this.rows(table).splice(at, 1);
    this.journal.changed(table, row._id, row);
  }

  /** Removes the rows `matches` picks, and answers their ids. */
  removeWhere(table: string, matches: (row: Row) => boolean): string[] {
    this.assertTable(table, 'delete');
    const ids = this.rows(table).filter(matches).map((row) => row._id);
    for (const id of ids) this.remove(this.locate(id, 'delete'));
    return ids;
  }

  /** The tables as they are now without what a running mutation wrote. Later writes do not change them. */
  committed(): Tables {
    const tables: Tables = new Map([...this.tables].map(([table, rows]) => [table, [...rows]]));
    this.journal.unwind(tables);
    return tables;
  }

  /** Runs a mutation. If it throws, nothing it wrote has happened. */
  async atomically<T>(author: Author, work: () => Promise<T>): Promise<T> {
    let failed = true;
    try {
      const result = await work();
      failed = false;
      return result;
    } finally {
      this.journal.end(author, this.tables, failed);
    }
  }

  private validate(table: string, fields: Fields): void {
    const definition = this.schema.tables[table];
    if (isSystemTable(table) || !definition) return;
    const problem = checkValue(definition.validator, fields, `"${table}" document`, this.tableOf);
    if (problem) throw new Error(`fakeConvex: the document does not match schema.ts: ${problem}`);
  }
}
