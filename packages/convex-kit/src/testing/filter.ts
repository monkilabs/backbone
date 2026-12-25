import { compareValues, type Value } from 'convex/values';
import { operand, type Fields } from './values.js';

export const compare = (a: unknown, b: unknown): number => compareValues(a as Value | undefined, b as Value | undefined);

/** The value at a field path such as `address.city`. */
export const fieldOf = (row: Fields, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Fields)[key] : undefined), row);

export class FilterExpression {
  constructor(readonly evaluate: (row: Fields) => unknown) {}
}

/** What `value` stands for in each row: an expression's result, or itself. A value is checked at once, as Convex does it: also when no row is there to compare. */
export function expressionOf(value: unknown): FilterExpression {
  if (value instanceof FilterExpression) return value;
  const literal = operand(value, 'a value in a filter');
  return new FilterExpression(() => literal);
}

const expression = (evaluate: (values: unknown[]) => unknown) => (...operands: unknown[]) => {
  const expressions = operands.map(expressionOf);
  return new FilterExpression((row) => evaluate(expressions.map((one) => one.evaluate(row))));
};
// Across types too: Convex has one order for all values, in an index and in a filter.
const comparison = (accept: (order: number) => boolean) => (a: unknown, b: unknown) => expression(([left, right]) => accept(compare(left, right)))(a, b);

const unsupported = (name: string) => (): never => {
  throw new Error(`fakeConvex: q.${name}() in a filter is not supported yet; add it to filter.ts in convex-kit`);
};

/** What `filter((q) => …)` is given. */
export const filterBuilder = {
  field: (path: string) => new FilterExpression((row) => fieldOf(row, path)),
  eq: comparison((order) => order === 0),
  neq: comparison((order) => order !== 0),
  lt: comparison((order) => order < 0),
  lte: comparison((order) => order <= 0),
  gt: comparison((order) => order > 0),
  gte: comparison((order) => order >= 0),
  and: expression((values) => values.every((value) => value === true)),
  or: expression((values) => values.some((value) => value === true)),
  not: (value: unknown) => expression(([only]) => only !== true)(value),
  add: unsupported('add'),
  sub: unsupported('sub'),
  mul: unsupported('mul'),
  div: unsupported('div'),
  mod: unsupported('mod'),
  neg: unsupported('neg'),
};
