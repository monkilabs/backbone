export interface LLMRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export interface LLMResponse {
  content: string;
  provider: string;
  model: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
  /** Estimated cost in USD cents */
  costCents: number;
}

export interface LLMProvider {
  name: string;
  generate(request: LLMRequest): Promise<LLMResponse>;
  isAvailable(): boolean;
}

/**
 * Typed error thrown by LLM providers.
 * Carries the HTTP status code (when available) and a retryable flag so
 * the client can decide whether to retry or break immediately.
 */
export class LLMError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly retryable: boolean = true,
  ) {
    super(message);
    this.name = 'LLMError';
  }
}
