import { emailDomain } from './domain.js';

export { emailDomain };

/**
 * Mail servers that receive only throwaway mail, as host suffixes, checked by
 * DNS on 4 November 2026. Shared hosts (Cloudflare, Yandex, Proton) are not
 * here: real people's mail goes there too.
 */
export const THROWAWAY_MAIL_HOSTS: readonly string[] = [
  'mail.tm',
  'mailinator.com',
  'yopmail.com',
  'guerrillamail.com',
  'maildrop.cc',
  'dispostable.com',
  '1secmail.com',
  'getnada.com',
  'trashmail.com',
  'tempmail.net',
  'fakemail.net',
  'mailnesia.com',
];

/**
 * `noMail`: the domain cannot receive mail at all, so a sign-up code could never
 * reach it. `malformed`: not one plain address (see `emailDomain`).
 */
export type EmailVerdict = 'ok' | 'throwaway' | 'noMail' | 'malformed';

export interface CheckOptions {
  /** Told when the lookup failed and the address was let through. Never gets the address, only its domain. */
  warn?: ((message: string, details: { domain: string; error: string }) => void) | undefined;
  /** In place of the global `fetch`. */
  fetch?: typeof fetch | undefined;
}

/**
 * Names reserved for testing and documentation (RFC 2606, RFC 6761). No real
 * person has one, and no code can reach one outside a test's own mail sink, so
 * an account on one could never be verified: they skip the mail server lookup,
 * and end-to-end tests can sign up with them.
 */
export function isReservedForTesting(domain: string): boolean {
  return /(^|\.)example\.(com|net|org)$|\.(test|example|invalid|localhost)$/.test(domain);
}

function isThrowawayMailHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.+$/, '');
  return THROWAWAY_MAIL_HOSTS.some((suffix) => name === suffix || name.endsWith(`.${suffix}`));
}

const DOH_URL = 'https://cloudflare-dns.com/dns-query';
const LOOKUP_TIMEOUT_MS = 3_000;
const NOERROR = 0;
const NXDOMAIN = 3;
const MX = 15;

interface DnsAnswer {
  Status: number;
  Answer?: { type: number; data: string }[];
}

async function lookup(domain: string, type: 'MX' | 'A' | 'AAAA', fetchImpl: typeof fetch): Promise<DnsAnswer> {
  const response = await fetchImpl(`${DOH_URL}?name=${encodeURIComponent(domain)}&type=${type}`, {
    headers: { accept: 'application/dns-json' },
    signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`DNS lookup answered ${response.status}`);
  const answer = (await response.json()) as DnsAnswer;
  // SERVFAIL and the like: the domain's own DNS is down or broken. That says
  // nothing about whether it takes mail, so it is a failed lookup.
  if (answer.Status !== NOERROR && answer.Status !== NXDOMAIN) throw new Error(`DNS lookup ended with status ${answer.Status}`);
  return answer;
}

/**
 * Whether the domain of this address takes mail, and not on a throwaway
 * service's servers. Services such as mail.tm keep registering new domains,
 * which no list keeps up with, but they all receive mail on the service's own
 * servers.
 *
 * Fails open: when the lookup itself fails, the address is let through and
 * `warn` is told, so an outage at the DNS service never locks real people out.
 */
export async function checkMailServers(email: string, options: CheckOptions = {}): Promise<EmailVerdict> {
  const { fetch: fetchImpl = fetch, warn = (message, details) => console.warn(message, details) } = options;
  const domain = emailDomain(email);
  if (domain === null) return 'malformed';
  if (isReservedForTesting(domain)) return 'ok';
  try {
    const mx = await lookup(domain, 'MX', fetchImpl);
    if (mx.Status === NXDOMAIN) return 'noMail';
    // The data of an MX record reads "10 in.mail.tm.". A null MX ("0 .") says the domain takes no mail.
    const hosts = (mx.Answer ?? []).filter((a) => a.type === MX).map((a) => a.data.trim().split(/\s+/)[1] ?? '');
    if (hosts.some(isThrowawayMailHost)) return 'throwaway';
    if (hosts.length > 0) return hosts.every((host) => host === '.' || host === '') ? 'noMail' : 'ok';
    // No MX: mail goes to the domain's own address, if it has one.
    for (const type of ['A', 'AAAA'] as const) {
      const answer = await lookup(domain, type, fetchImpl);
      if ((answer.Answer ?? []).length > 0) return 'ok';
    }
    return 'noMail';
  } catch (error) {
    const message = '[throwaway-email] The mail server lookup failed; letting the address through';
    const details = { domain, error: error instanceof Error ? error.message : String(error) };
    // A logger that throws or rejects must not refuse the address either. It is
    // not waited for, because one that never answers would hold up the sign-up.
    new Promise<void>((resolve) => resolve(warn(message, details))).catch((cause: unknown) => console.warn(message, details, cause));
    return 'ok';
  }
}
