# @monkilabs/llm-pricing

What a call to a language, image or speech model costs. The vendors' published
prices are here as data, each with the page it was read on and the day it counts
from. When a vendor changes a price, it changes here, and every app gets it with
an update.

```bash
npm install @monkilabs/llm-pricing
```

```ts
import { costOf } from '@monkilabs/llm-pricing';

const cost = costOf({
  provider: 'openai',
  model: 'gpt-6-luna',
  at: startedAt,
  usage: { input: 1_200, cachedInput: 4_000, output: 350 },
});
if (cost.ok) await save({ nanoUsd: cost.nanoUsd });
else console.error('No cost:', cost.reason, cost.detail);
```

## costOf

It answers `{ ok: true, nanoUsd, price }` or `{ ok: false, reason, detail }`. It
never throws. What it does not know is a reason, not a 0 or a cheaper answer.

| `reason` | What happened |
|----------|---------------|
| `unknown-model` | This provider has no such model here. Add it, below |
| `unknown-variant` | The model has prices per quality, and not for this one, or none was given |
| `no-rate` | The call used something this price has no rate for, such as a cache the vendor's billing table does not list |
| `invalid-usage` | Something the price has a rate for was not reported, or a number is negative or not a number |
| `invalid-time` | `at` is not a date, or is outside 2020 to 2100, as a time in seconds is |
| `no-price-then` | `at` is before the model's first price |

`provider` is who bills the call: the same model can cost five times as much
through another. `model` is the id that vendor's API takes, or a dated id of it.
`variant` is the quality of an image model that is priced by it.

`at` is when the call was made, as a `Date` or in milliseconds. It has no default,
so that last month's usage is not priced with today's price by accident.

### What goes into `usage`

| | Billed for |
|---|---|
| `input` | Prompt tokens that have nothing to do with a cache |
| `cachedInput` | Prompt tokens read from the vendor's cache |
| `cacheWrite5m`, `cacheWrite30m`, `cacheWrite1h`, `cacheWrite12h` | Prompt tokens written to it, by how long it keeps them |
| `output` | Tokens of the answer, reasoning and audio included |
| `characters` | Characters sent to a speech model |
| `images`, `audioFiles` | Files made |
| `computeSeconds` | Seconds of the vendor's machine |

Each token goes into one of them. Vendors count differently: OpenAI's
`input_tokens` has the cached ones in it, Anthropic's does not. The examples below
use the names of OpenAI's Responses API. Its Chat Completions API says
`prompt_tokens`, `prompt_tokens_details` and `completion_tokens` for the same.

Report all that the model is billed for, a 0 included: `{ input: 900 }` for a model
with a rate for `output` is `invalid-usage`, not the price of a call without an
answer. **Only the cache may be left out or null**, and then counts as not used.
`undefined` is refused there too, since it is what a misspelt field gives. Write
`?? 0` where a vendor leaves a field out.

```ts
import type { Usage } from '@monkilabs/llm-pricing';

/** From the `usage` of OpenAI's Responses API, with the usual 30-minute cache. */
function openaiUsage({ input_tokens, input_tokens_details, output_tokens }: OpenAIUsage): Usage {
  const { cached_tokens = 0, cache_write_tokens = 0 } = input_tokens_details ?? {};
  return {
    input: input_tokens - cached_tokens - cache_write_tokens,
    cachedInput: cached_tokens,
    cacheWrite30m: cache_write_tokens,
    output: output_tokens,
  };
}

/** From the `usage` of Anthropic's Messages API, with the usual 5-minute cache. */
function anthropicUsage(usage: AnthropicUsage): Usage {
  return {
    input: usage.input_tokens,
    cachedInput: usage.cache_read_input_tokens,
    cacheWrite5m: usage.cache_creation_input_tokens,
    output: usage.output_tokens,
  };
}
```

Ask for each call on its own. Some models cost more once a prompt is long, and a
day's tokens in one question read as one very long prompt.

## Add up

`nanoUsd` is a whole number of billionths of a dollar. Keep that, add those, and
turn the sum into dollars or cents at the end:

```ts
import { toCents, toUsd } from '@monkilabs/llm-pricing';

const total = calls.reduce((sum, { nanoUsd }) => sum + nanoUsd, 0);
console.log(toUsd(total), toCents(total));
```

Dollars or cents with a fraction drift when many are added. Whole numbers do not,
up to 9 million dollars. A call is rounded once, to the nearest billionth.

## The prices

`MODELS` is the whole table. `findModel` gives one model's entry, with its past
prices and those a vendor has announced, and `priceAt` the one of a given day.

```ts
import { findModel, priceAt } from '@monkilabs/llm-pricing';

const narrator = { provider: 'google', model: 'gemini-3.8-flash-tts' } as const;
const today = priceAt(narrator, Date.now());
const announced = findModel(narrator)?.prices.filter(({ from }) => from !== null && Date.parse(from) > Date.now());
```

They are list prices in dollars, before tax, of the standard service. Batches, fast
modes, regional surcharges, free tiers and your own discounts are not in them. A
price changes at 00:00 UTC of its first day. Where the vendor names a day and no time
zone, that is our reading, and the entry's `note` says so.

### Change a price, or add a model

In `src/models.ts`:

1. Read the price on the vendor's own page, on the day you write it. `source` is
   that page, `checked` that day.
2. A new price goes after the model's others, with `from`: the first day the
   vendor names, or the day you saw it when it names none. Leave the old price
   where it is: last month's calls still cost that. Change an old one only where
   it was read wrong.
3. A new model gets an entry with `from: null`, and every rate the page bills by.
   Where the page says two things, take its billing table, and say so in `note`.
4. When the page is gone, keep the price, and say so in `note`.
5. Write each new rate a second time, from the page and not from `models.ts`, as a
   line in `src/__tests__/prices.txt`, in the order of the table. The tests compare
   the two. A new price only adds lines there. **A line that changes or goes says that
   the past was priced wrong**, so the pull request has to say why.

The tests also refuse a rate that looks like a slip of the unit, a price per thousand
written as one per million. A real price that far out needs its range raised in
`src/__tests__/models.test.mts`.

Then run the tests and raise the version, as
[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says.

## Where it runs

Node.js 22 or newer, Convex functions, edge functions and browsers. It has no
dependencies and asks nothing over the network. It is CommonJS, which `import` and
`require` both load, Jest included.

## Move an app to it

This finds the places where an app has prices of its own:

```bash
git grep -niE 'per_?1?m(illion)?\b|costUsd|costCents' -- '*.ts'
```

1. Install the package, and compare your table with `MODELS`. A model that is not
   there needs adding here first.
2. Replace the function that works out a cost with `costOf`. Give it the
   provider, and the time of the call.
3. Fill `usage` as above, with the cached tokens and the cache writes on their own,
   and a 0 for what a failed call did not use.
4. Decide what to do without a cost. A 0 reads as a free call, so store nothing, or
   that it is unknown.
5. Store `nanoUsd`. A column in cents can stay for the old rows:
   `toCents(nanoUsd)` fits it.
6. Delete your table and its tests, and keep the tests of what uses the cost.
