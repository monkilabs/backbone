/**
 * Questions an app has to answer about every one of its tables, read off its
 * `schema.ts`, so that a table added later is not forgotten: which can point at a
 * stored file (a sweep of orphaned files), which hold something about a person
 * (a data export, the deletion of an account).
 */
import type { ValidatorLike, ValidatorParts } from './validator.js';

/** `defineSchema(…)`, as far as it is read here. */
export type SchemaTables = { readonly tables: Record<string, { readonly validator: ValidatorLike }> };

/** Whether a value of this validator can be, or contain, an id of `table`. */
function canHoldIdOf(table: string, validator: ValidatorLike): boolean {
  const parts = validator as ValidatorParts;
  const inside = (inner: ValidatorLike) => canHoldIdOf(table, inner);
  switch (validator.kind) {
    case 'id':
      return parts.tableName === table;
    case 'any':
      return true;
    case 'object':
      return Object.values(parts.fields).some(inside);
    case 'array':
      return inside(parts.element);
    case 'record':
      return inside(parts.key) || inside(parts.value);
    case 'union':
      return parts.members.some(inside);
    default:
      return false;
  }
}

/**
 * The tables whose documents can hold an id of `table`, at any depth: `_storage`
 * for the files, `users` for an account. A `v.any()` can hold anything, so its
 * table is among them. An id kept in a `v.string()` is not seen.
 */
export function tablesHoldingIdOf<Schema extends SchemaTables>(schema: Schema, table: string): Array<keyof Schema['tables'] & string> {
  return Object.keys(schema.tables).filter((name) => canHoldIdOf(table, schema.tables[name]!.validator));
}

/** Convex's ids have about 32 characters. A longer string is text, and is not looked at. */
const MAX_ID_LENGTH = 128;

/**
 * Every id in `value`, at any depth, object keys included. `normalize` says what an
 * id is: `(text) => ctx.db.system.normalizeId('_storage', text)`. An id inside a
 * longer string, such as a JSON text, is not found.
 */
export function idsIn<Id extends string>(value: unknown, normalize: (text: string) => Id | null): Set<Id> {
  const found = new Set<Id>();
  const visit = (item: unknown): void => {
    if (typeof item === 'string') {
      const id = item.length > MAX_ID_LENGTH ? null : normalize(item);
      if (id !== null) found.add(id);
    } else if (Array.isArray(item)) {
      item.forEach(visit);
    } else if (item !== null && typeof item === 'object') {
      // An ArrayBuffer has no entries.
      for (const [key, inner] of Object.entries(item)) {
        visit(key);
        visit(inner);
      }
    }
  };
  visit(value);
  return found;
}

/** One answer to "what of this table goes into it?": the tables, or a reason per table. */
export type TableList = readonly string[] | Readonly<Record<string, string>>;

/**
 * What is wrong with a classification of the schema's tables, one sentence per
 * problem: a table in no list, in two, listed and not in the schema, or without a
 * reason. A test that expects `[]` makes whoever adds a table decide about it.
 *
 *   const lists = { exported: ['orders'], leftOut: { sessions: 'Credentials.' }, notPersonal: { plans: 'The price list.' } };
 *   expect(tableListProblems(schema, lists)).toEqual([]);
 *
 * With `personal`, the lists for data about a person, a table that holds a
 * `v.id('users')` must be in one of them.
 */
export function tableListProblems<Lists extends Readonly<Record<string, TableList>>>(
  schema: SchemaTables,
  lists: Lists,
  { personal, usersTable = 'users' }: { personal?: ReadonlyArray<keyof Lists & string>; usersTable?: string } = {},
): string[] {
  const tables = Object.keys(schema.tables);
  const names = Object.entries(lists).map(([list, content]) => ({ list, tables: Array.isArray(content) ? (content as readonly string[]) : Object.keys(content) }));
  const listsWith = (table: string) => names.filter((entry) => entry.tables.includes(table)).map((entry) => entry.list);
  const problems = tables.flatMap((table) => {
    const found = listsWith(table);
    if (found.length === 0) return [`"${table}" is in no list`];
    return found.length > 1 ? [`"${table}" is in ${found.join(' and ')}`] : [];
  });
  for (const { list, tables: listed } of names) {
    for (const table of listed) if (!tables.includes(table)) problems.push(`"${table}" is in ${list}, and not in the schema`);
  }
  for (const [list, content] of Object.entries(lists)) {
    if (Array.isArray(content)) continue;
    for (const [table, reason] of Object.entries(content)) if (reason.trim() === '') problems.push(`"${table}" is in ${list} without a reason`);
  }
  if (personal) {
    for (const table of tablesHoldingIdOf(schema, usersTable)) {
      const found = listsWith(table);
      if (found.length > 0 && !found.some((list) => personal.includes(list))) problems.push(`"${table}" can hold an id of "${usersTable}", and is in ${found.join(' and ')}`);
    }
  }
  return problems;
}
