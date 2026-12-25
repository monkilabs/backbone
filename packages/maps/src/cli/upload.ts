import { createHash } from 'node:crypto';
import { createReadStream, openAsBlob, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { typeOf, wrongWith } from './kinds.js';
import { encodeKey, signedHeaders, type S3Credentials } from './s3.js';
import { megabytes, UsageError } from './usage.js';

export const usage = `monkilabs-basemap upload <file or folder> <key> [options]

Puts a file at <key> in an R2 bucket, or a folder's files under it, over what is
there. Looks at every file first, and uploads none when one is not what its name
says, such as an error page saved as basemap.pmtiles. Reads the bucket and an API token from the environment: R2_ACCOUNT_ID,
R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET. The token needs
"Object Read & Write" on that one bucket.

  --bucket <name>          instead of R2_BUCKET
  --cache-control <value>  default "public, max-age=86400", a day: an upload under
                           the same key is what a reader sees a day later

Then run "monkilabs-basemap check" on its public address.`;

/** What to upload, each file with its key. Hidden files stay: they are the system's. */
export function filesFor(path: string, key: string): Array<{ file: string; key: string }> {
  const at = key.replace(/^\/+|\/+$/g, '');
  if (!statSync(path).isDirectory()) {
    if (!at || key.endsWith('/')) throw new UsageError(`a file needs its whole key, such as north/basemap.pmtiles, not "${key}"`);
    return [{ file: path, key: at }];
  }
  return readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((name) => !name.split(sep).some((part) => part.startsWith('.')) && statSync(join(path, name)).isFile())
    .sort()
    .map((name) => ({ file: join(path, name), key: [at, ...name.split(sep)].filter(Boolean).join('/') }));
}

/** The S3 address of an account. Cloudflare shows the id inside its endpoint, so either will do. */
export function endpointOf(account: string): URL {
  const id = account.replace(/^https:\/\//, '').replace(/\.r2\.cloudflarestorage\.com.*$/, '');
  if (!/^[0-9a-z.]+$/i.test(id)) throw new UsageError('R2_ACCOUNT_ID is not an account id');
  return new URL(`https://${id}.r2.cloudflarestorage.com`);
}

async function hashOf(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export interface Bucket {
  endpoint: URL;
  name: string;
  credentials: S3Credentials;
}

export async function put(file: string, key: string, bucket: Bucket, cacheControl: string): Promise<void> {
  const url = new URL(`/${bucket.name}/${encodeKey(key)}`, bucket.endpoint);
  const headers = { 'content-type': typeOf(file), 'cache-control': cacheControl };
  const bodyHash = await hashOf(file);
  const response = await fetch(url, {
    method: 'PUT',
    headers: signedHeaders({ method: 'PUT', url, headers, bodyHash, at: new Date() }, bucket.credentials),
    // Read from the disk as it is sent: an extract may be larger than the memory.
    body: await openAsBlob(file),
  });
  if (!response.ok) throw new Error(`${key}: the bucket answered ${response.status}\n${(await response.text()).slice(0, 500)}`);
}

export async function run(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { bucket: { type: 'string' }, 'cache-control': { type: 'string', default: 'public, max-age=86400' } },
  });
  const [path, key, ...rest] = positionals;
  if (!path || key === undefined || rest.length > 0) throw new UsageError(`upload takes a file or folder, and a key\n\n${usage}`);

  const read = (name: string, value = env[name]): string => {
    if (!value) throw new UsageError(`${name} is not set`);
    return value;
  };
  const bucket: Bucket = {
    endpoint: endpointOf(read('R2_ACCOUNT_ID')),
    name: read('R2_BUCKET', values.bucket ?? env['R2_BUCKET']),
    credentials: { accessKeyId: read('R2_ACCESS_KEY_ID'), secretAccessKey: read('R2_SECRET_ACCESS_KEY') },
  };
  const files = filesFor(path, key);
  if (files.length === 0) throw new Error(`${path} has no files`);
  const wrong: string[] = [];
  for (const { file } of files) {
    const reason = await wrongWith(file);
    if (reason) wrong.push(`  - ${file} ${reason}`);
  }
  if (wrong.length > 0) throw new Error(`nothing was uploaded:\n${wrong.join('\n')}`);
  for (const entry of files) {
    console.log(`${bucket.name}/${entry.key}  ${megabytes(statSync(entry.file).size)}`);
    await put(entry.file, entry.key, bucket, values['cache-control']);
  }
}
