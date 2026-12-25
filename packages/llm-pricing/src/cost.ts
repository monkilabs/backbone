import { MODELS, type Billed, type ModelPrices, type Price, type Provider, type Rate } from './models.js';

/** Which price is meant. The provider is who bills the call: the same model can cost more through another. */
export interface PricedModel {
  provider: Provider;
  /** The id the call was made with, or the one its answer carries. */
  model: string;
  /** For an image model priced by quality, the quality. */
  variant?: string | undefined;
}

/** What one call used. A number that is null or missing was not reported, and is left out. */
export type Usage = Partial<Record<Billed, number | null | undefined>>;

export type PriceProblem =
  /** This provider has no such model here. */
  | 'unknown-model'
  /** The model has a price per variant, and not for this one, or none was given. */
  | 'unknown-variant'
  /** `at` is no date, or a day before the model's first price. */
  | 'no-price-then';

export type CostProblem =
  | PriceProblem
  /** The call used something the price has no rate for, such as a cache the vendor's page says nothing of. */
  | 'no-rate'
  /** Nothing was reported, or a number that is not one. */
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

/** The price in force at a moment, given as a Date or in milliseconds. */
export function priceAt(wanted: PricedModel, at: Date | number): PriceAnswer {
  const entry = findModel(wanted);
  if (!entry) {
    const variants = MODELS.filter((other) => isCalled(other, wanted)).map((other) => other.variant ?? 'none');
    if (variants.length > 0) return problem('unknown-variant', `${nameOf(wanted)}: the variants with a price are ${variants.join(', ')}`);
    return problem('unknown-model', `${nameOf(wanted)} has no price`);
  }
  const time = Number(at);
  if (Number.isNaN(time)) return problem('no-price-then', `${nameOf(wanted)}: the moment is no date`);
  const price = entry.prices.filter(({ from }) => from === null || Date.parse(`${from}T00:00:00Z`) <= time).at(-1);
  return price ? { ok: true, price } : problem('no-price-then', `${nameOf(wanted)} has no price before ${entry.prices[0]?.from}`);
}

const NANO = 1_000_000_000;

const PROMPT: ReadonlySet<string> = new Set<Billed>(['input', 'cachedInput', 'cacheWrite5m', 'cacheWrite30m', 'cacheWrite1h', 'cacheWrite12h']);

/** An amount in millionths, as seconds come with a fraction. */
const PARTS = 1_000_000;
const partsOf = (amount: number): bigint => (Number.isInteger(amount) ? BigInt(amount) * BigInt(PARTS) : BigInt(Math.round(amount * PARTS)));

/**
 * What one call cost, at the price of the moment it was made.
 *
 * Ask call by call: where a long prompt costs more, the tokens of a whole month
 * read as one very long prompt. And ask with the call's own time, not today's.
 *
 * Never throws, and never answers 0 for what it does not know.
 */
export function costOf(call: PricedModel & { at: Date | number; usage: Usage | null | undefined }): CostAnswer {
  const answer = priceAt(call, call.at);
  if (!answer.ok) return answer;
  const { price } = answer;

  const used: [string, number][] = [];
  for (const [billed, amount] of Object.entries(call.usage ?? {})) {
    if (amount === null || amount === undefined) continue;
    if (!Number.isFinite(amount) || amount < 0) return problem('invalid-usage', `${nameOf(call)}: ${billed} is ${amount}`);
    used.push([billed, amount]);
  }
  if (used.length === 0) return problem('invalid-usage', `${nameOf(call)}: no usage was reported`);

  const prompt = used.reduce((sum, [billed, amount]) => (PROMPT.has(billed) ? sum + amount : sum), 0);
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
  return { ok: true, nanoUsd: Number((2n * numerator + denominator) / (2n * denominator)), price };
}

/** Dollars, for showing. Add up `nanoUsd` first: dollars with a fraction drift. */
export const toUsd = (nanoUsd: number): number => nanoUsd / NANO;

/** Cents, with their fraction, for showing. Add up `nanoUsd` first. */
export const toCents = (nanoUsd: number): number => nanoUsd / (NANO / 100);
