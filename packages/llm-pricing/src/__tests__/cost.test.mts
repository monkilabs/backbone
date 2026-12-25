import { describe, expect, it } from 'vitest';
import { costOf, priceAt, toCents, toUsd, type CostAnswer, type PricedModel, type Usage } from '../index.js';

const NOW = Date.UTC(2026, 11, 25);

const cost = (model: PricedModel, usage: Usage, at = NOW): CostAnswer => costOf({ ...model, usage, at });
/** In dollars, or the test fails with the reason. */
const usd = (model: PricedModel, usage: Usage, at = NOW): number => {
  const answer = cost(model, usage, at);
  if (!answer.ok) throw new Error(`${answer.reason}: ${answer.detail}`);
  return toUsd(answer.nanoUsd);
};

const anthropic = (model: string): PricedModel => ({ provider: 'anthropic', model });
const openai = (model: string): PricedModel => ({ provider: 'openai', model });
const replicate = (model: string, variant?: string): PricedModel => ({ provider: 'replicate', model, variant });
const TTS: PricedModel = { provider: 'google', model: 'gemini-3.8-flash-tts' };
const HAIKU = anthropic('claude-haiku-5-5');

// What each vendor's page itself works out from its prices, read on 25 December 2026.
describe("the vendors' own examples", () => {
  it('Anthropic: an hour of coding on Claude Opus 5.6, without and with a cache', () => {
    const opus = anthropic('claude-opus-5-6');
    expect(usd(opus, { input: 50_000, output: 0 })).toBe(0.2);
    expect(usd(opus, { input: 0, output: 15_000 })).toBe(0.3);
    // $0.04 + $0.008 + $0.30
    expect(usd(opus, { input: 10_000, cachedInput: 40_000, output: 15_000 })).toBe(0.348);
  });

  it('Google: 10 seconds of audio, at the 25 tokens a second it counts with', () => {
    expect(usd(TTS, { input: 0, output: 250 })).toBe(0.00225);
    expect(usd(TTS, { input: 0, output: 250 }, Date.UTC(2027, 0, 1))).toBe(0.0045);
  });

  it.each<[string, PricedModel, Usage, number]>([
    ['1,000,000 tokens for $1', replicate('openai/gpt-5.6-luna'), { input: 1_000_000, output: 0 }, 1],
    ['around 166,666 tokens for $1', replicate('openai/gpt-5.6-luna'), { input: 0, output: 166_666 }, 0.999996],
    ['500,000 tokens for $1', replicate('openai/gpt-4.1'), { input: 500_000, output: 0 }, 1],
    ['125,000 tokens for $1', replicate('openai/gpt-4.1'), { input: 0, output: 125_000 }, 1],
    ['2,500,000 tokens for $1', replicate('openai/gpt-4.1-mini'), { input: 2_500_000, output: 0 }, 1],
    ['625,000 tokens for $1', replicate('openai/gpt-4.1-mini'), { input: 0, output: 625_000 }, 1],
    ['around 83 images for $1', replicate('openai/gpt-image-2', 'low'), { images: 83 }, 0.996],
    ['around 21 images for $1', replicate('openai/gpt-image-2', 'medium'), { images: 21 }, 0.987],
    ['around 78 images for $10', replicate('openai/gpt-image-2', 'high'), { images: 78 }, 9.984],
    ['40 images for $10', replicate('openai/gpt-image-2.5-flare', 'xhigh'), { images: 40 }, 10],
    ['20 images for $10', replicate('openai/gpt-image-2.5-flare', 'max'), { images: 20 }, 10],
    ['20,000 characters for $1', replicate('elevenlabs/flash-v2.5'), { characters: 20_000 }, 1],
    ['10,000 characters for $1', replicate('elevenlabs/v3'), { characters: 10_000 }, 1],
    ['around 12 files for $1', replicate('google/lyria-3-pro'), { audioFiles: 12 }, 0.96],
  ])('Replicate: %s', (_what, model, usage, expected) => {
    expect(usd(model, usage)).toBe(expected);
  });
});

describe('the price of the day', () => {
  const NEW_YEAR = Date.UTC(2027, 0, 1);

  it('changes at 00:00 UTC of its first day, and the old one stays for the days before', () => {
    expect(usd(TTS, { input: 0, output: 1_000_000 }, NEW_YEAR - 1)).toBe(9);
    expect(usd(TTS, { input: 0, output: 1_000_000 }, NEW_YEAR)).toBe(18);
    expect(usd(TTS, { input: 0, output: 1_000_000 }, Date.UTC(2030, 0, 1))).toBe(18);
    expect(usd(TTS, { input: 0, output: 1_000_000 }, Date.UTC(2026, 5, 1))).toBe(9);
  });

  it('takes a Date as well, and says which price it used', () => {
    expect(priceAt(TTS, new Date(NEW_YEAR))).toMatchObject({ ok: true, price: { from: '2027-01-01' } });
    expect(cost(TTS, { input: 1, output: 0 }, NEW_YEAR)).toMatchObject({ ok: true, price: { from: '2027-01-01' } });
  });

  it.each<[string, unknown, string]>([
    ['a date that is none', new Date('soon'), 'NaN'],
    ['NaN', Number.NaN, 'NaN'],
    ['null, as a row without a time has', null, 'object'],
    ['undefined', undefined, 'undefined'],
    ['a text', '2026-12-25', 'string'],
    ['milliseconds as a text', String(NOW), 'string'],
    ['an empty text', '', 'string'],
    ['seconds', NOW / 1_000, '1798156800'],
    ['microseconds', NOW * 1_000, '1798156800000000'],
    ['a day before any of these models', new Date('2019-12-31T23:59:59Z'), '1577836799000'],
  ])('refuses %s, which would get the first or the last price', (_what, at, shown) => {
    const refusal = { ok: false, reason: 'invalid-time', detail: `google gemini-3.8-flash-tts: at is ${shown}, and has to be a Date or milliseconds between 2020 and 2100` };
    expect(priceAt(TTS, at as Date)).toEqual(refusal);
    expect(costOf({ ...TTS, at: at as Date, usage: { input: 1, output: 1 } })).toEqual(refusal);
  });

  it('takes the first day of 2020', () => {
    expect(priceAt(TTS, new Date('2020-01-01T00:00:00Z'))).toMatchObject({ ok: true, price: { from: null } });
  });
});

describe('a long prompt', () => {
  it('costs more past the limit, for every token of the call', () => {
    expect(usd(HAIKU, { input: 100_000, output: 1_000 })).toBe(0.0105);
    // 100,001 at $0.50 a million, and 1,000 at $2.50
    expect(usd(HAIKU, { input: 100_001, output: 1_000 })).toBe(0.0525005);
    expect(usd(openai('gpt-6-luna'), { input: 272_000, output: 1_000 })).toBe(0.0277);
    expect(usd(openai('gpt-6-luna'), { input: 272_001, output: 1_000 })).toBe(0.0551502);
  });

  it('counts what came from the cache and what was written to it, and not the answer', () => {
    const half = { input: 1, cachedInput: 50_000 };
    expect(usd(HAIKU, { ...half, cacheWrite5m: 49_999, output: 100_000 })).toBe(0.056749975);
    expect(usd(HAIKU, { ...half, cacheWrite5m: 50_000, output: 0 })).toBe(0.0337505);
    expect(usd(HAIKU, { ...half, cacheWrite1h: 50_000, output: 0 })).toBe(0.0525005);
  });
});

describe('what it does not know', () => {
  it.each<[string, PricedModel, Usage | null | undefined, string]>([
    ['a model without a price', openai('gpt-99'), { input: 1 }, 'unknown-model'],
    ['a model without a price, and no usage either', openai('gpt-99'), { input: 0 }, 'unknown-model'],
    ['a model another vendor bills', openai('openai/gpt-5.6-luna'), { input: 1 }, 'unknown-model'],
    ['a quality without a price', replicate('openai/gpt-image-2', 'max'), { images: 1 }, 'unknown-variant'],
    ['an image without its quality', replicate('openai/gpt-image-2'), { images: 1 }, 'unknown-variant'],
    ['a variant of a model that has none', replicate('elevenlabs/v3', 'low'), { characters: 1 }, 'unknown-variant'],
    ['tokens from a cache the price has no rate for', replicate('openai/gpt-5.6-luna'), { input: 1, cachedInput: 1, output: 1 }, 'no-rate'],
    ['images of a text model', HAIKU, { images: 1 }, 'no-rate'],
    ['no usage', HAIKU, undefined, 'invalid-usage'],
    ['null for the usage', HAIKU, null, 'invalid-usage'],
    ['a usage with nothing in it', HAIKU, {}, 'invalid-usage'],
    ['no answer reported', HAIKU, { input: 1_000 }, 'invalid-usage'],
    ['null for the answer', HAIKU, { input: 0, output: null }, 'invalid-usage'],
    ['a field that is not there', HAIKU, { input: 1_000, output: undefined }, 'invalid-usage'],
    ['a field of the cache that is not there', HAIKU, { input: 1_000, cachedInput: undefined, output: 1 }, 'invalid-usage'],
    ['no prompt reported', HAIKU, { cachedInput: 1_000, output: 1 }, 'invalid-usage'],
    ['no pictures reported', replicate('openai/gpt-image-2', 'low'), { images: null }, 'invalid-usage'],
    ['a sum with something missing in it', HAIKU, { input: Number.NaN, output: 1 }, 'invalid-usage'],
    ['more from the cache than there was', HAIKU, { input: -1, output: 1 }, 'invalid-usage'],
    ['an endless number', HAIKU, { input: Number.POSITIVE_INFINITY, output: 1 }, 'invalid-usage'],
  ])('says so, and never 0: %s', (_what, model, usage, reason) => {
    expect(costOf({ ...model, usage, at: NOW })).toEqual({ ok: false, reason, detail: expect.stringContaining(model.model) });
  });

  it('says what was not reported', () => {
    expect(cost(HAIKU, { cachedInput: 1 })).toMatchObject({ detail: 'anthropic claude-haiku-5-5: input and output not reported' });
  });

  it('takes a cache that is left out or null as not used', () => {
    const answer = cost(HAIKU, { input: 1_000, output: 10 });
    expect(answer).toMatchObject({ ok: true, nanoUsd: 105_000 });
    expect(cost(HAIKU, { input: 1_000, cachedInput: null, cacheWrite5m: null, output: 10 })).toEqual(answer);
  });

  it('does not take a name every object has for a rate', () => {
    expect(cost(HAIKU, { constructor: 1 } as unknown as Usage)).toMatchObject({ ok: false, reason: 'no-rate' });
  });

  it('answers 0 for a call that used 0, and lets a 0 pass where there is no rate', () => {
    expect(cost(HAIKU, { input: 0, output: 0 })).toMatchObject({ ok: true, nanoUsd: 0 });
    expect(usd(replicate('openai/gpt-5.6-luna'), { input: 1_000_000, cachedInput: 0, output: 0 })).toBe(1);
  });

  it('names the variants that have a price', () => {
    expect(cost(replicate('openai/gpt-image-2', 'max'), { images: 1 })).toMatchObject({ detail: expect.stringContaining('auto, low, medium, high') });
  });
});

describe('adding up', () => {
  /** The same numbers every run. */
  function* random(seed: number): Generator<number, never> {
    for (;;) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      yield seed / 2 ** 32;
    }
  }

  it('gives a month of calls the cost of their tokens together, to the last digit', () => {
    const numbers = random(7);
    const upTo = (limit: number): number => Math.floor(numbers.next().value * limit);
    let sum = 0;
    let dollars = 0;
    const total = { input: 0, cachedInput: 0, output: 0 };
    for (let i = 0; i < 100_000; i++) {
      const usage = { input: upTo(9_000), cachedInput: upTo(9_000), output: upTo(2_000) };
      const answer = cost(openai('gpt-4o-mini'), usage);
      if (!answer.ok) throw new Error(answer.detail);
      sum += answer.nanoUsd;
      dollars += toUsd(answer.nanoUsd);
      total.input += usage.input;
      total.cachedInput += usage.cachedInput;
      total.output += usage.output;
    }
    // $0.15, $0.075 and $0.60 a million are 150, 75 and 600 billionths a token.
    const exact = total.input * 150 + total.cachedInput * 75 + total.output * 600;
    expect(sum).toBe(exact);
    // The drift this is for.
    expect(dollars).not.toBe(toUsd(exact));
  });

  it('rounds a part of a second once, to the nearest billionth of a dollar', () => {
    const whisper = replicate('thomasmol/whisper-diarization');
    expect(cost(whisper, { computeSeconds: 1 })).toMatchObject({ nanoUsd: 975_000 });
    expect(cost(whisper, { computeSeconds: 7.123456 })).toMatchObject({ nanoUsd: 6_945_370 }); // 6945369.6
    expect(cost(whisper, { computeSeconds: 0.1 + 0.2 })).toMatchObject({ nanoUsd: 292_500 });
  });

  it('is exact past what a number holds, where the parts of the sum do not fit one', () => {
    expect(cost(anthropic('claude-opus-5-6'), { input: 1_000_000_001, output: 1 })).toMatchObject({ nanoUsd: 4_000_000_024_000 });
  });

  it('shows dollars and cents', () => {
    expect([toUsd(348_000_000), toCents(348_000_000), toCents(975_000)]).toEqual([0.348, 34.8, 0.0975]);
  });
});
