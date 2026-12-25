import type { SentEmail } from './fake.js';
import { control, standInUrl, until } from '../local.js';

export interface WaitOptions {
  /** The whole subject, or a pattern in it. */
  subject?: string | RegExp;
  /** Only an email that came after this one: the next code, not the last one. */
  after?: SentEmail | undefined;
  /** In ms, 20 seconds by default. */
  timeout?: number;
}

export interface EmailSink {
  /** What went to this address, `cc` and `bcc` too, oldest first. */
  to(address: string): Promise<SentEmail[]>;
  /** The newest email to this address, if there is one. */
  last(address: string): Promise<SentEmail | undefined>;
  /** Waits for an email to this address. The newest one, when several fit. */
  waitFor(address: string, options?: WaitOptions): Promise<SentEmail>;
}

/** Reads the emails of a stand-in started with `startEmailSink` or `e2e-kit email`. */
export function emailSink(url: string | undefined): EmailSink {
  const base = standInUrl('The email sink', url);
  const to = (address: string) => control<SentEmail[]>('The email sink', base, 'GET', `emails?to=${encodeURIComponent(address)}`);
  return {
    to,
    last: async (address) => (await to(address)).at(-1),
    async waitFor(address, { subject, after, timeout = 20_000 } = {}) {
      let all: SentEmail[] = [];
      return until(
        async () => {
          all = await to(address);
          const from = after ? all.findIndex((email) => email.id === after.id) + 1 : 0;
          return all
            .slice(from)
            .filter((email) => subject === undefined || (typeof subject === 'string' ? email.subject === subject : email.subject.search(subject) >= 0))
            .at(-1);
        },
        timeout,
        () => {
          const which = `${after ? ' after the one given' : ''}${subject === undefined ? '' : ` with the subject ${subject}`}`;
          const got = all.length === 0 ? 'none' : all.map((email) => JSON.stringify(email.subject)).join(', ');
          return `No email to ${address}${which} within ${timeout} ms. It got: ${got}`;
        },
      );
    },
  };
}

/** An address of its own for a test, so that no run or retry reads another's email. */
export function freshEmail(label = 'user'): string {
  return `e2e-${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(html: string): string {
  return html.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** What a reader sees: no tags, no styles, one space for a gap. */
export function visibleText(html: string): string {
  return decode(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The code in an email: a number of so many digits, or what a pattern finds (its
 * first group, if it has one). It looks at what a reader sees, since a colour or
 * an address in the markup can look like a code. Throws when there is none, or
 * more than one.
 */
export function codeIn(email: SentEmail, code: number | RegExp): string {
  const pattern = typeof code === 'number' ? new RegExp(`(?<![\\w#])\\d{${code}}(?!\\w)`, 'g') : new RegExp(code.source, `${code.flags.replace('g', '')}g`);
  const seen = email.html === null ? email.text! : visibleText(email.html);
  const found = new Set([...seen.matchAll(pattern)].map((match) => match[1] ?? match[0]));
  if (found.size !== 1) {
    throw new Error(`${JSON.stringify(email.subject)} has ${found.size === 0 ? 'no code' : `${found.size} codes`} like ${pattern}: ${seen.slice(0, 500)}`);
  }
  return [...found][0]!;
}

/**
 * The first link in an email that contains this text or fits this pattern, as a
 * mail app would open it. Throws when there is none.
 */
export function linkIn(email: SentEmail, match: string | RegExp): string {
  const links =
    email.html === null
      ? [...email.text!.matchAll(/https?:\/\/[^\s<>"]+/g)].map((found) => found[0].replace(/[).,;]+$/, ''))
      : [...email.html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((found) => decode((found[1] ?? found[2])!).trim());
  const link = links.find((one) => (typeof match === 'string' ? one.includes(match) : one.search(match) >= 0));
  if (link === undefined) {
    throw new Error(`${JSON.stringify(email.subject)} has no link like ${match}. It links to: ${links.join(' ') || 'nothing'}`);
  }
  return link;
}
