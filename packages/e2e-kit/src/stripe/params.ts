import { Refusal } from '../server.js';

// Stripe refuses a parameter it does not know, one that is missing, and one of
// the wrong kind. A stand-in that lets them pass hides the mistake until a
// customer meets it, so each call here lists what it takes.

/** Stripe's form encoding, `a[b][0][c]=…`, taken apart. */
export type Wire = string | { [key: string]: Wire };

export interface StripeErrorBody {
  type: string;
  code?: string;
  param?: string;
  message: string;
}

/** An error the way Stripe answers it. */
export function stripeError(status: number, error: Omit<StripeErrorBody, 'type'> & { type?: string }): Refusal {
  const body: StripeErrorBody = { type: 'invalid_request_error', ...error };
  return new Refusal({ status, json: { error: body } }, error.param ? `${error.param}: ${error.message}` : error.message);
}

/**
 * What Stripe can do and this stand-in cannot. A 400, because the SDK sends a
 * request again after a 5xx, and never `resource_missing`, which an app may
 * read as "it is gone, so all is well".
 */
export function unsupported(what: string, param?: string): Refusal {
  return stripeError(400, {
    code: 'e2e_kit_unsupported',
    message: `The stand-in for Stripe does not support ${what}`,
    ...(param ? { param } : {}),
  });
}

export function noSuch(what: string, id: string, param?: string): Refusal {
  // 404 for an id in the address, 400 for one in a parameter.
  return stripeError(param ? 400 : 404, { code: 'resource_missing', message: `No such ${what}: '${id}'`, param: param ?? 'id' });
}

export function parseForm(text: string): { [key: string]: Wire } {
  const root: { [key: string]: Wire } = Object.create(null) as { [key: string]: Wire };
  for (const [key, value] of new URLSearchParams(text)) {
    const [, head, rest] = /^([^[\]]+)((?:\[[^[\]]*\])*)$/.exec(key) ?? [];
    if (!head) throw stripeError(400, { message: `Invalid parameter name: ${key}` });
    const steps = [head, ...[...rest!.matchAll(/\[([^\]]*)\]/g)].map((step) => step[1]!)];
    let node = root;
    steps.forEach((step, i) => {
      // `expand[]=a&expand[]=b`
      const name = step === '' ? String(Object.keys(node).length) : step;
      if (i === steps.length - 1) {
        node[name] = value;
        return;
      }
      const next = node[name];
      if (typeof next === 'object') node = next;
      else node = node[name] = Object.create(null) as { [key: string]: Wire };
    });
  }
  return root;
}

export type Param<T> = (value: Wire, name: string) => T;
export type Params = Record<string, Param<unknown>>;
type Read<P extends Params> = { [K in keyof P]: ReturnType<P[K]> };

function scalar(value: Wire, name: string, kind: string): string {
  if (typeof value !== 'string') throw stripeError(400, { param: name, message: `Invalid ${kind}` });
  if (value === '') {
    throw stripeError(400, {
      code: 'parameter_invalid_empty',
      param: name,
      message: `You passed an empty string for '${name}'. Remove it from the request or give it a value.`,
    });
  }
  return value;
}

export const text =
  (max = 5000): Param<string> =>
  (value, name) => {
    const string = scalar(value, name, 'string');
    if (string.length > max) throw stripeError(400, { param: name, message: `Invalid string: must be at most ${max} characters` });
    return string;
  };

export const integer =
  (min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): Param<number> =>
  (value, name) => {
    const string = scalar(value, name, 'integer');
    if (!/^-?\d+$/.test(string)) throw stripeError(400, { code: 'parameter_invalid_integer', param: name, message: `Invalid integer: ${string}` });
    const number = Number(string);
    if (number < min || number > max) {
      throw stripeError(400, { code: 'parameter_invalid_integer', param: name, message: `This value must be from ${min} to ${max}, not ${number}` });
    }
    return number;
  };

export const flag: Param<boolean> = (value, name) => {
  const string = scalar(value, name, 'boolean');
  if (string !== 'true' && string !== 'false') throw stripeError(400, { param: name, message: `Invalid boolean: ${string}` });
  return string === 'true';
};

export const oneOf =
  <const T extends string>(...allowed: T[]): Param<T> =>
  (value, name) => {
    const string = scalar(value, name, 'string');
    if (!(allowed as string[]).includes(string)) {
      throw stripeError(400, { param: name, message: `Invalid ${name}: must be one of ${allowed.join(', ')}. You gave ${JSON.stringify(string)}` });
    }
    return string as T;
  };

/** A full address. Stripe fills `{CHECKOUT_SESSION_ID}` in later. */
export const address: Param<string> = (value, name) => {
  const string = scalar(value, name, 'URL');
  if (!/^https?:$/.test(URL.canParse(string) ? new URL(string).protocol : '')) {
    throw stripeError(400, { code: 'url_invalid', param: name, message: `Not a valid URL: ${string}` });
  }
  return string;
};

export const email: Param<string> = (value, name) => {
  const string = scalar(value, name, 'string');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(string)) {
    throw stripeError(400, { code: 'email_invalid', param: name, message: `Invalid email address: ${string}` });
  }
  return string;
};

export const list =
  <T>(entry: Param<T>, max = 100): Param<T[]> =>
  (value, name) => {
    if (typeof value === 'string') throw stripeError(400, { param: name, message: 'Invalid array' });
    const keys = Object.keys(value);
    if (keys.some((key) => !/^\d+$/.test(key))) throw stripeError(400, { param: name, message: 'Invalid array' });
    if (keys.length > max) throw stripeError(400, { param: name, message: `Array too long: at most ${max}` });
    return keys.sort((a, b) => Number(a) - Number(b)).map((key) => entry(value[key]!, `${name}[${key}]`));
  };

/** Up to 50 values of 500 characters, under names of 40. */
export const metadata: Param<Record<string, string>> = (value, name) => {
  if (typeof value === 'string') throw stripeError(400, { param: name, message: 'Invalid object' });
  const entries = Object.entries(value);
  if (entries.length > 50) throw stripeError(400, { param: name, message: 'Metadata can have up to 50 keys' });
  for (const [key, entry] of entries) {
    const at = `${name}[${key}]`;
    if (typeof entry !== 'string') throw stripeError(400, { param: at, message: 'Metadata values must be strings' });
    if (key.length > 40) throw stripeError(400, { param: at, message: 'Metadata keys can have up to 40 characters' });
    if (entry.length > 500) throw stripeError(400, { param: at, message: `Metadata values can have up to 500 characters, and this has ${entry.length}` });
  }
  return Object.fromEntries(entries) as Record<string, string>;
};

export const object =
  <R extends Params, O extends Params>(required: R, optional: O): Param<Read<R> & Partial<Read<O>>> =>
  (value, name) => {
    const at = (key: string) => (name ? `${name}[${key}]` : key);
    if (typeof value === 'string') throw stripeError(400, { param: name, message: 'Invalid object' });
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(required, key) || Object.hasOwn(optional, key)) continue;
      throw stripeError(400, {
        code: 'parameter_unknown',
        param: at(key),
        message: `Received unknown parameter: ${at(key)}. Either Stripe has no such parameter, or this stand-in does not support it`,
      });
    }
    for (const key of Object.keys(required)) {
      if (value[key] === undefined) {
        throw stripeError(400, { code: 'parameter_missing', param: at(key), message: `Missing required param: ${at(key)}.` });
      }
    }
    const params: Params = { ...required, ...optional };
    const read = Object.entries(value).map(([key, entry]) => [key, params[key]!(entry, at(key))]);
    return Object.fromEntries(read) as Read<R> & Partial<Read<O>>;
  };
