import { MODELS, type Billed, type ModelPrices, type Price, type Provider, type Rate } from './models.js';

/** Which price is meant. The provider is who bills the call: the same model can cost more through another. */
export interface PricedModel {
  provider: Provider;
  /** The id the call was made with, or the one its answer carries. */
  model: string;
  /** For an image model priced by quality, the quality. */
  variant?: string | undefined;
}

/**
 * What one call used. Everything the price has a rate for has to be here, a 0
 * included. Only the cache may be left out or null, which is how vendors say
 * that a call did not use it.
 */
export type Usage = Partial<Record<Billed, number | null>>;

export type PriceProblem =
  /** This provider has no such model here. */
  | 'unknown-model'
  /** The model has a price per variant, and not for this one, or none was given. */
  | 'unknown-variant'
  /** `at` is no date, or one so far off that it must be in another unit than milliseconds. */
  | 'invalid-time'
  /** `at` is before the model's first price. */
  | 'no-price-then';

export type CostProblem =
  | PriceProblem
  /** The call used something the price has no rate for, such as a cache that the vendor's billing table does not list. */
  | 'no-rate'
  /** Something the price has a rate for was not reported, or a number is not one. */
  | 'invalid-usage';

export interface Problem<Reason> {
  ok: false;
  reason: Reason;
  /** For a log. */
  detail: string;
}

export type PriceAnswer = { ok: true; price: Price } | Problem<PriceProblem>;

export type CostAnswer =
  | {
      ok: true;
      /** The cost in billionths of a dollar, a whole number: these add up without drift. */
      nanoUsd: number;
      price: Price;
    }
  | Problem<CostProblem>;

const problem = <Reason>(reason: Reason, detail: string): Problem<Reason> => ({ ok: false, reason, detail });

const nameOf = ({ provider, model, variant }: PricedModel): string => `${provider} ${model}${variant === undefined ? '' : ` (${variant})`}`;

const isCalled = (entry: ModelPrices, { provider, model }: PricedModel): boolean =>
  entry.provider === provider && (entry.model === model || (entry.aliases?.includes(model) ?? false));

/** The model's entry with all its prices, the past and the announced ones, or undefined. */
export function findModel(wanted: PricedModel): ModelPrices | undefined {
  return MODELS.find((entry) => isCalled(entry, wanted) && entry.variant === wanted.variant);
}

// None of these vendors sold a model before 2020. A time in seconds reads as
// January 1970, one in microseconds as a year past 50,000, and null as 1970.
const EARLIEST = Date.UTC(2020, 0, 1);
const LATEST = Date.UTC(2100, 0, 1);

/** The price in force at a moment, given as a Date or in milliseconds. */
export function priceAt(wanted: PricedModel, at: Date | number): PriceAnswer {
  const entry = findModel(wanted);
  if (!entry) {
    const variants = MODELS.filter((other) => isCalled(other, wanted)).map((other) => other.variant ?? 'none');
    if (variants.length > 0) return problem('unknown-variant', `${nameOf(wanted)}: the variants with a price are ${variants.join(', ')}`);
    return problem('unknown-model', `${nameOf(wanted)} has no price`);
  }
  const isTime = typeof at === 'number' || Object.prototype.toString.call(at) === '[object Date]';
  const time = isTime ? Number(at) : Number.NaN;
  if (!(time >= EARLIEST && time < LATEST)) {
    return problem('invalid-time', `${nameOf(wanted)}: at is ${isTime ? time : typeof at}, and has to be a Date or milliseconds between 2020 and 2100`);
  }
  const price = entry.prices.filter(({ from }) => from === null || Date.parse(`${from}T00:00:00Z`) <= time).at(-1);
  return price ? { ok: true, price } : problem('no-price-then', `${nameOf(wanted)} has no price before ${entry.prices[0]?.from}`);
}

const NANO = 1_000_000_000;

const CACHE: ReadonlySet<string> = new Set<Billed>(['cachedInput', 'cacheWrite5m', 'cacheWrite30m', 'cacheWrite1h', 'cacheWrite12h']);

/** An amount in millionths, as seconds come with a fraction. */
const PARTS = 1_000_000;
const partsOf = (amount: number): bigint => (Number.isInteger(amount) ? BigInt(amount) * BigInt(PARTS) : BigInt(Math.round(amount * PARTS)));

/**
 * What one call cost, at the price of the moment it was made.
 *
 * Ask call by call: where a long prompt costs more, the tokens of a whole month
 * read as one very long prompt. And ask with the call's own time, not today's.
 *
 * Never throws. What it was not told is a problem with a reason, and never a
 * cheaper answer: see `Usage` for the one thing that may be left out.
 */
export function costOf(call: PricedModel & { at: Date | number; usage: Usage | null | undefined }): CostAnswer {
  const answer = priceAt(call, call.at);
  if (!answer.ok) return answer;
  const { price } = answer;

  const used: [string, number][] = [];
  for (const [billed, amount] of Object.entries(call.usage ?? {})) {
    if (amount === null) continue;
    if (!Number.isFinite(amount) || amount < 0) return problem('invalid-usage', `${nameOf(call)}: ${billed} is ${amount}`);
    used.push([billed, amount]);
  }

  const prompt = used.reduce((sum, [billed, amount]) => (billed === 'input' || CACHE.has(billed) ? sum + amount : sum), 0);
  const { longPrompt } = price;
  const rates = new Map<string, Rate>(Object.entries(longPrompt && prompt > longPrompt.over ? longPrompt.rates : price.rates));

  // One fraction of whole numbers, so nothing is rounded before the end.
  let numerator = 0n;
  let denominator = 1n;
  for (const [billed, amount] of used) {
    const rate = rates.get(billed);
    if (!rate) {
      if (amount === 0) continue;
      return problem('no-rate', `${nameOf(call)} has no rate for ${billed}`);
    }
    const per = BigInt(rate.per) * BigInt(PARTS);
    numerator = numerator * per + partsOf(amount) * BigInt(Math.round(rate.usd * NANO)) * denominator;
    denominator *= per;
  }
  const missing = [...rates.keys()].filter((billed) => !CACHE.has(billed) && !used.some(([reported]) => reported === billed));
  if (missing.length > 0) return problem('invalid-usage', `${nameOf(call)}: ${missing.join(' and ')} not reported`);
  return { ok: true, nanoUsd: Number((2n * numerator + denominator) / (2n * denominator)), price };
}

/** Dollars, for showing. Add up `nanoUsd` first: dollars with a fraction drift. */
export const toUsd = (nanoUsd: number): number => nanoUsd / NANO;

/** Cents, with their fraction, for showing. Add up `nanoUsd` first. */
export const toCents = (nanoUsd: number): number => nanoUsd / (NANO / 100);
