import { convexToJson, type Value } from 'convex/values';

export type Fields = Record<string, unknown>;

/** A value as an error message shows it. */
export function show(value: unknown): string {
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? `${item}n` : item)) ?? String(value);
  } catch {
    return String(value);
  }
}

// By structure, not by identity: Jest runs a suite in a realm of its own, and an
// object that Node made there does not have the suite's Object.prototype.
export function isPlainObject(value: unknown): value is Fields {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

export const isBytes = (value: unknown): value is ArrayBuffer => Object.prototype.toString.call(value) === '[object ArrayBuffer]';

/**
 * A deep copy without the fields that are `undefined`, which Convex drops.
 * Not `structuredClone`: its objects come from Node's realm under Jest, so they
 * never strictly equal a literal in the suite.
 */
export function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => copy(item)) as T;
  if (isBytes(value)) return value.slice(0) as T;
  if (!isPlainObject(value)) return value;
  const fields = Object.entries(value).filter(([, item]) => item !== undefined);
  return Object.fromEntries(fields.map(([key, item]) => [key, copy(item)])) as T;
}

/** The path of the first `undefined` in an object inside `value`; an own field of `value` itself is not reported. */
export function droppedField(value: unknown, at = ''): string | undefined {
  for (const [key, item] of Array.isArray(value) || isPlainObject(value) ? Object.entries(value) : []) {
    const here = Array.isArray(value) ? `${at}[${key}]` : `${at}.${key}`;
    if (item === undefined && at !== '' && !Array.isArray(value)) return here;
    const inside = droppedField(item, here);
    if (inside) return inside;
  }
  return undefined;
}

/**
 * `value` as it arrives on the other side of Convex's wire: a copy, refused with
 * Convex's own words when it is no Convex value (a Date, a function, an
 * `undefined` in an array, a field name that starts with `$`).
 */
export function send<T>(value: T, what: string): T {
  try {
    convexToJson(value as Value);
  } catch (error) {
    throw new Error(`fakeConvex: ${what}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return copy(value);
}

/** `value` as a side of a comparison. There `undefined` is a value of its own: it stands for a missing field. */
export const operand = (value: unknown, what: string): unknown => (value === undefined ? undefined : send(value, what));
