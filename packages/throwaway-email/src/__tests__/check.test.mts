import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkMailServers,
  checkSignUpEmail,
  emailDomain,
  isThrowawayDomain,
  THROWAWAY_EMAIL_DOMAINS,
  THROWAWAY_MAIL_HOSTS,
} from '../index.js';

type DnsRecord = { Status?: number; Answer?: { type: number; data: string }[] };

/** A DNS-over-HTTPS service that answers from this table, and records what it was asked. */
function dns(records: Record<string, DnsRecord>) {
  const asked: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${url.searchParams.get('name')} ${url.searchParams.get('type')}`;
    asked.push(key);
    expect(new Headers(init?.headers).get('accept')).toBe('application/dns-json');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const record = records[key] ?? { Answer: [] };
    return Response.json({ Status: record.Status ?? 0, Answer: record.Answer });
  });
  return { fetch, asked };
}

const MX = 15;
const A = 1;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the list', () => {
  it.each([
    ['jo@example.com', 'example.com'],
    ['Parent@Mail.Example.COM. ', 'mail.example.com'],
    ["o'brien+news.letter_1/x=y@my-shop.co.uk", 'my-shop.co.uk'],
    ['josé@example.com', 'example.com'],
    ['jo@xn--bcher-kva.example', 'xn--bcher-kva.example'],
    // DNS and the list know the ASCII form only.
    ['jo@Bücher.example', 'xn--bcher-kva.example'],
    ['jo@例え.テスト', 'xn--r8jz45g.xn--zckzah'],
    ['jo@mailinator\u3002com', 'mailinator.com'],
    ['jo@ｍａｉｌｉｎａｔｏｒ．com', 'mailinator.com'],
  ])('reads the domain of %j', (address, domain) => {
    expect(emailDomain(address)).toBe(domain);
  });

  // Mail services deliver to most of these, and not all to the same place.
  it.each([
    '', 'no-at-here', '@example.com', 'jo@', 'jo@localhost', 'jo@.example.com', 'jo@example..com', 'jo@example.com..',
    'Jo <jo@example.com>', '<jo@example.com>', 'jo@example.com (Jo)', 'jo@(x)example.com', 'jo@example(x).com', 'jo@example .com',
    'jo@example.com;', 'jo@example.com,x@y.com', 'jo@example.com (me@home)', 'jo@@example.com', '"a@b"@example.com', '"a b"@example.com',
    'mailto:jo@example.com', 'jo@example.com?subject=x', 'jo@example.com/', 'jo@[192.0.2.1]', 'jo@192.0.2.1', 'jo@\uff11', 'jo@exa_mple.com',
    'jo@example.com\u0000', 'jo@exam\u00adple.com', 'jo@exam\u200bple.com', 'j\u200bo@example.com', 'jo@example.com\r\nBcc: x@y.com',
    `${'a'.repeat(250)}@example.com`, `jo@${'a'.repeat(64)}.com`,
  ])('has no domain for %j, which is not one plain address', async (text) => {
    expect(emailDomain(text)).toBeNull();
    const { fetch } = dns({});
    await expect(checkSignUpEmail(text, { fetch })).resolves.toBe('malformed');
    await expect(checkMailServers(text, { fetch })).resolves.toBe('malformed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers at once for hostile input', () => {
    const start = performance.now();
    for (const text of [`jo@${'.'.repeat(1e6)}a`, `${'@'.repeat(1e6)}`, `jo@${'a-'.repeat(1e6)}`, `${' '.repeat(1e6)}x`]) expect(emailDomain(text)).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('knows throwaway domains and their subdomains', () => {
    expect(THROWAWAY_EMAIL_DOMAINS.size).toBeGreaterThan(10_000);
    expect(isThrowawayDomain('fldubai.com')).toBe(true);
    expect(isThrowawayDomain('inbox.mailinator.com')).toBe(true);
    expect(isThrowawayDomain('Mailinator.COM')).toBe(true);
    expect(isThrowawayDomain('notfldubai.com')).toBe(false);
    // Ours, missing from the open list.
    expect(isThrowawayDomain('tempmail.com')).toBe(true);
  });

  // A refresh of the list that brings one of these in would lock its customers out.
  it('does not hold a domain where real people have mail', () => {
    const real = `
      gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com yahoo.co.uk ymail.com icloud.com me.com mac.com
      aol.com proton.me protonmail.com pm.me tutanota.com tuta.com fastmail.com hey.com zoho.com gmx.com gmx.de gmx.net web.de
      t-online.de freenet.de mail.com orange.fr free.fr laposte.net sfr.fr libero.it virgilio.it telefonica.net seznam.cz email.cz
      post.cz centrum.cz atlas.cz volny.cz azet.sk zoznam.sk centrum.sk wp.pl o2.pl onet.pl interia.pl freemail.hu citromail.hu
      abv.bg ukr.net mail.ru yandex.ru yandex.com qq.com 163.com 126.com sina.com naver.com daum.net comcast.net verizon.net att.net
      btinternet.com sky.com telia.com online.no bluewin.ch chello.at aon.at skynet.be ziggo.nl kpnmail.nl
      privaterelay.appleid.com users.noreply.github.com duck.com mozmail.com`;
    expect(real.trim().split(/\s+/).filter(isThrowawayDomain)).toEqual([]);
  });
});

describe('checkSignUpEmail', () => {
  it('refuses a listed domain without asking DNS', async () => {
    const { fetch } = dns({});
    await expect(checkSignUpEmail('bot@fldubai.com', { fetch })).resolves.toBe('throwaway');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a new domain whose mail goes to a throwaway service, as mail.tm rotates them', async () => {
    const { fetch, asked } = dns({ 'brandnew-xyz.com MX': { Answer: [{ type: MX, data: '10 in.mail.tm.' }] } });
    await expect(checkSignUpEmail('bot@brandnew-xyz.com', { fetch })).resolves.toBe('throwaway');
    expect(asked).toEqual(['brandnew-xyz.com MX']);
  });

  it('accepts a domain with ordinary mail servers, a look-alike name included', async () => {
    const { fetch } = dns({
      'family-example.cz MX': { Answer: [{ type: MX, data: '10 mx1.seznam.cz.' }, { type: MX, data: '20 mx2.notmail.tm.' }] },
    });
    await expect(checkSignUpEmail('parent@family-example.cz', { fetch })).resolves.toBe('ok');
  });

  it('refuses a domain that cannot receive mail: it does not exist, says so, or has no address', async () => {
    const missing = dns({ 'typo-gmial.com MX': { Status: 3 } });
    await expect(checkSignUpEmail('parent@typo-gmial.com', missing)).resolves.toBe('noMail');

    const nullMx = dns({ 'nomail-example.org MX': { Answer: [{ type: MX, data: '0 .' }] } });
    await expect(checkSignUpEmail('parent@nomail-example.org', nullMx)).resolves.toBe('noMail');

    const nothing = dns({});
    await expect(checkSignUpEmail('parent@empty-example.net', nothing)).resolves.toBe('noMail');
    expect(nothing.asked).toEqual(['empty-example.net MX', 'empty-example.net A', 'empty-example.net AAAA']);
  });

  it('accepts a domain with no mail servers that has an address, where mail goes instead', async () => {
    const { fetch } = dns({ 'selfhosted-example.net A': { Answer: [{ type: A, data: '203.0.113.7' }] } });
    await expect(checkSignUpEmail('parent@selfhosted-example.net', { fetch })).resolves.toBe('ok');
  });

  it.each([
    ['the network is down', async () => { throw new Error('network down'); }, 'network down'],
    ['the DNS service is busy', async () => new Response('busy', { status: 503 }), 'DNS lookup answered 503'],
    ['it answers something else than JSON', async () => new Response('<html>'), 'JSON'],
    // Answered with HTTP 200 while the domain's own DNS is down (SERVFAIL).
    ["the domain's own DNS fails", async () => Response.json({ Status: 2 }), 'status 2'],
  ])('lets the address through when %s, and says so to the caller', async (_what, fetch, error) => {
    const warn = vi.fn();
    await expect(checkSignUpEmail('parent@family-example.cz', { fetch, warn })).resolves.toBe('ok');
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('lookup failed'), {
      domain: 'family-example.cz',
      error: expect.stringContaining(error),
    });
    // The address itself is never logged.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('parent@');
  });

  it.each([
    ['throws', () => { throw new Error('the log is full'); }],
    ['rejects', async () => { throw new Error('the log is full'); }],
  ])("lets the address through when the caller's warn %s, and tells the console", async (_what, warn) => {
    const console_ = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetch = () => { throw new Error('network down'); };
    await expect(checkSignUpEmail('parent@family-example.cz', { fetch, warn })).resolves.toBe('ok');
    await vi.waitFor(() => expect(console_).toHaveBeenCalledTimes(1));
    expect(console_).toHaveBeenCalledWith(
      expect.stringContaining('lookup failed'),
      { domain: 'family-example.cz', error: 'network down' },
      new Error('the log is full'),
    );
  });

  it("does not wait for the caller's warn", async () => {
    const warn = () => new Promise<void>(() => undefined);
    await expect(checkSignUpEmail('parent@family-example.cz', { fetch: async () => new Response('busy', { status: 503 }), warn })).resolves.toBe('ok');
  });

  it('uses the global fetch and warns on the console when the caller brings neither', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    await expect(checkSignUpEmail('parent@family-example.cz')).resolves.toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('lets names reserved for testing through without a lookup, as end-to-end tests sign up with them', async () => {
    const { fetch } = dns({ 'example.com MX': { Answer: [{ type: MX, data: '0 .' }] } });
    for (const domain of ['example.com', 'mail.example.org', 'example.net', 'kids.test', 'shop.example', 'nowhere.invalid']) {
      await expect(checkSignUpEmail(`e2e-lifecycle-1@${domain}`, { fetch })).resolves.toBe('ok');
    }
    expect(fetch).not.toHaveBeenCalled();
    // Only the reserved names: a look-alike is looked up like any other domain.
    await expect(checkSignUpEmail('parent@notexample.com', { fetch })).resolves.toBe('noMail');
  });

  it('finds a listed domain however it is written', async () => {
    const { fetch } = dns({});
    for (const address of ['jo@MAILINATOR.com', 'jo@x.mailinator\uff61com', 'jo@yah\u00f3o.com']) {
      await expect(checkSignUpEmail(address, { fetch })).resolves.toBe('throwaway');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks DNS for the ASCII form of a domain', async () => {
    const { fetch, asked } = dns({ 'xn--mller-kva.example-shop.de MX': { Answer: [{ type: MX, data: '10 mx.example.net.' }] } });
    await expect(checkSignUpEmail('jo@müller.example-shop.de', { fetch })).resolves.toBe('ok');
    expect(asked).toEqual(['xn--mller-kva.example-shop.de MX']);
  });
});

describe('checkMailServers', () => {
  it('looks the domain up without the list', async () => {
    const { fetch, asked } = dns({ 'mailinator.com MX': { Answer: [{ type: MX, data: '10 mail.mailinator.com.' }] } });
    await expect(checkMailServers('a@mailinator.com', { fetch })).resolves.toBe('throwaway');
    expect(asked).toEqual(['mailinator.com MX']);
  });

  it('knows each throwaway mail server by its name and by a subdomain', async () => {
    for (const host of THROWAWAY_MAIL_HOSTS) {
      for (const data of [`10 ${host}.`, `10 MX1.${host.toUpperCase()}`]) {
        const { fetch } = dns({ 'new-domain.com MX': { Answer: [{ type: MX, data }] } });
        await expect(checkMailServers('a@new-domain.com', { fetch })).resolves.toBe('throwaway');
      }
    }
  });
});
