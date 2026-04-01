import type { LLMProvider, LLMRequest, LLMResponse } from './types';
import { LLMError } from './types';
import { getOpenAIClient } from '../langfuse';

// Cost per 1M tokens for gpt-4.1 (as of 2025)
const COST_PER_1M_INPUT = 200;  // cents ($2.00)
const COST_PER_1M_OUTPUT = 800; // cents ($8.00)

export class OpenAIProvider implements LLMProvider {
  name = 'openai';
  private model: string;

  constructor(model = 'gpt-4.1') {
    this.model = model;
  }

  isAvailable(): boolean {
    return !!process.env.OPENAI_API_KEY;
  }

  async generate(request: LLMRequest): Promise<LLMResponse> {
    const client = getOpenAIClient();
    const start = Date.now();

    const messages: Array<{ role: 'system' | 'user'; content: string }> = [
      { role: 'system', content: request.systemPrompt },
      { role: 'user', content: request.userPrompt },
    ];

    try {
      const response = await client.chat.completions.create({
        model: this.model,
        messages,
        temperature: request.temperature ?? 0.8,
        ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
        ...(request.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      });

      const latencyMs = Date.now() - start;
      const content = response.choices[0]?.message?.content;
      if (!content) throw new Error('OpenAI returned empty response');

      const usage = {
        promptTokens: response.usage?.prompt_tokens ?? 0,
        completionTokens: response.usage?.completion_tokens ?? 0,
        totalTokens: response.usage?.total_tokens ?? 0,
      };

      const costCents =
        (usage.promptTokens / 1_000_000) * COST_PER_1M_INPUT +
        (usage.completionTokens / 1_000_000) * COST_PER_1M_OUTPUT;

      return {
        content,
        provider: this.name,
        model: this.model,
        usage,
        latencyMs,
        costCents: Math.round(costCents * 100) / 100,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const statusCode = (error as { status?: number }).status ?? undefined;
      throw new LLMError(`OpenAI API error: ${message}`, statusCode, !statusCode || statusCode >= 500);
    }
  }
}
