import { type Inline, inlineText } from './inline.js';
import { type Colors, colorsOf, DARK, darkRules, LIGHT } from './theme.js';
import { address, start } from './url.js';

export interface BrandOptions {
  /** The name in the header. With a logo, its `alt`. */
  name: string;
  /** Shown on the light and on the dark card, so it has to be readable on both. */
  logo?: { src: string; width: number };
  colors?: Partial<Colors>;
  /** For the mail apps that honour `prefers-color-scheme`. */
  darkColors?: Partial<Colors>;
  /** A CSS `font-family`. A web font would not load in most mail apps. */
  font?: string;
  /** Of the card, in pixels, 480 by default. A narrower screen gets a narrower card. */
  width?: number;
  footer?: {
    links?: readonly { label: string; url: string }[];
    /** Who sends this, one line each: the company, its address, its registration. */
    lines?: readonly Inline[];
  };
}

const LOOK = Symbol.for('@monkilabs/email-kit/brand');

interface Look {
  name: string;
  logo: { src: string; width: number } | undefined;
  colors: Colors;
  /** The style sheet of the dark scheme. */
  dark: string;
  font: string;
  width: number;
  links: readonly { label: string; url: string }[];
  lines: readonly Inline[];
}

/** What is round every email, checked. Only `defineBrand` makes it. */
export interface Brand {
  readonly [LOOK]: Look;
}

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
// It goes into a style, where escaping HTML does not help.
const FAMILY = /^(?:[\w -]+|'[\w -]+'|"[\w -]+")(?:,\s*(?:[\w -]+|'[\w -]+'|"[\w -]+"))*$/;

function pixels(value: number, what: string): number {
  if (!Number.isInteger(value) || value < 1) throw new TypeError(`${what} is ${start(String(value))}, and has to be a whole number of pixels`);
  return value;
}

/**
 * Checks everything round an email: the logo, the colours, the font and the
 * footer. Call it where a module is loaded, not where an email is made. A
 * mistake then stops the first test and the start of the app, and no email is
 * lost later over a link in its footer.
 */
export function defineBrand({ name, logo, colors, darkColors, font = FONT, width = 480, footer = {} }: BrandOptions): Brand {
  if (!inlineText(name).trim()) throw new TypeError('A brand needs a name');
  if (!FAMILY.test(font)) throw new TypeError(`font: ${start(font)} is not a list of font names such as Georgia, serif`);
  const { links = [], lines = [] } = footer;
  // A line that is no text would throw in each email.
  lines.forEach(inlineText);
  return {
    [LOOK]: {
      name,
      logo: logo && { src: address(logo.src, 'The logo', 'image'), width: pixels(logo.width, 'The width of the logo') },
      colors: colorsOf(LIGHT, colors),
      dark: darkRules(colorsOf(DARK, darkColors)),
      font,
      width: pixels(width, 'The width of the card'),
      links: links.map(({ label, url }) => ({ label: inlineText(label), url: address(url, `The footer link ${start(inlineText(label))}`) })),
      lines: [...lines],
    },
  };
}

export function lookOf(brand: Brand): Look {
  // The types say so too, but not to a caller in JavaScript.
  if (!brand?.[LOOK]) throw new TypeError('The brand of an email comes from defineBrand');
  return brand[LOOK];
}
