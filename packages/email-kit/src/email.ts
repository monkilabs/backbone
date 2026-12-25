import { type Html, html, unescaped } from './html.js';
import { type Inline, inlineText } from './inline.js';
import type { Part } from './parts.js';
import { type Brand, colorsOf, DARK, darkRules, FONT, LIGHT } from './theme.js';
import { requireUrl } from './url.js';

export interface Unsubscribe {
  label: string;
  url: string;
  /**
   * Whether a POST to `url` unsubscribes at once, with no sign-in and no
   * question. Only then may the email say so in its headers.
   */
  oneClick: boolean;
}

export interface EmailOptions {
  brand: Brand;
  /** The language of the words, as a BCP 47 tag such as `cs`: a screen reader picks its voice by it. */
  lang: string;
  subject: string;
  /**
   * Opens both versions, hidden in the HTML: an inbox and a phone's
   * notification show it after the subject. The place for a code.
   */
  preheader?: string;
  /** The email, top to bottom. An empty one is left out, so `code && button(…)` works. */
  parts: readonly (Part | null | undefined | false | '')[];
  footer?: {
    links?: readonly { label: string; url: string }[];
    /** Who sends this, one line each: the company, its address, its registration. */
    lines?: readonly Inline[];
  };
  unsubscribe?: Unsubscribe;
}

/** An email for your sender. */
export interface Email {
  subject: string;
  html: string;
  text: string;
  /** Empty without `unsubscribe`. Send them with the email. */
  headers: Record<string, string>;
}

/**
 * The headers behind the "Unsubscribe" button a mail app shows by the sender:
 * RFC 2369's address, and RFC 8058's promise that a POST to it is enough. The
 * promise is made only for an https address, as the RFC demands, so an email
 * from a local http server goes out without it.
 */
export function unsubscribeHeaders({ url, oneClick }: Pick<Unsubscribe, 'url' | 'oneClick'>): Record<string, string> {
  requireUrl(url);
  // Printable ASCII without < and >, which end the address in the header.
  if (!/^[!-;=?-~]+$/.test(url)) throw new TypeError('An unsubscribe address has to be URL-encoded');
  return {
    'List-Unsubscribe': `<${url}>`,
    ...(oneClick && /^https:/i.test(url) && { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }),
  };
}

function header({ name, logo }: Brand, color: string): Html {
  return logo
    ? html`<img src="${logo.src}" alt="${name}" width="${logo.width}" style="display: block; width: 100%; max-width: ${logo.width}px; height: auto; margin: 0 auto;" />`
    : html`<p style="margin: 0; font-size: 18px; font-weight: 700; color: ${color};">${name}</p>`;
}

/** An email from its parts: the HTML and the plain text, which therefore say the same. */
export function email({ brand, lang, subject, preheader, parts, footer = {}, unsubscribe }: EmailOptions): Email {
  const colors = colorsOf(LIGHT, brand.colors);
  const content = parts.filter((part) => !!part);
  const links = [...(footer.links ?? []), ...(unsubscribe ? [unsubscribe] : [])];
  const lines = footer.lines ?? [];
  const small = `margin: 0 0 4px; font-size: 12px; color: ${colors.muted};`;

  // Every table lays the email out, and `role="presentation"` keeps a screen
  // reader from announcing each as a table.
  const document = html`<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${headerText(subject)}</title>
  ${unescaped(darkRules(colorsOf(DARK, brand.darkColors)))}
</head>
<body class="ek-page" style="margin: 0; padding: 0; background-color: ${colors.page}; font-family: ${brand.font ?? FONT};">
  ${preheader && html`<div style="display: none; max-height: 0; overflow: hidden; mso-hide: all;">${preheader}</div>
  `}<table class="ek-page" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${colors.page}; padding: 32px 16px;">
    <tr>
      <td align="center">
        <table class="ek-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: ${brand.width ?? 480}px; background-color: ${colors.card}; color: ${colors.heading}; border-radius: 8px; overflow: hidden;">
          <tr>
            <td align="center" style="padding: 32px 32px 16px;">
              ${header(brand, colors.heading)}
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 32px;">
              ${content.map((part, index) => html`${index > 0 && '\n  '}${part.html(colors)}`)}
            </td>
          </tr>${(links.length > 0 || lines.length > 0) && html`
          <tr>
            <td class="ek-line ek-muted" align="center" style="padding: 16px 32px; border-top: 1px solid ${colors.line};">${links.length > 0 && html`
              <p style="${small}">${links.map(({ label, url }, index) => html`${index > 0 && '\u00a0· '}<a href="${url}" target="_blank" style="color: ${colors.muted}; text-decoration: underline;">${label}</a>`)}</p>`}${lines.map((line) => html`
              <p style="${small}">${line}</p>`)}
            </td>
          </tr>`}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    preheader && inlineText(preheader),
    ...content.map((part) => part.text),
    [...links.map(({ label, url }) => `${inlineText(label)}: ${url}`), ...lines.map(inlineText)].join('\n'),
  ];

  return {
    subject: headerText(subject),
    html: String(document),
    text: `${text.filter(Boolean).join('\n\n')}\n`,
    headers: unsubscribe ? unsubscribeHeaders(unsubscribe) : {},
  };
}

/** A subject is a header, where a line break in a name would start another header. */
function headerText(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
}
