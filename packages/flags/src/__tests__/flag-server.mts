import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import { createServer as createSocketServer, type AddressInfo, type Server, type Socket } from 'node:net';

const open = new Set<() => Promise<void>>();

/** Call it after each test: no server or connection outlives the test that opened it. */
export async function closeFlagServers(): Promise<void> {
  await Promise.all([...open].map((close) => close()));
  open.clear();
}

/** The server API's address, as in UNLEASH_SERVER_API_URL. */
async function listen(server: Server): Promise<string> {
  const sockets = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.add(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}

/** A flag server that answers. `requests` fills up with what it was asked. */
export async function flagServer(answer: RequestListener): Promise<{ url: string; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];
  const url = await listen(
    createServer((request, response) => {
      requests.push(request);
      answer(request, response);
    }),
  );
  return { url, requests };
}

export const json =
  (body: unknown, status = 200): RequestListener =>
  (_request, response) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

/** Takes the connection and never writes a byte. `gone` resolves when a client has hung up. */
export async function silentFlagServer(): Promise<{ url: string; gone: Promise<void> }> {
  let hungUp: () => void;
  const gone = new Promise<void>((resolve) => (hungUp = resolve));
  const url = await listen(createSocketServer((socket) => socket.resume().on('close', () => hungUp())));
  return { url, gone };
}

/** Starts to answer, and stops halfway through the body. */
export const halfAnAnswer: RequestListener = (_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' }).write('{"version":2,"features":[');
};

/** Never stops answering: a byte every half a second. Only a limit on the whole answer ends that. */
export const endlessAnswer: RequestListener = (_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  const drip = setInterval(() => response.write(' '), 500);
  response.on('close', () => clearInterval(drip));
};
