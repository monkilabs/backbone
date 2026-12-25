/** The colours of an email in one scheme, each as `#rgb` or `#rrggbb`. */
export interface Colors {
  /** Behind the card. */
  page: string;
  card: string;
  heading: string;
  text: string;
  /** Notes, the footer and the label over a code. */
  muted: string;
  /** The rule over the footer, and `divider`. */
  line: string;
  /** The box round a code, and a quote. */
  box: string;
  boxLine: string;
  button: string;
  buttonText: string;
  /**
   * The ring round the button. Gmail and Outlook darken an email themselves:
   * the card goes near-black and a dark button stays, so without a ring its
   * edge is gone. They darken the ring too, a light or a dark grey the most.
   */
  buttonRing: string;
}

export interface Brand {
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
}

export const LIGHT: Readonly<Colors> = {
  page: '#f4f4f5',
  card: '#ffffff',
  heading: '#18181b',
  text: '#52525b',
  muted: '#71717a',
  line: '#e4e4e7',
  box: '#f4f4f5',
  boxLine: '#d4d4d8',
  button: '#18181b',
  buttonText: '#ffffff',
  // 3.4:1 on the card, and 4.5:1 on the card as Chromium's forced dark mode
  // draws the two. #a1a1aa falls to 2.4:1 there, and #71717a to 2.0:1.
  buttonRing: '#8a8a93',
};

export const DARK: Readonly<Colors> = {
  page: '#09090b',
  card: '#18181b',
  heading: '#fafafa',
  text: '#e4e4e7',
  muted: '#a1a1aa',
  line: '#3f3f46',
  box: '#09090b',
  boxLine: '#52525b',
  button: '#fafafa',
  buttonText: '#18181b',
  buttonRing: '#fafafa',
};

export const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

/** The brand's colours over the defaults. */
export function colorsOf(defaults: Readonly<Colors>, own: Partial<Colors> = {}): Colors {
  const colors = { ...defaults };
  for (const name of Object.keys(defaults) as (keyof Colors)[]) {
    const color = own[name] ?? defaults[name];
    // They go into a style sheet, where escaping HTML does not help. And some
    // mail apps drop a whole rule for a colour they cannot read, such as oklch().
    if (!/^#(?:[\da-f]{3}){1,2}$/i.test(color)) throw new TypeError(`${name}: ${JSON.stringify(color)} is not a colour like #18181b`);
    colors[name] = color;
  }
  return colors;
}

/** Around the dark rules. The preview page replaces it to show either scheme. */
export const DARK_QUERY = '@media (prefers-color-scheme: dark)';

/**
 * The style sheet of the dark scheme. The light one is inline, for the mail
 * apps that drop style sheets, so each rule needs `!important` to win over it.
 */
export function darkRules(dark: Colors): string {
  return `<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  ${DARK_QUERY} {
    .ek-page { background-color: ${dark.page} !important; }
    .ek-card { background-color: ${dark.card} !important; color: ${dark.text} !important; }
    .ek-card * { color: ${dark.text} !important; }
    .ek-card h2, .ek-card h2 *, .ek-card h3, .ek-card h3 * { color: ${dark.heading} !important; }
    .ek-card .ek-muted, .ek-card .ek-muted * { color: ${dark.muted} !important; }
    .ek-card .ek-line { border-color: ${dark.line} !important; }
    .ek-card .ek-box { background-color: ${dark.box} !important; border-color: ${dark.boxLine} !important; }
    .ek-card .ek-button { background-color: ${dark.button} !important; border-color: ${dark.buttonRing} !important; }
    .ek-card .ek-button * { color: ${dark.buttonText} !important; }
  }
</style>`;
}
