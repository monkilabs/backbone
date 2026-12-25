import { requireUrl } from './url.js';

// From the global registry, so markup made by a second copy of this package
// still counts. JSON cannot hold a symbol, so no request body passes for markup.
const MARKUP = Symbol.for('@monkilabs/email-kit/markup');

/** Markup in which every value is escaped. Only the `html` tag makes it. */
export interface Html {
  readonly [MARKUP]: string;
  toString(): string;
}

/** What `html` takes between `${` and `}`. Null, undefined and false leave nothing. */
export type Fill = string | number | Html | { readonly html: Html } | null | undefined | false | readonly Fill[];

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };

const escape = (text: string): string => text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);

/** A string taken as markup, unescaped. For this package's own text alone, so `index.ts` does not export it. */
export function unescaped(markup: string): Html {
  return { [MARKUP]: markup, toString: () => markup };
}

function isHtml(value: unknown): value is Html {
  return typeof value === 'object' && value !== null && MARKUP in value;
}

function markup(value: Fill): string {
  if (value === null || value === undefined || value === false) return '';
  if (typeof value === 'string' || typeof value === 'number') return escape(String(value));
  if (Array.isArray(value)) return value.map(markup).join('');
  if (isHtml(value)) return value[MARKUP];
  if ('html' in value && isHtml(value.html)) return value.html[MARKUP];
  throw new TypeError('html takes text, numbers, parts of a line and what html returned');
}

/** Where in the document a value lands: between tags, inside a tag, or inside the quotes of an attribute. */
interface Place {
  quote: string;
  /** The tag as written so far, or null between tags. */
  tag: string | null;
}

function advance(place: Place, source: string): Place {
  let { quote, tag } = place;
  for (const character of source) {
    if (tag === null) {
      if (character === '<') tag = '';
      continue;
    }
    tag += character;
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '>') {
      tag = null;
    }
  }
  return { quote, tag };
}

function attributeValue(value: Fill, { quote, tag }: Place): string {
  if (!quote) throw new TypeError(`html: put the value in quotes: <${tag}"\${…}"`);
  if (Array.isArray(value) || (typeof value === 'object' && value !== null)) {
    throw new TypeError(`html: an attribute takes text, not markup: <${tag}…`);
  }
  if (/\s(?:href|src)\s*=\s*["']$/i.test(tag!)) requireUrl(value);
  return markup(value);
}

/**
 * Markup as a tagged template. What stands between `${` and `}` is escaped, so
 * a name with `<` in it stays a name. What `html` returned goes in as it is.
 *
 * It throws where escaping would not be enough: for a value in an attribute
 * without quotes, and for an `href` or `src` that is not a full address.
 */
export function html(source: TemplateStringsArray, ...values: readonly Fill[]): Html {
  // Called as a function, `html(name)` would take the name as the markup.
  if (!Array.isArray(source) || !Array.isArray(source.raw)) throw new TypeError('html is a template tag: html`<p>${text}</p>`');
  let place: Place = { quote: '', tag: null };
  let result = '';
  source.forEach((chunk, index) => {
    result += chunk;
    place = advance(place, chunk);
    if (index >= values.length) return;
    const value = place.tag === null ? markup(values[index]) : attributeValue(values[index], place);
    result += value;
    // Keeps `href="${a}${b}"` from being read as an address that starts at `b`.
    if (place.tag !== null) place.tag += value;
  });
  return unescaped(result);
}
