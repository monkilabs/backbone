import { type Html, html } from './html.js';

/** A piece of a line, in both versions of the email. */
export interface InlinePart {
  readonly html: Html;
  readonly text: string;
}

/** What a line of text is made of. Null, undefined and false leave nothing, so `isGift && ' …'` works. */
export type Inline = string | number | InlinePart | null | undefined | false | readonly Inline[];

/** The plain-text version of a line. */
export function inlineText(content: Inline): string {
  if (content === null || content === undefined || content === false) return '';
  // As HTML shows it: a line break in a name does not start a line of its own.
  if (typeof content === 'string') return content.replace(/[ \t\r\n\f]+/g, ' ');
  if (typeof content === 'number') return String(content);
  if ('text' in content) return content.text;
  return content.map(inlineText).join('');
}

export function strong(content: Inline): InlinePart {
  return { html: html`<strong>${content}</strong>`, text: inlineText(content) };
}

/** A link in a line. Its colour is the line's. */
export function link(label: string, url: string): InlinePart {
  return {
    html: html`<a href="${url}" target="_blank" style="color: inherit; text-decoration: underline;">${label}</a>`,
    text: url === label || url === `mailto:${label}` ? label : `${inlineText(label)} (${url.replace(/^(?:mailto|tel):/i, '')})`,
  };
}

/** An image in a line. `alt` is what a reader without images gets, empty for an ornament. */
export function image(src: string, { alt, width, height }: { alt: string; width: number; height: number }): InlinePart {
  return {
    html: html`<img src="${src}" alt="${alt}" width="${width}" height="${height}" style="display: inline-block; vertical-align: middle;" />`,
    text: alt,
  };
}

/** Text somebody typed, with its line breaks. */
export function lines(text: string): Inline {
  return text.split(/\r\n?|\n/).map((line, index) => [index > 0 && { html: html`<br />`, text: '\n' }, line]);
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
