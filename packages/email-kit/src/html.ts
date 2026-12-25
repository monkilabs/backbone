import { address } from './url.js';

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

export function isHtml(value: unknown): value is Html {
  return typeof value === 'object' && value !== null && MARKUP in value;
}

/** Names the kind of a value, never the value: that may be a name or a token, and errors end up in logs. */
export function notText(value: unknown): TypeError {
  const kind = Object.prototype.toString.call(value).slice(8, -1);
  return new TypeError(`An email takes text, numbers, parts of a line and what html returned, not a value of the type ${kind}. Write it as text first`);
}

function markup(value: Fill): string {
  if (value === null || value === undefined || value === false) return '';
  if (typeof value === 'string' || typeof value === 'number') return escape(String(value));
  if (Array.isArray(value)) return value.map(markup).join('');
  if (isHtml(value)) return value[MARKUP];
  if (typeof value === 'object' && 'html' in value && isHtml(value.html)) return value.html[MARKUP];
  throw notText(value);
}

// What an app's template may hold. A list of what is allowed: what is missing
// here is refused, and can be added without breaking an email. The elements a
// browser reads by rules of their own (style, script, title, textarea, svg) and
// those that change the whole document (base, meta, link) stay out.
const ELEMENTS = new Set(
  `a abbr address article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del dfn div dl dt em
  figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main mark nav ol p pre q rp rt ruby s samp section
  small span strike strong sub sup table tbody td tfoot th thead time tr u ul var wbr`.split(/\s+/),
);
const ADDRESSES: ReadonlyMap<string, 'link' | 'image'> = new Map([['href', 'link'], ['src', 'image'], ['background', 'image'], ['cite', 'image']]);
/** The attributes that show or measure what they are given, so that escaping is enough. */
const TEXTS = new Set(
  `abbr align alt bgcolor border cellpadding cellspacing class color colspan datetime dir face headers height id lang role rowspan
  scope size span start summary title type valign value width`.split(/\s+/),
);
const STYLE_VALUE = /^[\w#%., -]*$/;

/** Stands in the template for a value while the template is read. HTML forbids the character. */
const HOLE = '\0';

const TEXT = /[^<]+/y;
const COMMENT = /<!--(?:-?>|[^]*?--!?>)/y;
const DOCTYPE = /<!doctype html>/iy;
// HTML's own five spaces, not \s: a browser reads a no-break space as part of a
// name, and would then find other attributes in the tag than were checked here.
const CLOSING = /<\/[a-z][a-z\d]*[ \t\n\f\r]*>/iy;
const OPENING = /<([a-z][^ \t\n\f\r/>\0]*)/iy;
// A name alone is an attribute too, but not when a = follows without quotes.
const ATTRIBUTE = /([ \t\n\f\r]+([^ \t\n\f\r"'<>/=\0]+))(?:([ \t\n\f\r]*=[ \t\n\f\r]*(["']))([^]*?)\4|(?![^ \t\n\f\r/>\0]|[ \t\n\f\r]*=))/y;
const ENDING = /[ \t\n\f\r]*\/?>/y;

/**
 * Reads the template before it takes a value, so what a value holds can never
 * change where it lands, and a mistake in a template throws whatever the
 * values are: the first test that renders it finds it.
 */
function build(source: TemplateStringsArray, values: readonly Fill[], ofAnApp: boolean): Html {
  // Called as a function, `html(name)` would take the name as the markup.
  if (!Array.isArray(source) || !Array.isArray(source.raw)) throw new TypeError('html is a template tag: html`<p>${text}</p>`');
  if (source.some((chunk) => typeof chunk !== 'string' || chunk.includes(HOLE))) throw new TypeError('html: a broken \\ escape, or a NUL character');
  const template = source.join(HOLE);
  let at = 0;
  let used = 0;
  let result = '';

  const fail = (why: string, from: number): never => {
    throw new TypeError(`html: ${why}: ${template.slice(from, at + 20).replaceAll(HOLE, '${…}')}`);
  };
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const found = pattern.exec(template);
    if (found) at += found[0].length;
    return found;
  };
  const text = (): string => {
    const value = values[used++];
    if (value === null || value === undefined || value === false) return '';
    if (typeof value !== 'string' && typeof value !== 'number') throw new TypeError(`html: an attribute takes text, not markup. ${notText(value).message}`);
    return String(value);
  };
  const attribute = (name: string, content: string, from: number): string => {
    if (!ofAnApp) return content.replaceAll(HOLE, () => escape(text()));
    if (/^on/.test(name)) fail('an email runs no script', from);
    const kind = ADDRESSES.get(name);
    if (kind) {
      if (/&(?!amp;)(?:#|\w+;)/.test(content)) fail('in an address & is &amp;, and every other character stands for itself', from);
      // The whole of it is checked, and what was checked is what is written.
      const whole = content.replaceAll('&amp;', '&').replaceAll(HOLE, text);
      return escape(address(whole, `html: ${name}`, kind));
    }
    return content.replaceAll(HOLE, () => {
      if (name !== 'style' && !TEXTS.has(name) && !/^(?:aria|data)-/.test(name)) fail(`${name} takes no value`, from);
      const value = text();
      if (name === 'style' && !STYLE_VALUE.test(value)) fail('a value in a style has letters, digits, spaces and # % . , - _ only', from);
      return escape(value);
    });
  };

  while (at < template.length) {
    const from = at;
    const between = take(TEXT);
    if (between) {
      result += between[0].replaceAll(HOLE, () => markup(values[used++]));
      continue;
    }
    const whole = take(COMMENT) ?? take(CLOSING) ?? (ofAnApp ? null : take(DOCTYPE));
    if (whole) {
      if (whole[0].includes(HOLE)) fail('a comment takes no value', from);
      result += whole[0];
      continue;
    }
    const opening = take(OPENING) ?? fail('a < has to start a tag, with its name in the template. For the character write &lt;', from);
    if (ofAnApp && !ELEMENTS.has(opening[1]!.toLowerCase())) fail(`a part of an email has no <${opening[1]}>`, from);
    result += opening[0];
    for (let found = take(ATTRIBUTE); found; found = take(ATTRIBUTE)) {
      const [, start, name, equals = '', quote = '', content = ''] = found;
      result += start + equals + attribute(name!.toLowerCase(), content, from) + quote;
    }
    const ending = take(ENDING) ?? fail('a tag ends in the template it starts in, each attribute has a space before it and quotes around its text, and a value stands in such quotes', from);
    result += ending[0];
  }
  return unescaped(result);
}

/**
 * Markup as a tagged template. What stands between `${` and `}` is escaped, so
 * a name with `<` in it stays a name. What `html` returned goes in as it is.
 *
 * It throws where escaping would not be enough. The README lists what a
 * template may hold.
 */
export function html(source: TemplateStringsArray, ...values: readonly Fill[]): Html {
  return build(source, values, true);
}

/**
 * `html` for the whole documents of this package, which need elements and
 * styles that an app's template may not have. It escapes, and checks nothing
 * else, so `index.ts` does not export it.
 */
export function page(source: TemplateStringsArray, ...values: readonly Fill[]): Html {
  return build(source, values, false);
}
