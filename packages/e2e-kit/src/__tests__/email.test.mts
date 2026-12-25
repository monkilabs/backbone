import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeIn, emailSink, type Fake, freshEmail, linkIn, type SentEmail, startEmailSink, visibleText } from '../index.js';
import { quiet } from './quiet.mjs';

quiet();

let fake: Fake;
beforeAll(async () => {
  fake = await startEmailSink();
});
afterAll(() => fake.close());

const EMAIL = { from: 'App <app@example.com>', to: 'eva@example.com', subject: 'Hello', html: '<p>Hi</p>' };

async function post(body: unknown, headers: Record<string, string> = {}, at = `${fake.url}/emails`) {
  const response = await fetch(at, {
    method: 'POST',
    headers: { authorization: 'Bearer re_test', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as { id?: string; name?: string; message?: string } };
}

describe('the stand-in for Resend', () => {
  it('keeps an email, whoever it is addressed to, and gives its id', async () => {
    const to = freshEmail('to');
    const cc = freshEmail('cc');
    const bcc = freshEmail('bcc');
    const sent = await post({
      ...EMAIL,
      to: [`Eva <${to.toUpperCase()}>`],
      cc,
      bcc: [bcc],
      reply_to: 'help@example.com',
      text: 'Hi',
      headers: { 'List-Unsubscribe': '<https://example.com/u>' },
      tags: [{ name: 'kind', value: 'welcome' }],
      attachments: [{ filename: 'terms.pdf', content: 'JVBERg==' }],
    });
    expect(sent.status).toBe(200);
    const sink = emailSink(fake.url);
    const email = await sink.last(to);
    expect(email).toEqual({
      id: sent.body.id,
      from: 'App <app@example.com>',
      to: [`Eva <${to.toUpperCase()}>`],
      cc: [cc],
      bcc: [bcc],
      replyTo: ['help@example.com'],
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      headers: { 'List-Unsubscribe': '<https://example.com/u>' },
      tags: { kind: 'welcome' },
      attachments: ['terms.pdf'],
      receivedAt: expect.any(Number),
    });
    expect(await sink.to(cc)).toEqual([email]);
    expect(await sink.to(bcc)).toEqual([email]);
    expect(await sink.last(freshEmail())).toBeUndefined();
  });

  it.each<[string, unknown, number, string, string]>([
    ['a field in the spelling of the SDK', { ...EMAIL, replyTo: 'a@example.com' }, 422, 'validation_error', 'no such field: replyTo'],
    ['a field it does not support', { ...EMAIL, scheduled_at: 'in 1 min' }, 422, 'validation_error', 'no such field: scheduled_at'],
    ['no sender', { ...EMAIL, from: undefined }, 422, 'missing_required_field', 'Missing `from` field'],
    ['an empty list of recipients', { ...EMAIL, to: [] }, 422, 'missing_required_field', 'Missing `to` field'],
    ['an empty subject', { ...EMAIL, subject: '' }, 422, 'missing_required_field', 'Missing `subject` field'],
    ['no content', { ...EMAIL, html: undefined }, 422, 'missing_required_field', 'Missing `html` or `text` field'],
    ['a sender without an address', { ...EMAIL, from: 'App' }, 422, 'validation_error', 'Invalid `from` field'],
    ['two senders', { ...EMAIL, from: ['a@example.com', 'b@example.com'] }, 422, 'validation_error', 'one address'],
    ['a recipient without an address', { ...EMAIL, to: ['eva@example.com', 'undefined'] }, 422, 'validation_error', 'Invalid `to` field'],
    ['a bad reply address', { ...EMAIL, reply_to: 'nobody' }, 422, 'validation_error', 'Invalid `reply_to` field'],
    ['more than 50 recipients', { ...EMAIL, to: Array.from({ length: 51 }, (_, i) => `u${i}@example.com`) }, 422, 'validation_error', 'at most 50'],
    ['a subject that is no text', { ...EMAIL, subject: 5 }, 422, 'validation_error', '`subject` must be a string'],
    ['headers that are no text', { ...EMAIL, headers: { 'X-Id': 5 } }, 422, 'validation_error', '`headers` must be'],
    ['a tag with a space', { ...EMAIL, tags: [{ name: 'kind', value: 'a b' }] }, 422, 'validation_error', '`tags` must be'],
    ['an attachment without content', { ...EMAIL, attachments: [{ filename: 'a.pdf' }] }, 422, 'validation_error', '`attachments` must be'],
    ['a list instead of an email', [EMAIL], 422, 'validation_error', 'not an object'],
    ['a body that is not JSON', '{', 400, 'application_error', 'not JSON'],
  ])('refuses %s, and keeps nothing', async (_what, body, status, name, message) => {
    const before = await emailSink(fake.url).to('eva@example.com');
    const answer = await post(body);
    expect(answer).toMatchObject({ status, body: { name } });
    expect(answer.body.message).toContain(message);
    expect(await emailSink(fake.url).to('eva@example.com')).toEqual(before);
  });

  it('refuses a request without a key, and a key that looks real', async () => {
    expect(await post(EMAIL, { authorization: '' })).toMatchObject({ status: 401, body: { name: 'missing_api_key' } });
    const real = await post(EMAIL, { authorization: `Bearer re_${'a1B2c3D4'}_${'x'.repeat(24)}` });
    expect(real).toMatchObject({ status: 401, body: { message: expect.stringContaining('looks like a real Resend key') } });
  });

  it('refuses a request without a User-Agent, and keeps nothing', async () => {
    const to = freshEmail();
    // fetch() always sends one.
    const status = await new Promise((resolve, reject) => {
      const sending = request(`${fake.url}/emails`, { method: 'POST', headers: { authorization: 'Bearer re_test' } }, (response) => (response.resume(), resolve(response.statusCode)));
      sending.on('error', reject).end(JSON.stringify({ ...EMAIL, to }));
    });
    expect(status).toBe(403);
    expect(await emailSink(fake.url).to(to)).toEqual([]);
  });

  it('takes one key only, when it was given one', async () => {
    const real = `re_${'a1B2c3D4'}_${'x'.repeat(24)}`;
    const careless = await startEmailSink({ key: real });
    expect(await post(EMAIL, { authorization: `Bearer ${real}` }, `${careless.url}/emails`)).toMatchObject({ status: 401, body: { message: expect.stringContaining('looks like a real Resend key') } });
    await careless.close();
    const strict = await startEmailSink({ key: 're_mine' });
    const at = `${strict.url}/emails`;
    expect((await post(EMAIL, { authorization: 'Bearer re_mine' }, at)).status).toBe(200);
    expect(await post(EMAIL, {}, at)).toMatchObject({ status: 401, body: { message: 'API key is invalid' } });
    await strict.close();
  });

  it('sends once for one idempotency key, and refuses the key for another email', async () => {
    const to = freshEmail('once');
    const headers = { 'idempotency-key': to };
    const first = await post({ ...EMAIL, to }, headers);
    expect(await post({ ...EMAIL, to }, headers)).toEqual(first);
    expect(await emailSink(fake.url).to(to)).toHaveLength(1);
    expect(await post({ ...EMAIL, to, subject: 'Other' }, headers)).toMatchObject({ status: 409, body: { name: 'invalid_idempotent_request' } });
    expect(await post({ ...EMAIL, to }, { 'idempotency-key': 'k'.repeat(257) })).toMatchObject({ status: 400, body: { name: 'invalid_idempotency_key' } });
  });

  it('answers any other call with an error, never with a success', async () => {
    expect(await post([EMAIL], {}, `${fake.url}/emails/batch`)).toMatchObject({
      status: 501,
      body: { message: 'this stand-in for Resend has only POST /emails, not POST /emails/batch' },
    });
    expect((await fetch(`${fake.url}/emails/1`)).status).toBe(501);
  });
});

describe('waiting for an email', () => {
  it('waits for the next one with this subject', async () => {
    const to = freshEmail();
    const sink = emailSink(fake.url);
    await post({ ...EMAIL, to, subject: 'Your code' });
    const first = await sink.waitFor(to, { subject: 'Your code' });
    const next = sink.waitFor(to, { subject: /code/, after: first });
    await post({ ...EMAIL, to, subject: 'Receipt' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const { body } = await post({ ...EMAIL, to, subject: 'Your new code' });
    expect((await next).id).toBe(body.id);
  });

  it('says what came instead', async () => {
    const to = freshEmail();
    await post({ ...EMAIL, to, subject: 'Receipt' });
    const sink = emailSink(fake.url);
    await expect(sink.waitFor(to, { subject: 'Your code', timeout: 10 })).rejects.toThrow(
      `No email to ${to} with the subject Your code within 10 ms. It got: "Receipt"`,
    );
    const receipt = await sink.last(to);
    await expect(sink.waitFor(to, { after: receipt, timeout: 10 })).rejects.toThrow('after the one given');
    await expect(sink.waitFor(freshEmail(), { timeout: 10 })).rejects.toThrow('It got: none');
  });
});

describe('reading an email', () => {
  const email = (html: string | null, text: string | null = null) => ({ subject: 'Your code', html, text }) as SentEmail;

  it('finds the code a reader sees, and not one in the markup', () => {
    const html = `<html><head><title>11111111</title><style>.a{color:#22222222}</style></head><body><!-- 33333333 -->
      <a href="https://example.com/44444444" style="color:#555555">Your code</a><td>12345678</td>&#8203;<p>valid for 15 minutes</p></body></html>`;
    expect(codeIn(email(html), 8)).toBe('12345678');
    expect(codeIn(email(null, 'Your code: 123456. It lasts 15 minutes.'), 6)).toBe('123456');
    expect(codeIn(email('<b>AB-12</b> or <b>AB-12</b>'), /\b([A-Z]{2}-\d{2})\b/)).toBe('AB-12');
  });

  it('throws when there is no code, or more than one', () => {
    expect(() => codeIn(email('<p>#123456 and 1234567</p>'), 6)).toThrow('"Your code" has no code');
    expect(() => codeIn(email('<p>123456 or 654321</p>'), 6)).toThrow('has 2 codes');
  });

  it('finds a link as a mail app opens it', () => {
    const html = `<a class="x" href="https://example.com/">Home</a> <a href='https://example.com/verify?a=1&amp;b=%C3%A9'>Go</a>`;
    expect(linkIn(email(html), '/verify')).toBe('https://example.com/verify?a=1&b=%C3%A9');
    expect(linkIn(email(null, 'Open https://example.com/verify?a=1.'), /verify/)).toBe('https://example.com/verify?a=1');
    expect(() => linkIn(email(html), '/reset')).toThrow('has no link like /reset. It links to: https://example.com/ https://example.com/verify');
  });

  it('decodes what a reader sees', () => {
    expect(visibleText('<p>Caf&eacute; &amp; bar&nbsp;&#x1F43B;&#59;</p>')).toBe('Caf&eacute; & bar \u{1F43B};');
  });
});
