import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MODELS, findModel, type Provider, type Rates } from '../index.js';
import { linesOf } from './lines.mjs';

// The rules of the table. Where a vendor's page works out an example,
// cost.test.mts holds its prices to it.

const PAGES: Record<Provider, string> = {
  anthropic: 'https://platform.claude.com/',
  google: 'https://aistudio.google.com/',
  openai: 'https://developers.openai.com/',
  replicate: 'https://replicate.com/',
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (day: string): boolean => DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);

const entries = MODELS.map((entry) => [`${entry.provider} ${entry.model} ${entry.variant ?? ''}`.trim(), entry] as const);
const prices = entries.flatMap(([name, entry]) => entry.prices.map((price) => [`${name} from ${price.from ?? 'the start'}`, entry, price] as const));

it('has one entry for each id a call can name', () => {
  const ids = MODELS.flatMap(({ provider, model, aliases = [], variant }) => [model, ...aliases].map((id) => `${provider} ${id} ${variant ?? ''}`));
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

it.each(entries)('%s: its prices follow each other, and only the first may have no first day', (_name, { prices }) => {
  expect(prices.length).toBeGreaterThan(0);
  const later = prices.slice(1).map(({ from }) => from);
  expect(later.filter((from) => from === null)).toEqual([]);
  const days = prices.map(({ from }) => from ?? '');
  expect(days).toEqual([...new Set(days)].sort());
});

it.each(prices)('%s: says where and when it was read', (_name, { provider }, { from, source, checked }) => {
  expect(source.startsWith(PAGES[provider])).toBe(true);
  expect(isDay(checked)).toBe(true);
  expect(Date.parse(checked)).toBeLessThanOrEqual(Date.now());
  if (from !== null) expect(isDay(from)).toBe(true);
});

it.each(prices)('%s: has rates that can be counted with exactly', (_name, _entry, { rates, longPrompt }) => {
  expect(Object.keys(rates).length).toBeGreaterThan(0);
  // A long prompt that has no rate for something the short one has is a line forgotten.
  if (longPrompt) expect(Object.keys(longPrompt.rates)).toEqual(Object.keys(rates));
  for (const { usd, per } of [...Object.values(rates), ...Object.values(longPrompt?.rates ?? {})]) {
    expect(usd).toBeGreaterThan(0);
    expect(Number.isSafeInteger(per) && per > 0).toBe(true);
    // Whole billionths of a dollar: a finer price would be rounded before it is used.
    expect(Math.round(usd * 1e9) / 1e9).toBe(usd);
  }
});

// Kept by hand, and no snapshot that `-u` would rewrite: a rate that changes has
// to be changed twice, and the diff says which one it is.
it('has the rates of prices.txt, line for line', () => {
  const written = readFileSync(new URL('prices.txt', import.meta.url), 'utf8').split('\n').filter((line) => line && !line.startsWith('#'));
  expect(linesOf(MODELS)).toEqual(written);
});

describe('a slip of the unit', () => {
  // What one of each costs at least and at most, in dollars. Wide enough for a
  // real price, and narrower than the 1,000 between two units.
  const RANGES: Record<string, readonly [number, number]> = {
    input: [0.01e-6, 40e-6],
    characters: [1e-6, 900e-6],
    images: [0.001, 0.9],
    audioFiles: [0.005, 4],
    computeSeconds: [0.00005, 0.04],
  };
  // What the other tokens cost, in the price of `input`.
  const TIMES_INPUT: Record<string, readonly [number, number]> = {
    cachedInput: [0.01, 1],
    cacheWrite5m: [1, 4],
    cacheWrite30m: [1, 4],
    cacheWrite1h: [1, 4],
    cacheWrite12h: [1, 4],
    output: [1, 100],
  };

  const implausible = (rates: Rates): string[] => {
    const each = Object.fromEntries(Object.entries(rates).map(([billed, { usd, per }]) => [billed, usd / per]));
    return Object.entries(each).flatMap(([billed, price]) => {
      const range = RANGES[billed] ?? TIMES_INPUT[billed];
      const compared = RANGES[billed] ? price : price / each['input']!;
      return range && compared >= range[0] * 0.999 && compared <= range[1] * 1.001 ? [] : [`${billed} costs ${price} dollars each`];
    });
  };
  const scaled = (rates: Rates, by: number, only?: string): Rates =>
    Object.fromEntries(Object.entries(rates).map(([billed, { usd, per }]) => [billed, { usd: only === undefined || only === billed ? usd * by : usd, per }]));

  const tables = prices.flatMap(([name, , { rates, longPrompt }]) => [
    [name, rates] as const,
    ...(longPrompt ? [[`${name}, a long prompt`, longPrompt.rates] as const] : []),
  ]);

  it.each(tables)('%s: is not in the table', (_name, rates) => {
    expect(implausible(rates)).toEqual([]);
  });

  it.each(tables)('%s: would be seen in any one rate, and in all of them at once', (_name, rates) => {
    for (const by of [1_000, 1 / 1_000]) {
      for (const slipped of [undefined, ...Object.keys(rates)]) expect(implausible(scaled(rates, by, slipped)), `${slipped} x ${by}`).not.toEqual([]);
    }
  });
});

it('finds a model by each of its ids, at the vendor that bills it', () => {
  const haiku = findModel({ provider: 'anthropic', model: 'claude-haiku-4-5' });
  expect(haiku?.model).toBe('claude-haiku-4-5-20251001');
  expect(findModel({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001' })).toBe(haiku);
  expect(findModel({ provider: 'replicate', model: 'claude-haiku-4-5' })).toBeUndefined();
  expect(findModel({ provider: 'openai', model: 'constructor' })).toBeUndefined();
});
