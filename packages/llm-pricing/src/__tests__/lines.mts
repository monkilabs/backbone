import type { ModelPrices } from '../index.js';

/** Every rate as a line to read, in the order of the table: what prices.txt holds. */
export function linesOf(models: readonly ModelPrices[]): string[] {
  return models.flatMap(({ provider, model, variant, prices }) =>
    prices.flatMap(({ from, rates, longPrompt }) => {
      const name = `${provider} ${model}${variant ? ` (${variant})` : ''}, from ${from ?? 'the start'}`;
      const past = longPrompt && `${name}, past ${longPrompt.over.toLocaleString('en-US')} prompt tokens`;
      return [
        ...Object.entries(rates).map(([billed, { usd, per }]) => `${name}: ${billed} $${usd} per ${per.toLocaleString('en-US')}`),
        ...Object.entries(longPrompt?.rates ?? {}).map(([billed, { usd, per }]) => `${past}: ${billed} $${usd} per ${per.toLocaleString('en-US')}`),
      ];
    }),
  );
}
