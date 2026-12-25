import type { StripePrice } from './objects.js';

/** A price of the app, as the stand-in's own Dashboard has it. */
export interface PriceOption {
  /** What the app is configured with. `price_<lookupKey>` by default. */
  id?: string;
  lookupKey?: string;
  /** In the currency's smallest unit. The first currency is the price's own, the others are its `currency_options`. */
  amounts: Record<string, number>;
  /** Left out for a one-time price. */
  interval?: 'day' | 'week' | 'month' | 'year';
  /** 3 with `month` bills every quarter. */
  intervalCount?: number;
  /** False for one taken off sale. */
  active?: boolean;
}

const KEYS = ['id', 'lookupKey', 'amounts', 'interval', 'intervalCount', 'active'];
const INTERVALS = ['day', 'week', 'month', 'year'];

/** Reads the prices, which can come from a file somebody wrote by hand. */
export function readPrices(options: unknown, created: number): Map<string, StripePrice> {
  if (!Array.isArray(options)) throw new Error('The prices must be a list');
  const prices = new Map<string, StripePrice>();
  for (const [i, option] of (options as PriceOption[]).entries()) {
    const wrong = (what: string): never => {
      throw new Error(`Price ${i + 1}: ${what}`);
    };
    if (typeof option !== 'object' || option === null) wrong('is not an object');
    const unknown = Object.keys(option).filter((key) => !KEYS.includes(key));
    if (unknown.length > 0) wrong(`has no ${unknown.join(', ')}. It has ${KEYS.join(', ')}`);
    const { lookupKey = null, amounts, interval, intervalCount = 1, active = true } = option;
    const id = option.id ?? (lookupKey ? `price_${lookupKey}` : wrong('needs an id or a lookupKey'));
    if (prices.has(id)) wrong(`${id} is there twice`);
    if (lookupKey && [...prices.values()].some((price) => price.lookup_key === lookupKey)) wrong(`the lookupKey ${lookupKey} is there twice`);
    const entries = Object.entries(amounts ?? {});
    if (entries.length === 0) wrong('needs amounts, such as { "eur": 900 }');
    for (const [currency, amount] of entries) {
      if (!/^[a-z]{3}$/.test(currency) || !Number.isInteger(amount) || amount < 1) {
        wrong(`${currency}: ${amount} is not a currency in small letters and a whole number of its smallest unit, from 1`);
      }
    }
    if (interval !== undefined && !INTERVALS.includes(interval)) wrong(`interval must be one of ${INTERVALS.join(', ')}`);
    if (!Number.isInteger(intervalCount) || intervalCount < 1) wrong('intervalCount must be a whole number from 1');
    prices.set(id, {
      id,
      object: 'price',
      active,
      billing_scheme: 'per_unit',
      created,
      currency: entries[0]![0],
      currency_options: Object.fromEntries(entries.map(([currency, unit_amount]) => [currency, { unit_amount }])),
      livemode: false,
      lookup_key: lookupKey,
      metadata: {},
      product: `prod_${id}`,
      recurring: interval ? { interval, interval_count: intervalCount, usage_type: 'licensed', meter: null, trial_period_days: null } : null,
      type: interval ? 'recurring' : 'one_time',
      unit_amount: entries[0]![1],
    });
  }
  return prices;
}

/**
 * The end of a period that starts then, in seconds. A month from 31 January ends
 * on 28 February, and the next one on 31 March: the day is the first period's.
 */
export function periodEnd(
  start: number,
  { interval, interval_count: count }: Pick<NonNullable<StripePrice['recurring']>, 'interval' | 'interval_count'>,
  anchor = start,
): number {
  if (interval === 'day' || interval === 'week') return start + count * (interval === 'week' ? 7 : 1) * 86_400;
  const months = interval === 'year' ? 12 * count : count;
  const end = new Date(start * 1000);
  const day = new Date(anchor * 1000).getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end.getTime() / 1000;
}
