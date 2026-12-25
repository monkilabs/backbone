#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { detach, stopAll } from './detach.js';
import { startEmailSink } from './email/fake.js';
import { startPlainHttp } from './plain-http.js';
import { startRevenueCatFake } from './revenuecat/fake.js';
import type { Fake } from './server.js';
import { startStripeFake } from './stripe/fake.js';
import type { PriceOption } from './stripe/prices.js';
import { startUnleashFake } from './unleash/fake.js';

const USAGE = `Usage: e2e-kit <what> [options]

  email                      Resend's POST /emails. Keeps every email, sends none
  stripe --prices <file>     Stripe's API, for the prices in a JSON file
  revenuecat                 RevenueCat's REST API, for reading a customer
  unleash --on <flag> --off <flag>
                             Unleash's client API. Both can be given again
  plain-http --target <port> Stands before an app, for WebKit on http://localhost
  stop <address>...          Stops what --detach started

  --port <port>  Any free one by default
  --key <key>    The only key or token to accept
  --detach       Starts it in the background, and prints its address once it answers
  --log <file>   With --detach: what it writes goes there. Without it, nowhere

It listens on 127.0.0.1 only.`;

class Misuse extends Error {}

type Values = Record<string, string | boolean | string[] | undefined>;

function port(values: Values, name: string): number | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!/^\d+$/.test(String(value)) || number < 1 || number > 65_535) throw new Misuse(`--${name} ${String(value)} is not a port`);
  return number;
}

function readPrices(file: string): PriceOption[] {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as PriceOption[];
  } catch (error) {
    throw new Misuse(`--prices ${file}: ${(error as Error).message}`);
  }
}

const KEY = { key: { type: 'string' } } as const;

const PROGRAMS: Record<string, { options: ParseArgsOptionsConfig; start: (values: Values, onStop: () => void) => Promise<Fake> }> = {
  email: {
    options: KEY,
    start: (values, onStop) => startEmailSink({ ...common(values), onStop }),
  },
  stripe: {
    options: { ...KEY, prices: { type: 'string' } },
    start(values, onStop) {
      if (!values['prices']) throw new Misuse('stripe needs --prices <file>, a list such as [{ "lookupKey": "basic", "amounts": { "eur": 900 }, "interval": "month" }]');
      return startStripeFake({ ...common(values), prices: readPrices(String(values['prices'])), onStop });
    },
  },
  revenuecat: {
    options: KEY,
    start: (values, onStop) => startRevenueCatFake({ ...common(values), onStop }),
  },
  unleash: {
    options: { ...KEY, on: { type: 'string', multiple: true }, off: { type: 'string', multiple: true } },
    start(values, onStop) {
      const named = (option: string, on: boolean) => ((values[option] ?? []) as string[]).map((flag): [string, boolean] => [flag, on]);
      const flags = [...named('on', true), ...named('off', false)];
      if (flags.length === 0) throw new Misuse('unleash needs a flag, with --on or --off');
      return startUnleashFake({ ...common(values), flags: Object.fromEntries(flags), onStop });
    },
  },
  'plain-http': {
    options: { target: { type: 'string' } },
    start(values) {
      const target = port(values, 'target');
      if (!target) throw new Misuse('plain-http needs --target <port>, where the app listens');
      return startPlainHttp({ ...common(values), target });
    },
  },
};

function common(values: Values): { port?: number; key?: string } {
  const at = port(values, 'port');
  return { ...(at ? { port: at } : {}), ...(values['key'] === undefined ? {} : { key: String(values['key']) }) };
}

async function main([name, ...rest]: string[]): Promise<void> {
  if (name === undefined || name === '--help' || name === '-h') {
    console.log(USAGE);
    if (name === undefined) process.exitCode = 2;
    return;
  }
  if (name === 'stop') {
    if (rest.length === 0) throw new Misuse('stop needs an address');
    // An empty one is a variable of a script whose stand-in never started.
    await stopAll(rest.filter((address) => address !== ''));
    return;
  }
  const program = Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]! : undefined;
  if (!program) throw new Misuse(`there is no ${name}`);

  let values: Values;
  try {
    values = parseArgs({
      args: rest,
      options: { ...program.options, port: { type: 'string' }, detach: { type: 'boolean' }, log: { type: 'string' } },
    }).values as Values;
  } catch (error) {
    throw new Misuse((error as Error).message);
  }
  if (values['detach']) {
    if (name === 'plain-http') throw new Misuse("plain-http cannot be stopped by its address, so start it from Playwright's `webServer`");
    const args = rest.filter((arg) => arg !== '--detach');
    console.log(await detach(__filename, name, args, values['log'] === undefined ? undefined : String(values['log'])));
    return;
  }

  const fake = await program.start(values, () => process.exit(0));
  if (process.env['E2E_KIT_DETACHED'] && process.send) {
    process.send({ url: fake.url });
    process.disconnect();
  } else {
    console.log(`e2e-kit ${name} on ${fake.url}`);
  }
}

main(process.argv.slice(2)).catch((error: Error & { code?: string }) => {
  if (error instanceof Misuse) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  console.error(error.code === 'EADDRINUSE' ? `e2e-kit: something else already listens there (${error.message})` : `e2e-kit: ${error.message}`);
  process.exit(1);
});
