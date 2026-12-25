import { CONTROL, type Answer, bearer, type Fake, parseJson, Refusal, type Request, serve } from '../server.js';

/** An email as the app sent it. */
export interface SentEmail {
  id: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  html: string | null;
  text: string | null;
  headers: Record<string, string>;
  tags: Record<string, string>;
  /** Names only. What is in them is not kept. */
  attachments: string[];
  /** When it arrived, in ms. */
  receivedAt: number;
}

export interface EmailSinkOptions {
  port?: number;
  /** The key the app must send. Without it, any does. One that looks real never does. */
  key?: string;
  /** Called for `POST /__e2e/stop`. */
  onStop?: () => void;
}

const FIELDS = ['from', 'to', 'cc', 'bcc', 'reply_to', 'subject', 'html', 'text', 'headers', 'tags', 'attachments'];
const ADDRESS = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;
const MAX_RECIPIENTS = 50;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function refuse(status: number, name: string, message: string): never {
  throw new Refusal({ status, json: { statusCode: status, name, message } }, message);
}

/** `Eva <eva@example.com>` or `eva@example.com`, down to the address. */
export function addressOf(written: string): string {
  return (/<([^<>]+)>\s*$/.exec(written)?.[1] ?? written).trim().toLowerCase();
}

function addresses(body: Record<string, unknown>, field: string): string[] {
  const value = body[field];
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  for (const entry of list) {
    if (typeof entry !== 'string' || !ADDRESS.test(addressOf(entry))) {
      refuse(422, 'validation_error', `Invalid \`${field}\` field: ${JSON.stringify(entry)} is not an address`);
    }
  }
  return list as string[];
}

function strings(body: Record<string, unknown>, field: string): Record<string, string> {
  const value = body[field] ?? {};
  if (!isRecord(value) || Object.values(value).some((entry) => typeof entry !== 'string')) {
    refuse(422, 'validation_error', `\`${field}\` must be an object of strings`);
  }
  return value as Record<string, string>;
}

function text(body: Record<string, unknown>, field: string): string | null {
  const value = body[field];
  if (value === undefined) return null;
  if (typeof value !== 'string') refuse(422, 'validation_error', `\`${field}\` must be a string`);
  return value as string;
}

function tags(body: Record<string, unknown>): Record<string, string> {
  const value = body['tags'] ?? [];
  const plain = (entry: unknown): entry is string => typeof entry === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(entry);
  if (!Array.isArray(value) || !value.every((tag) => isRecord(tag) && plain(tag['name']) && plain(tag['value']))) {
    refuse(422, 'validation_error', '`tags` must be a list of { name, value } of letters, digits, _ and -');
  }
  return Object.fromEntries((value as { name: string; value: string }[]).map((tag) => [tag.name, tag.value]));
}

function attachments(body: Record<string, unknown>): string[] {
  const value = body['attachments'] ?? [];
  if (!Array.isArray(value) || !value.every((file) => isRecord(file) && typeof file['filename'] === 'string' && (file['content'] || file['path']))) {
    refuse(422, 'validation_error', '`attachments` must be a list of { filename, content } or { filename, path }');
  }
  return (value as { filename: string }[]).map((file) => file.filename);
}

function read(body: unknown): Omit<SentEmail, 'id' | 'receivedAt'> {
  if (!isRecord(body)) refuse(422, 'validation_error', 'the body is not an object');
  const email = body as Record<string, unknown>;
  const unknown = Object.keys(email).filter((field) => !FIELDS.includes(field));
  if (unknown.length > 0) {
    refuse(
      422,
      'validation_error',
      `no such field: ${unknown.join(', ')}. Either Resend does not have it (its API says \`reply_to\`, its SDK \`replyTo\`) or this stand-in does not`,
    );
  }
  for (const field of ['from', 'to', 'subject']) {
    const value = email[field];
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
      refuse(422, 'missing_required_field', `Missing \`${field}\` field`);
    }
  }
  const html = text(email, 'html');
  const plain = text(email, 'text');
  if (!html && !plain) refuse(422, 'missing_required_field', 'Missing `html` or `text` field');
  const from = addresses(email, 'from');
  if (from.length !== 1) refuse(422, 'validation_error', 'Invalid `from` field: one address');
  const to = addresses(email, 'to');
  if (to.length > MAX_RECIPIENTS) refuse(422, 'validation_error', `Invalid \`to\` field: at most ${MAX_RECIPIENTS} addresses`);
  return {
    from: from[0]!,
    to,
    cc: addresses(email, 'cc'),
    bcc: addresses(email, 'bcc'),
    replyTo: addresses(email, 'reply_to'),
    subject: text(email, 'subject')!,
    html,
    text: plain,
    headers: strings(email, 'headers'),
    tags: tags(email),
    attachments: attachments(email),
  };
}

/** Resend's `POST /emails`, which keeps every email in memory and sends none. */
export function startEmailSink({ port, key, onStop }: EmailSinkOptions = {}): Promise<Fake> {
  const sent: SentEmail[] = [];
  const byIdempotencyKey = new Map<string, { body: string; id: string }>();

  function checkCaller({ headers }: Request): void {
    if (!headers['user-agent']) refuse(403, 'application_error', 'error code: 1010. Resend turns down a request without a User-Agent header');
    const given = bearer(headers);
    if (!given) refuse(401, 'missing_api_key', 'Missing API Key');
    if (/^re_\w{8,}_\w{16,}$/.test(given)) refuse(401, 'validation_error', 'this looks like a real Resend key. Give the app under test a made-up one');
    if (key !== undefined && given !== key) refuse(401, 'validation_error', 'API key is invalid');
  }

  function send(request: Request): Answer {
    checkCaller(request);
    const idempotencyKey = request.headers['idempotency-key'];
    if (typeof idempotencyKey === 'string') {
      if (idempotencyKey.length < 1 || idempotencyKey.length > 256) {
        refuse(400, 'invalid_idempotency_key', 'Idempotency keys, if present, must have between 1 and 256 characters.');
      }
      const before = byIdempotencyKey.get(idempotencyKey);
      if (before && before.body !== request.body) {
        refuse(409, 'invalid_idempotent_request', 'This idempotency key has been used, but the request body was modified and does not match the original request.');
      }
      // Sent already: the first answer again, and no second email.
      if (before) return { status: 200, json: { id: before.id } };
    }
    const email = read(parseJson(request.body));
    const id = crypto.randomUUID();
    sent.push({ id, ...email, receivedAt: Date.now() });
    if (typeof idempotencyKey === 'string') byIdempotencyKey.set(idempotencyKey, { body: request.body, id });
    return { status: 200, json: { id } };
  }

  return serve({
    name: 'email',
    port,
    onStop,
    answer(request) {
      if (request.method === 'POST' && request.path === '/emails') return send(request);
      return refuse(501, 'application_error', `this stand-in for Resend has only POST /emails, not ${request.method} ${request.path}`);
    },
    control(request) {
      if (request.method !== 'GET' || request.path !== `${CONTROL}emails`) return undefined;
      const to = addressOf(request.query.get('to') ?? '');
      return { status: 200, json: sent.filter((email) => [...email.to, ...email.cc, ...email.bcc].some((one) => addressOf(one) === to)) };
    },
    error: (status, message) => ({ statusCode: status, name: 'application_error', message }),
  });
}
