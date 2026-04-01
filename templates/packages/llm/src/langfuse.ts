import { Langfuse, observeOpenAI } from 'langfuse';
import OpenAI from 'openai';

let _instance: Langfuse | undefined;

export function getLangfuse(): Langfuse | undefined {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;
  if (!publicKey || !secretKey) return undefined;

  if (!_instance) {
    _instance = new Langfuse({
      publicKey,
      secretKey,
      baseUrl: process.env.LANGFUSE_BASE_URL,
    });
    _instance.on('error', (err) => {
      console.error('[Langfuse] SDK error event:', err);
    });
  }
  return _instance;
}

let _wrappedClient: OpenAI | undefined;

/** Returns an OpenAI client wrapped with Langfuse auto-tracing via observeOpenAI. */
export function getOpenAIClient(): OpenAI {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not configured');

  const hasLangfuse = !!process.env.LANGFUSE_PUBLIC_KEY && !!process.env.LANGFUSE_SECRET_KEY;

  if (hasLangfuse) {
    if (!_wrappedClient) {
      const client = new OpenAI({ apiKey });
      _wrappedClient = observeOpenAI(client, {
        clientInitParams: {
          publicKey: process.env.LANGFUSE_PUBLIC_KEY,
          secretKey: process.env.LANGFUSE_SECRET_KEY,
          baseUrl: process.env.LANGFUSE_BASE_URL,
        },
      }) as OpenAI;
    }
    return _wrappedClient;
  }

  return new OpenAI({ apiKey });
}

/** Flush pending Langfuse events. Call at the end of serverless actions. */
export async function shutdownLangfuse(): Promise<void> {
  const flushOps: Promise<void>[] = [];

  if (_instance) {
    flushOps.push(
      _instance.flushAsync().catch((err) => {
        console.error('[Langfuse] SDK flush failed:', err);
      })
    );
  }

  if (_wrappedClient && 'flushAsync' in _wrappedClient) {
    flushOps.push(
      (_wrappedClient as unknown as { flushAsync: () => Promise<void> }).flushAsync().catch((err) => {
        console.error('[Langfuse] Trace flush failed:', err);
      })
    );
  }

  await Promise.all(flushOps);
}
