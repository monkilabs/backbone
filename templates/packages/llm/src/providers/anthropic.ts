import type { LLMProvider, LLMRequest, LLMResponse } from './types';

// Anthropic provider stub — disabled by default.
// To enable: install @anthropic-ai/sdk and implement direct API calls.

export class AnthropicProvider implements LLMProvider {
  name = 'anthropic';

  isAvailable(): boolean {
    return false;
  }

  async generate(_request: LLMRequest): Promise<LLMResponse> {
    throw new Error('Anthropic provider is not available. Install @anthropic-ai/sdk to enable.');
  }
}
