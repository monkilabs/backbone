import { spawn } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fetchHere, standInUrl, until } from './local.js';

/**
 * Starts the command again in the background and gives its address once it
 * answers. The program itself says so, so an old one on the same port, with what
 * it still remembers, is never taken for the new one.
 */
export async function detach(cli: string, name: string, args: string[], log?: string): Promise<string> {
  // It needs a file even when nobody asked for one: what it says when it does not start.
  const own = log === undefined ? mkdtempSync(path.join(tmpdir(), 'e2e-kit-')) : undefined;
  const at = log ?? path.join(own!, 'log');
  try {
    return await started(cli, name, args, at);
  } finally {
    if (own) rmSync(own, { recursive: true, force: true });
  }
}

async function started(cli: string, name: string, args: string[], log: string): Promise<string> {
  const file = openSync(log, 'w');
  const child = spawn(process.execPath, [cli, name, ...args], {
    detached: true,
    stdio: ['ignore', file, file, 'ipc'],
    env: { ...process.env, E2E_KIT_DETACHED: '1' },
  });
  closeSync(file);
  const url = await new Promise<string>((resolve, reject) => {
    const failed = (why: string) => reject(new Error(`${name} did not start: ${why}\n${readFileSync(log, 'utf8')}`));
    const late = setTimeout(() => {
      child.kill('SIGKILL');
      failed('no answer within 30 seconds');
    }, 30_000);
    child.once('error', (error) => failed(error.message));
    child.once('exit', (code) => {
      clearTimeout(late);
      failed(`it ended with ${code}`);
    });
    child.once('message', (message: { url: string }) => {
      clearTimeout(late);
      child.removeAllListeners('exit');
      resolve(message.url);
    });
  });
  child.unref();
  return url;
}

/** Stops a stand-in, and comes back once nothing answers there any more. */
export async function stop(address: string): Promise<void> {
  const { origin } = new URL(standInUrl('What to stop', address));
  const ready = await fetchHere(`${origin}/__e2e/ready`)
    .then((response) => (response.ok ? (response.json() as Promise<{ name?: string }>) : undefined))
    .catch(() => undefined);
  if (!ready?.name) throw new Error(`no stand-in of e2e-kit answers on ${origin}`);
  // It can be gone before its answer is out. What counts is below.
  await fetchHere(`${origin}/__e2e/stop`, { method: 'POST' }).catch(() => undefined);
  await until(
    () =>
      fetchHere(`${origin}/__e2e/ready`).then(
        () => undefined,
        () => true,
      ),
    10_000,
    () => `${ready.name} on ${origin} did not stop`,
  );
}

/** Stops them all. One that does not stop must not keep the others running. */
export async function stopAll(addresses: string[]): Promise<void> {
  const failed: string[] = [];
  for (const address of addresses) await stop(address).catch((error: Error) => failed.push(error.message));
  if (failed.length > 0) throw new Error(failed.join('\n'));
}
