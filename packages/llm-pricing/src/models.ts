export type Provider = 'anthropic' | 'google' | 'openai' | 'replicate';

/**
 * What vendors count. A price has a rate for some of these, and the usage of a
 * call is told in the same names. Each token of a call is in one of them only:
 * `input` is what neither came from the vendor's cache nor was written to it.
 */
export type Billed =
  | 'input'
  | 'cachedInput'
  /** Written to the cache, by how long it is kept there. */
  | 'cacheWrite5m'
  | 'cacheWrite30m'
  | 'cacheWrite1h'
  | 'cacheWrite12h'
  | 'output'
  /** Of the text a speech model is sent. */
  | 'characters'
  /** Pictures made. */
  | 'images'
  /** Audio files made. */
  | 'audioFiles'
  /** Seconds the vendor's machine ran, for a model billed by time. */
  | 'computeSeconds';

/** `usd` dollars for every `per` of what is billed, as the vendor's page says it. */
export interface Rate {
  usd: number;
  per: number;
}

export type Rates = Readonly<Partial<Record<Billed, Rate>>>;

export interface Price {
  /**
   * The first day of this price, as `2027-01-01`. It counts from 00:00 UTC,
   * which is our reading where the vendor names no time zone. Null in a model's
   * first price: the vendor does not say since when it holds, so it is taken
   * for every earlier day.
   */
  from: string | null;
  /** The page it was read on. */
  source: string;
  /** The day somebody read it there. */
  checked: string;
  note?: string;
  rates: Rates;
  /** Where a long prompt costs more: past `over` tokens these are the rates of the whole call. */
  longPrompt?: { over: number; rates: Rates };
}

export interface ModelPrices {
  provider: Provider;
  /** The id the vendor's API takes. */
  model: string;
  /** Other ids of the same model, such as a dated one an answer carries. */
  aliases?: readonly string[];
  /** What else sets the price at this vendor: the quality, for an image model. */
  variant?: string;
  /** Oldest first. A new price is added after the others, and no old one goes. */
  prices: readonly Price[];
}

const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/pricing';
const OPENAI = 'https://developers.openai.com/api/docs/pricing';
const GOOGLE = 'https://aistudio.google.com/docs/pricing';

const perMillion = (usd: number): Rate => ({ usd, per: 1_000_000 });
const perThousand = (usd: number): Rate => ({ usd, per: 1_000 });
const each = (usd: number): Rate => ({ usd, per: 1 });

/** One entry per quality, for the image models Replicate bills by the picture at a price per quality. */
const imagesByQuality = (model: string, prices: { from: string | null; checked: string; usd: Record<string, number> }[]): ModelPrices[] =>
  Object.keys(prices[0]!.usd).map((variant) => ({
    provider: 'replicate',
    model,
    variant,
    prices: prices.map(({ from, checked, usd }) => ({
      from,
      source: `https://replicate.com/${model}`,
      checked,
      rates: { images: each(usd[variant]!) },
    })),
  }));

/**
 * The standard prices, without the discounts of a batch or the premium of a
 * fast mode or a region. README.md says how a price is changed or a model added.
 */
export const MODELS: readonly ModelPrices[] = [
  {
    provider: 'anthropic',
    model: 'claude-opus-5-6',
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(4),
          cachedInput: perMillion(0.2),
          cacheWrite5m: perMillion(5),
          cacheWrite1h: perMillion(8),
          output: perMillion(20),
        },
      },
    ],
  },
  {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(4),
          cachedInput: perMillion(0.2),
          cacheWrite5m: perMillion(5),
          cacheWrite1h: perMillion(8),
          output: perMillion(20),
        },
      },
    ],
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-5-6',
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(2),
          cachedInput: perMillion(0.1),
          cacheWrite5m: perMillion(2.5),
          cacheWrite1h: perMillion(4),
          output: perMillion(10),
        },
      },
    ],
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(2),
          cachedInput: perMillion(0.1),
          cacheWrite5m: perMillion(2.5),
          cacheWrite1h: perMillion(4),
          output: perMillion(10),
        },
      },
    ],
  },
  {
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(0.1),
          cachedInput: perMillion(0.01),
          cacheWrite5m: perMillion(0.125),
          cacheWrite1h: perMillion(0.2),
          output: perMillion(0.5),
        },
        longPrompt: {
          over: 100_000,
          rates: {
            input: perMillion(0.5),
            cachedInput: perMillion(0.05),
            cacheWrite5m: perMillion(0.625),
            cacheWrite1h: perMillion(1),
            output: perMillion(2.5),
          },
        },
      },
    ],
  },
  {
    provider: 'anthropic',
    model: 'claude-haiku-4-5-20251001',
    aliases: ['claude-haiku-4-5'],
    prices: [
      {
        from: null,
        source: ANTHROPIC,
        checked: '2026-12-25',
        rates: {
          input: perMillion(1),
          cachedInput: perMillion(0.1),
          cacheWrite5m: perMillion(1.25),
          cacheWrite1h: perMillion(2),
          output: perMillion(5),
        },
      },
    ],
  },

  {
    provider: 'openai',
    model: 'gpt-6-luna',
    prices: [
      {
        from: null,
        source: OPENAI,
        checked: '2026-12-25',
        rates: {
          input: perMillion(0.1),
          cachedInput: perMillion(0.01),
          cacheWrite30m: perMillion(0.125),
          cacheWrite12h: perMillion(0.25),
          output: perMillion(0.5),
        },
        longPrompt: {
          over: 272_000,
          rates: {
            input: perMillion(0.2),
            cachedInput: perMillion(0.02),
            cacheWrite30m: perMillion(0.25),
            cacheWrite12h: perMillion(0.5),
            output: perMillion(0.75),
          },
        },
      },
    ],
  },
  {
    provider: 'openai',
    model: 'gpt-4.1',
    aliases: ['gpt-4.1-2025-04-14'],
    prices: [
      {
        from: null,
        source: OPENAI,
        checked: '2026-12-25',
        rates: { input: perMillion(2), cachedInput: perMillion(0.5), output: perMillion(8) },
      },
    ],
  },
  {
    provider: 'openai',
    model: 'gpt-4.1-mini',
    aliases: ['gpt-4.1-mini-2025-04-14'],
    prices: [
      {
        from: null,
        source: OPENAI,
        checked: '2026-12-25',
        rates: { input: perMillion(0.4), cachedInput: perMillion(0.1), output: perMillion(1.6) },
      },
    ],
  },
  {
    provider: 'openai',
    model: 'gpt-4.1-nano',
    aliases: ['gpt-4.1-nano-2025-04-14'],
    prices: [
      {
        from: null,
        source: 'https://developers.openai.com/api/docs/models/gpt-4.1-nano',
        checked: '2026-12-25',
        note: 'Shut down, so the pricing page no longer has it. The price is on the page of the model.',
        rates: { input: perMillion(0.1), cachedInput: perMillion(0.025), output: perMillion(0.4) },
      },
    ],
  },
  {
    provider: 'openai',
    model: 'gpt-4o',
    // Not gpt-4o-2024-05-13: its price is not on the page.
    aliases: ['gpt-4o-2024-08-06', 'gpt-4o-2024-11-20'],
    prices: [
      {
        from: null,
        source: OPENAI,
        checked: '2026-12-25',
        rates: { input: perMillion(2.5), cachedInput: perMillion(1.25), output: perMillion(10) },
      },
    ],
  },
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    aliases: ['gpt-4o-mini-2024-07-18'],
    prices: [
      {
        from: null,
        source: OPENAI,
        checked: '2026-12-25',
        rates: { input: perMillion(0.15), cachedInput: perMillion(0.075), output: perMillion(0.6) },
      },
    ],
  },

  {
    provider: 'google',
    model: 'gemini-3.8-flash-tts',
    prices: [
      {
        from: null,
        source: GOOGLE,
        checked: '2026-12-25',
        note: 'Text in, audio out. The page: "through December 31, 2026".',
        rates: { input: perMillion(0.5), output: perMillion(9) },
      },
      {
        from: '2027-01-01',
        source: GOOGLE,
        checked: '2026-12-25',
        note: 'The page: "starting January 1, 2027". It names no time zone: 00:00 UTC is our reading.',
        rates: { input: perMillion(1), output: perMillion(18) },
      },
    ],
  },

  {
    provider: 'replicate',
    model: 'openai/gpt-5.6-luna',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/openai/gpt-5.6-luna',
        checked: '2026-12-25',
        note: 'The description on the page also says "Cached input $0.10". The billing table lists input and output only, so there is no rate for it here.',
        rates: { input: perMillion(1), output: perMillion(6) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'openai/gpt-4.1',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/openai/gpt-4.1',
        checked: '2026-12-25',
        rates: { input: perMillion(2), output: perMillion(8) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'openai/gpt-4.1-mini',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/openai/gpt-4.1-mini',
        checked: '2026-12-25',
        rates: { input: perMillion(0.4), output: perMillion(1.6) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'openai/gpt-5-nano',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/openai/gpt-5-nano',
        checked: '2026-11-13',
        note: 'The page is gone (404 on 2026-12-25). This is what it said when it was last read.',
        rates: { input: perMillion(0.05), output: perMillion(0.4) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'google/gemini-3-flash',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/google/gemini-3-flash',
        checked: '2026-10-21',
        note: 'The page is gone (404 on 2026-12-25). This is what it said when it was last read.',
        rates: { input: perMillion(0.5), output: perMillion(3) },
      },
    ],
  },
  ...imagesByQuality('openai/gpt-image-2', [
    { from: null, checked: '2026-12-25', usd: { auto: 0.128, low: 0.012, medium: 0.047, high: 0.128 } },
  ]),
  ...imagesByQuality('openai/gpt-image-2.5-flare', [
    { from: null, checked: '2026-12-25', usd: { auto: 0.25, low: 0.012, medium: 0.047, high: 0.128, xhigh: 0.25, max: 0.5 } },
  ]),
  {
    provider: 'replicate',
    model: 'elevenlabs/flash-v2.5',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/elevenlabs/flash-v2.5',
        checked: '2026-12-25',
        rates: { characters: perThousand(0.05) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'elevenlabs/v3',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/elevenlabs/v3',
        checked: '2026-12-25',
        rates: { characters: perThousand(0.1) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'thomasmol/whisper-diarization',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/thomasmol/whisper-diarization',
        checked: '2026-12-25',
        note: 'On an Nvidia L40S.',
        rates: { computeSeconds: each(0.000975) },
      },
    ],
  },
  {
    provider: 'replicate',
    model: 'google/lyria-3-pro',
    prices: [
      {
        from: null,
        source: 'https://replicate.com/google/lyria-3-pro',
        checked: '2026-12-25',
        rates: { audioFiles: each(0.08) },
      },
    ],
  },
];
