import { expect, it } from 'vitest';
import { MODELS, findModel, type Provider } from '../index.js';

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

it('finds a model by each of its ids, at the vendor that bills it', () => {
  const haiku = findModel({ provider: 'anthropic', model: 'claude-haiku-4-5' });
  expect(haiku?.model).toBe('claude-haiku-4-5-20251001');
  expect(findModel({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001' })).toBe(haiku);
  expect(findModel({ provider: 'replicate', model: 'claude-haiku-4-5' })).toBeUndefined();
  expect(findModel({ provider: 'openai', model: 'constructor' })).toBeUndefined();
});
