// Hands out a folder of plain files the way GitHub Pages does: under a path,
// with index.html for folders and 404.html for everything it doesn't have.
//
//   node scripts/serve-static.mjs apps/web/out 4200 /my-repository
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2',
};

export function serve(folder, { port = 0, base = '' } = {}) {
  const root = resolve(folder);
  const server = createServer((request, response) => {
    let path;
    try {
      path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    } catch {
      response.writeHead(400).end('Bad address');
      return;
    }
    const inside = path.startsWith(`${base}/`) ? resolve(root, `.${path.slice(base.length)}`) : '';
    let file = inside === root || inside.startsWith(root + sep) ? inside : '';
    if (file && existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith('/')) {
        response.writeHead(301, { Location: `${path}/` }).end();
        return;
      }
      file = join(file, 'index.html');
    }
    const found = file !== '' && existsSync(file);
    const send = found ? file : join(root, '404.html');
    if (!existsSync(send)) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(found ? 200 : 404, { 'Content-Type': TYPES[extname(send)] ?? 'application/octet-stream' });
    createReadStream(send).pipe(response);
  });
  return new Promise((listening) => {
    server.listen(port, '127.0.0.1', () => listening({ port: server.address().port, close: () => server.close() }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [folder, port = '4200', base = ''] = process.argv.slice(2);
  if (!folder) throw new Error('Which folder? node scripts/serve-static.mjs apps/web/out 4200 /my-repository');
  const server = await serve(folder, { port: Number(port), base });
  console.log(`http://127.0.0.1:${server.port}${base}/`);
}
