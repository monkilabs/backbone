import { compare, fieldOf } from './filter.js';
import { operand, type Fields } from './values.js';

export type IndexDefinition = { name: string; fields: readonly string[] };
type LowerOp = 'gt' | 'gte';
type UpperOp = 'lt' | 'lte';
type Bound<Op> = { field: string; op: Op; value: unknown };
export type Range = { eqs: Array<[field: string, value: unknown]>; lower: Bound<LowerOp> | null; upper: Bound<UpperOp> | null };

/** What `withIndex(name, (q) => …)` is given. */
export type RangeBuilder = Record<'eq' | LowerOp | UpperOp, (field: string, value: unknown) => RangeBuilder>;

/** The fields rows of an index are ordered by: every index but `by_id` ends in `_creationTime`. */
export const orderedFields = (index: IndexDefinition): readonly string[] => (index.name === 'by_id' ? index.fields : [...index.fields, '_creationTime']);

/** Builds a `withIndex` range the way Convex's IndexRangeBuilder allows, or throws. */
export function buildRange(table: string, index: IndexDefinition, build: (q: RangeBuilder) => unknown = (q) => q): Range {
  const fields = orderedFields(index);
  const where = `withIndex('${index.name}') on "${table}" [${fields.join(', ')}]`;

  /** `range` with one comparison more. */
  const narrow = ({ eqs, lower, upper }: Range, op: 'eq' | LowerOp | UpperOp, field: string, given: unknown): Range => {
    const mustBeNext = () => {
      const next = fields[eqs.length];
      if (field !== next) throw new Error(`${where}: ${op}('${field}') must be on '${next ?? '(no field left)'}'; index fields are compared in order`);
    };
    const value = operand(given, `${where}: ${op}('${field}')`);
    if (op === 'eq') {
      if (lower || upper) throw new Error(`${where}: eq('${field}') after a range bound`);
      mustBeNext();
      return { eqs: [...eqs, [field, value]], lower, upper };
    }
    if (op === 'gt' || op === 'gte') {
      if (lower || upper) throw new Error(`${where}: ${op}('${field}') after another bound; a range has one lower bound, then one upper bound`);
      mustBeNext();
      return { eqs, lower: { field, op, value }, upper };
    }
    if (upper) throw new Error(`${where}: ${op}('${field}') after another upper bound`);
    if (!lower) mustBeNext();
    else if (field !== lower.field) throw new Error(`${where}: ${op}('${field}') must bound the same field as ${lower.op}('${lower.field}')`);
    return { eqs, lower, upper: { field, op, value } };
  };

  // As in Convex, each step answers a new builder, and each builder is good for
  // one step or for the end of the range. So `q.eq(…); return q;` is refused,
  // where one builder that remembers it all would hide the mistake.
  const ends = new WeakMap<object, () => Range>();
  const builderOf = (range: Range): RangeBuilder => {
    let used = false;
    const take = (): Range => {
      if (used) throw new Error(`${where}: this IndexRangeBuilder has already been used; each step returns a new one, so chain them: q.eq(…).eq(…)`);
      used = true;
      return range;
    };
    const step = (op: 'eq' | LowerOp | UpperOp) => (field: string, value: unknown) => builderOf(narrow(take(), op, field, value));
    const builder: RangeBuilder = { eq: step('eq'), gt: step('gt'), gte: step('gte'), lt: step('lt'), lte: step('lte') };
    ends.set(builder, take);
    return builder;
  };

  const built = build(builderOf({ eqs: [], lower: null, upper: null }));
  const end = built !== null && typeof built === 'object' ? ends.get(built) : undefined;
  if (!end) throw new Error(`${where}: the range callback must return the builder`);
  return end();
}

export function inRange(row: Fields, { eqs, lower, upper }: Range): boolean {
  if (eqs.some(([field, value]) => compare(fieldOf(row, field), value) !== 0)) return false;
  if (lower) {
    const order = compare(fieldOf(row, lower.field), lower.value);
    if (lower.op === 'gt' ? order <= 0 : order < 0) return false;
  }
  if (upper) {
    const order = compare(fieldOf(row, upper.field), upper.value);
    if (upper.op === 'lt' ? order >= 0 : order > 0) return false;
  }
  return true;
}
