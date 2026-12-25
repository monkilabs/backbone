import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { localUrl, until } from './local.js';

/**
 * Starts the command again in the background and gives its address once it
 * answers. The program itself says so, so an old one on the same port, with what
 * it still remembers, is never taken for the new one.
 */
export async function detach(cli: string, name: string, args: string[], log = path.join(tmpdir(), `e2e-kit-${name}-${process.pid}.log`)): Promise<string> {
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
  const url = localUrl('What to stop', address);
  const { origin } = new URL(url);
  const ready = await fetch(`${origin}/__e2e/ready`)
    .then((response) => (response.ok ? (response.json() as Promise<{ name?: string }>) : undefined))
    .catch(() => undefined);
  if (!ready?.name) throw new Error(`no stand-in of e2e-kit answers on ${origin}`);
  // It can be gone before its answer is out. What counts is below.
  await fetch(`${origin}/__e2e/stop`, { method: 'POST' }).catch(() => undefined);
  await until(
    () =>
      fetch(`${origin}/__e2e/ready`).then(
        () => undefined,
        () => true,
      ),
    10_000,
    () => `${ready.name} on ${origin} did not stop`,
  );
}
