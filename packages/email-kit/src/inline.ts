import { type Html, html, isHtml, notText } from './html.js';
import { address, start } from './url.js';

/** A piece of a line, in both versions of the email. In one of your own, `text` is taken as it is, line breaks too. */
export interface InlinePart {
  readonly html: Html;
  readonly text: string;
}

/** What a line of text is made of. Null, undefined and false leave nothing, so `isGift && ' …'` works. */
export type Inline = string | number | InlinePart | null | undefined | false | readonly Inline[];

const isInlinePart = (value: unknown): value is InlinePart =>
  typeof value === 'object' && value !== null && 'text' in value && typeof value.text === 'string' && 'html' in value && isHtml(value.html);

/** The plain-text version of a line. */
export function inlineText(content: Inline): string {
  if (content === null || content === undefined || content === false) return '';
  // As HTML shows it: a line break in a name does not start a line of its own.
  if (typeof content === 'string') return content.replace(/[ \t\r\n\f\v\u0085\u2028\u2029]+/g, ' ');
  if (typeof content === 'number') return String(content);
  if (Array.isArray(content)) return content.map(inlineText).join('');
  if (isInlinePart(content)) return content.text;
  throw notText(content);
}

export function strong(content: Inline): InlinePart {
  return { html: html`<strong>${content}</strong>`, text: inlineText(content) };
}

/** A link in a line. Its colour is the line's. */
export function link(label: string, url: string): InlinePart {
  const words = inlineText(label);
  const to = address(url, `The link ${start(words)}`);
  return {
    html: html`<a href="${to}" target="_blank" style="color: inherit; text-decoration: underline;">${label}</a>`,
    text: to === words || to === `mailto:${words}` ? words : `${words} (${to.replace(/^(?:mailto|tel):/i, '')})`,
  };
}

/**
 * An image in a line, drawn smaller where the screen is narrower than it.
 * `alt` is what a reader without images gets, empty for an ornament.
 */
export function image(src: string, { alt, width, height }: { alt: string; width: number; height: number }): InlinePart {
  const words = inlineText(alt);
  return {
    html: html`<img src="${address(src, `The image ${start(words)}`, 'image')}" alt="${words}" width="${width}" height="${height}" style="display: inline-block; max-width: 100%; height: auto; vertical-align: middle;" />`,
    text: words,
  };
}

const BREAK: InlinePart = { html: html`<br />`, text: '\n' };

/** Text somebody typed, with its line breaks. Or a list, each item on a line of its own. */
export function lines(content: string | readonly Inline[]): Inline {
  const rows: readonly Inline[] = typeof content === 'string' ? content.split(/\r\n?|\n/) : content;
  return rows.map((row, index) => [index > 0 && BREAK, row]);
}

/**
 * A translated message: `<strong>` in it is bold, and `{name}` takes a part
 * from `values`, for a link in the middle of a sentence. All else is text, so
 * a value the translator filled in can at worst be bold.
 */
export function rich(message: string, values: Readonly<Record<string, Inline>> = {}): Inline {
  return message.split(/(<strong>.*?<\/strong>|\{\w+\})/s).map((piece) => {
    const bold = /^<strong>(.*)<\/strong>$/s.exec(piece)?.[1];
    if (bold !== undefined) return strong(rich(bold, values));
    const name = /^\{(\w+)\}$/.exec(piece)?.[1];
    return name !== undefined && Object.hasOwn(values, name) ? values[name] : piece;
  });
}
