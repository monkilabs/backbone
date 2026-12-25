import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { flagServer, json } from './flag-server.mjs';

// What a token, an address or a server can look like for its secret to end up
// in an error's message, a status text or a body. None of the values is real.

/** Nothing listens there. */
export const NOBODY = 'http://127.0.0.1:2/api';
const TOKEN = '*:wicked.0123456789abcdef0123456789abcdef';

interface Hostile {
  token: string;
  url: string;
  /** Whatever of it is written anywhere is a leak. */
  secrets: string[];
}

const token = (value: string) => async (): Promise<Hostile> => ({ token: value, url: NOBODY, secrets: [value] });
const address = (url: string) => async (): Promise<Hostile> => ({ token: TOKEN, url, secrets: [TOKEN, url.replace(/^\w+:\/\//, '')] });
const answer =
  (listener: (token: string, response: ServerResponse, request: IncomingMessage) => void) =>
  async (): Promise<Hostile> => {
    const { url } = await flagServer((request, response) => listener(TOKEN, response, request));
    return { token: TOKEN, url, secrets: [TOKEN, new URL(url).host] };
  };
const send = (...args: Parameters<typeof json>) => (response: ServerResponse, request: IncomingMessage) => (json(...args) as RequestListener)(request, response);

export const HOSTILE: [string, () => Promise<Hostile>][] = [
  ['a token with a line break in it', token('my-secret\nsecond-half')],
  ['one that ends in a line break as well, which fetch takes off before it quotes the rest', token('my-secret\nsecond-half\n')],
  ['one that starts with a space', token(' my-secret\nsecond-half')],
  ['one with the line breaks of Windows', token('my-secret\r\nsecond-half\r\n')],
  ['an Unleash token over two lines', token('*:wicked.0123456789\nabcdef0123456789\n')],
  ['an admin token over two lines', token('*:*.0123456789abcdef0123\nx\n')],
  ['a token with a character no header can hold', token('my-secret\u2026')],
  ['a token with a space in it', token('my secret')],

  ['an address with a user name and a password', address('http://user:PASSWORD1@127.0.0.1:2/api')],
  ['an address with a key for a user name', address('https://PASSWORD1@127.0.0.1:2/api')],
  ['an address with a token in its query', address('http://127.0.0.1:2/api?token=PASSWORD1')],
  ['an address that is none', address('PASSWORD1-and-more')],
  ['an address with a space in its host', address('http://PASSWORD1 and more/api')],
  ['an address of another kind', address('ftp://PASSWORD1.example/api')],

  ['a status text that quotes the token', answer((secret, response) => response.writeHead(401, `Bad token ${secret}`).end('{}'))],
  ['the same without a refusal', answer((secret, response) => response.writeHead(500, `Bad token ${secret}`).end('{}'))],
  ['a refusal whose body quotes the token', answer((secret, response, request) => send({ message: secret }, 403)(response, request))],
  ['a body with the token for a key', answer((secret, response, request) => send({ [secret]: 1 })(response, request))],
  ['a body that is the token', answer((secret, response, request) => send(secret)(response, request))],
  ['a body that starts with the token and is not JSON', answer((secret, response) => response.end(`${secret} is wrong`))],
  ['the token alone, and not JSON', answer((secret, response) => response.end(secret))],
  ['a redirect to an address with the token in it', answer((secret, response) => response.writeHead(302, { location: `http://127.0.0.1:2/?token=${secret}` }).end())],
  ['a redirect to an address with a password', answer((secret, response) => response.writeHead(302, { location: `http://user:${secret}@127.0.0.1:2/` }).end())],
  ['a redirect to nowhere', answer((secret, response) => response.writeHead(302, { location: `http://${secret}:x/` }).end())],
];

/** Every piece of 6 characters of a secret that is in the text. A longer piece has such pieces in it. */
export function leaked(text: string, secrets: readonly string[]): string[] {
  const pieces = secrets.flatMap((secret) => Array.from({ length: Math.max(secret.length - 5, 0) }, (_, at) => secret.slice(at, at + 6)));
  return pieces.filter((piece) => text.includes(piece));
}
