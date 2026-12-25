import type { ValidatorLike, ValidatorParts } from '../validator.js';
import { isBytes, isPlainObject, show, type Fields } from './values.js';

/**
 * Checks `value` against a Convex validator. Returns what is wrong, or null.
 * Object fields set to `undefined` count as absent, as they do in Convex.
 */
export function checkValue(validator: ValidatorLike, value: unknown, at: string, tableOf: (id: string) => string | undefined): string | null {
  const parts = validator as ValidatorParts;
  const typed = (ok: boolean, what: string) => (ok ? null : `${at} must be ${what}, got ${show(value)}`);
  switch (validator.kind) {
    case 'id': {
      const wanted = `an id of "${parts.tableName}"`;
      if (typeof value !== 'string') return typed(false, wanted);
      const table = tableOf(value);
      if (table === parts.tableName) return null;
      return `${at} must be ${wanted}, got ${table ? `an id of "${table}"` : `"${value}", which this backend never issued`}`;
    }
    case 'string':
      return typed(typeof value === 'string', 'a string');
    case 'float64':
      return typed(typeof value === 'number', 'a number');
    case 'int64':
      return typed(typeof value === 'bigint', 'a bigint');
    case 'boolean':
      return typed(typeof value === 'boolean', 'a boolean');
    case 'null':
      return typed(value === null, 'null');
    case 'bytes':
      return typed(isBytes(value), 'bytes');
    case 'any':
      return value === undefined ? `${at} is missing` : null;
    case 'literal':
      return typed(value === (parts.value as unknown), show(parts.value));
    case 'array': {
      if (!Array.isArray(value)) return typed(false, 'an array');
      return first(value, (item, i) => checkValue(parts.element, item, `${at}[${i}]`, tableOf));
    }
    case 'record': {
      if (!isPlainObject(value)) return typed(false, 'an object');
      return first(present(value), ([key, item]) =>
        checkValue(parts.key, key, `${at} key "${key}"`, tableOf) ?? checkValue(parts.value, item, `${at}.${key}`, tableOf),
      );
    }
    case 'object': {
      if (!isPlainObject(value)) return typed(false, 'an object');
      return (
        first(Object.entries(parts.fields), ([field, fieldValidator]) => {
          const item = Object.hasOwn(value, field) ? value[field] : undefined;
          if (item !== undefined) return checkValue(fieldValidator, item, `${at}.${field}`, tableOf);
          return fieldValidator.isOptional === 'optional' ? null : `${at}.${field} is required`;
        }) ?? first(present(value), ([field]) => (Object.hasOwn(parts.fields, field) ? null : `${at}.${field} is not in the validator`))
      );
    }
    case 'union': {
      const problems = parts.members.map((member) => checkValue(member, value, at, tableOf));
      if (problems.includes(null)) return null;
      return `${at} matches none of the union's members: ${problems.join('; ')}`;
    }
    default:
      // A check that answered "fine" here would pass whatever Convex refuses.
      throw new Error(`fakeConvex: v.${validator.kind}() at ${at} is not supported yet; add it to checkValue in convex-kit`);
  }
}

const present = (value: Fields) => Object.entries(value).filter(([, item]) => item !== undefined);

/** The first problem found in `items`, or null. */
function first<T>(items: readonly T[], check: (item: T, index: number) => string | null): string | null {
  for (const [index, item] of items.entries()) {
    const problem = check(item, index);
    if (problem !== null) return problem;
  }
  return null;
}
