import { type Html, html } from './html.js';
import { type Inline, inlineText } from './inline.js';
import type { Colors } from './theme.js';
import { requireUrl } from './url.js';

/**
 * A block of an email, in both versions. A part of your own is such an object:
 * the type asks for its text, so the plain version cannot fall behind.
 */
export interface Part {
  readonly html: (colors: Colors) => Html;
  readonly text: string;
}

export function heading(content: Inline): Part {
  return {
    html: ({ heading: color }) => html`<h2 style="margin: 0 0 16px; font-size: 22px; font-weight: 700; color: ${color};">${content}</h2>`,
    text: inlineText(content),
  };
}

/** Over a section within the email. */
export function subheading(content: Inline): Part {
  return {
    html: ({ heading: color }) => html`<h3 style="margin: 24px 0 8px; font-size: 16px; font-weight: 700; color: ${color};">${content}</h3>`,
    text: inlineText(content),
  };
}

export function paragraph(content: Inline): Part {
  return {
    html: ({ text }) => html`<p style="margin: 0 0 16px; color: ${text}; line-height: 1.6;">${content}</p>`,
    text: inlineText(content),
  };
}

/** Small print: how long a code works, why the reader got this. Centred, it belongs to the button or the code beside it. */
export function note(content: Inline, { align }: { align?: 'center' } = {}): Part {
  return {
    html: ({ muted }) => html`<p class="ek-muted" style="margin: 0 0 16px; font-size: 13px; color: ${muted}; line-height: 1.6;${align && ' text-align: center;'}">${content}</p>`,
    text: inlineText(content),
  };
}

export function button(label: string, url: string): Part {
  requireUrl(url);
  return {
    // The outer table centres the button where a mail app ignores margins, and
    // the cell is its colour and ring where one ignores padding on a link.
    html: ({ button: color, buttonText, buttonRing }) => html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td class="ek-button" align="center" style="background-color: ${color}; border: 2px solid ${buttonRing}; border-radius: 8px;">
              <a href="${url}" target="_blank" style="display: inline-block; padding: 14px 36px; color: ${buttonText}; text-decoration: none; font-size: 15px; font-weight: 600;">${label}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>`,
    text: `${inlineText(label)}: ${url}`,
  };
}

/** A code to type or copy, in a box, under a label that says what it is. */
export function code(value: string, label?: string): Part {
  // A phone 320 px wide leaves the box 224 px. The code never wraps, or it
  // reads as several, so past 8 characters it is set smaller.
  const size = value.length > 8 ? 'font-size: 20px; letter-spacing: 0.02em;' : 'font-size: 28px; letter-spacing: 0.15em;';
  return {
    html: ({ box, boxLine, text, heading: color }) => html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 24px;">
    <tr>
      <td align="center">
        <div class="ek-box" style="display: inline-block; background-color: ${box}; border: 2px dashed ${boxLine}; border-radius: 10px; padding: 20px 16px; text-align: center;">${label && html`
          <p class="ek-muted" style="margin: 0 0 4px; font-size: 12px; font-weight: 600; color: ${text}; text-transform: uppercase; letter-spacing: 0.08em;">${label}</p>`}
          <p style="margin: 0; ${size} font-weight: 700; color: ${color}; font-family: monospace; white-space: nowrap; -webkit-user-select: all; user-select: all;">${value}</p>
        </div>
      </td>
    </tr>
  </table>`,
    text: label ? `${inlineText(label)}: ${value}` : value,
  };
}

export function list(items: readonly Inline[]): Part {
  return {
    html: ({ text }) => html`<ul style="margin: 0 0 16px; padding-left: 20px; color: ${text}; line-height: 1.8;">${items.map((item) => html`
    <li>${item}</li>`)}
  </ul>`,
    text: items.map((item) => `- ${inlineText(item)}`).join('\n'),
  };
}

/** What was ordered, from whom, for how much: a label and a value on each line. */
export function facts(rows: readonly (readonly [label: string, value: Inline])[]): Part {
  return {
    html: ({ text }) => html`${rows.map(([label, value], index) => html`${index > 0 && '\n  '}<p style="margin: 0 0 ${index < rows.length - 1 ? 8 : 16}px; color: ${text}; font-size: 14px; line-height: 1.6;"><strong>${label}:</strong> ${value}</p>`)}`,
    text: rows.map(([label, value]) => `${inlineText(label)}: ${inlineText(value)}`).join('\n'),
  };
}

/** Somebody else's words. `quote(lines(message))` keeps their line breaks. */
export function quote(content: Inline): Part {
  return {
    html: ({ box, boxLine, text }) => html`<blockquote class="ek-box" style="margin: 0 0 24px; padding: 12px 16px; border-left: 3px solid ${boxLine}; background-color: ${box}; color: ${text}; line-height: 1.6;">${content}</blockquote>`,
    text: inlineText(content).replace(/^/gm, '> '),
  };
}

export function divider(): Part {
  return {
    html: ({ line }) => html`<hr class="ek-line" style="margin: 24px 0; border: 0; border-top: 1px solid ${line};" />`,
    text: '---',
  };
}
