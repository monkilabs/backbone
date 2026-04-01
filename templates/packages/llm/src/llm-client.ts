import type { LLMProvider, LLMRequest, LLMResponse } from './providers/types';
import { LLMError } from './providers/types';
import { OpenAIProvider } from './providers/openai';
import { AnthropicProvider } from './providers/anthropic';

export interface LLMClientOptions {
  /** Max retry attempts per provider before falling back */
  maxRetries?: number;
  /** Custom provider chain (overrides default) */
  providers?: LLMProvider[];
}

const DEFAULT_MAX_RETRIES = 1;

function getDefaultProviders(): LLMProvider[] {
  return [new OpenAIProvider(), new AnthropicProvider()];
}

export class LLMClient {
  private providers: LLMProvider[];
  private maxRetries: number;

  constructor(options: LLMClientOptions = {}) {
    this.providers = options.providers ?? getDefaultProviders();
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  /** Generate with fallback chain. Tries each available provider, retrying on failure. */
  async generate(request: LLMRequest): Promise<LLMResponse> {
    const available = this.providers.filter((p) => p.isAvailable());
    if (available.length === 0) {
      throw new Error('No LLM providers available. Set OPENAI_API_KEY to enable.');
    }

    const errors: Array<{ provider: string; error: string }> = [];

    for (const provider of available) {
      for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
        try {
          return await provider.generate(request);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          errors.push({ provider: provider.name, error: message });
          if (err instanceof LLMError && !err.retryable) break;
        }
      }
    }

    throw new Error(
      `All LLM providers failed:\n${errors.map((e) => `  ${e.provider}: ${e.error}`).join('\n')}`
    );
  }
}

/** Shared singleton for the default fallback chain */
let _defaultClient: LLMClient | undefined;
export function getDefaultLLMClient(): LLMClient {
  if (!_defaultClient) {
    _defaultClient = new LLMClient();
  }
  return _defaultClient;
}
