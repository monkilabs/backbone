import type { Email } from './email.js';
import { page } from './html.js';
import { DARK_QUERY } from './theme.js';

const WIDTHS = [390, 700];
const SCHEMES = ['light', 'dark'] as const;

/** The email as a reader sees it whose phone or computer is set to `scheme`. */
function inScheme(markup: string, scheme: (typeof SCHEMES)[number]): string {
  return markup
    .replace(DARK_QUERY, scheme === 'dark' ? '@media all' : '@media not all')
    .replaceAll('content="light dark"', `content="${scheme}"`)
    .replace('color-scheme: light dark; supported-color-schemes: light dark;', `color-scheme: ${scheme};`);
}

/**
 * One page with every email you pass: on a phone and a computer, in light and
 * dark, with its subject, headers and plain text. It has no script and loads
 * nothing but the emails' own images. Serve it from a development-only route,
 * or write it to a file and open that.
 */
export function previewPage(emails: Readonly<Record<string, Email>>): string {
  const all = Object.entries(emails);
  return String(page`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex" />
  <title>Emails (${all.length})</title>
  <style>
    body { margin: 0; padding: 24px; font: 15px/1.5 system-ui, sans-serif; color: #18181b; background: #fff; }
    section { margin-top: 48px; border-top: 1px solid #71717a; }
    .frames { display: flex; gap: 16px; overflow-x: auto; }
    figure { margin: 0; }
    iframe { height: 720px; border: 1px solid #71717a; }
    pre { white-space: pre-wrap; max-width: 80ch; }
  </style>
</head>
<body>
  <h1>Emails</h1>
  <nav><ul>${all.map(([name], index) => page`
    <li><a href="#email-${index}">${name}</a></li>`)}
  </ul></nav>${all.map(([name, { subject, html: markup, text, headers }], index) => page`
  <section id="email-${index}">
    <h2>${name}</h2>
    <p><strong>Subject:</strong> ${subject}${Object.entries(headers).map(([header, value]) => page`<br /><strong>${header}:</strong> ${value}`)}</p>
    <div class="frames">${WIDTHS.flatMap((width) => SCHEMES.map((scheme) => page`
      <figure>
        <figcaption>${width} px, ${scheme}</figcaption>
        <iframe title="${name}, ${width} px, ${scheme}" width="${width}" loading="lazy" sandbox="allow-popups allow-popups-to-escape-sandbox" srcdoc="${inScheme(markup, scheme)}"></iframe>
      </figure>`))}
    </div>
    <details><summary>Plain text</summary><pre>${text}</pre></details>
  </section>`)}
</body>
</html>`);
}
