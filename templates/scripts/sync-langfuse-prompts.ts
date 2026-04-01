/**
 * Sync prompts from Langfuse to local fallback file.
 *
 * Usage:
 *   LANGFUSE_PUBLIC_KEY=pk-... LANGFUSE_SECRET_KEY=sk-... npx tsx scripts/sync-langfuse-prompts.ts
 *
 * This fetches all prompts from your Langfuse project and writes them to
 * packages/llm/src/prompt-fallbacks.ts as a resilience snapshot.
 *
 * Add this to your CI/deploy pipeline to keep fallbacks in sync.
 */
import { Langfuse } from 'langfuse';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FALLBACK_PATH = join(import.meta.dirname, '..', 'packages', 'llm', 'src', 'prompt-fallbacks.ts');

async function main() {
  const publicKey = process.env.LANGFUSE_PUBLIC_KEY;
  const secretKey = process.env.LANGFUSE_SECRET_KEY;

  if (!publicKey || !secretKey) {
    console.error('Missing LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY');
    process.exit(1);
  }

  const langfuse = new Langfuse({
    publicKey,
    secretKey,
    baseUrl: process.env.LANGFUSE_BASE_URL,
  });

  // List your prompt names here
  const promptNames: string[] = [];

  if (promptNames.length === 0) {
    console.log('No prompt names configured. Add prompt names to the promptNames array.');
    console.log('Writing empty fallback file.');
    writeFallbackFile([]);
    return;
  }

  const fallbacks: Array<{ name: string; messages: unknown[] }> = [];

  for (const name of promptNames) {
    try {
      const prompt = await langfuse.getPrompt(name);
      // Chat prompts have a .prompt array of {role, content}
      const messages = (prompt as unknown as { prompt: unknown[] }).prompt ?? [];
      fallbacks.push({ name, messages });
      console.log(`  ✓ ${name} (${(messages as unknown[]).length} messages)`);
    } catch (err) {
      console.warn(`  ✗ ${name}: ${err instanceof Error ? err.message : err}`);
    }
  }

  writeFallbackFile(fallbacks);
  await langfuse.flushAsync();
  console.log(`\nWrote ${fallbacks.length} prompt fallbacks to prompt-fallbacks.ts`);
}

function writeFallbackFile(fallbacks: Array<{ name: string; messages: unknown[] }>) {
  const lines = [
    '/**',
    ' * AUTO-GENERATED — do not edit manually.',
    ' * Run `npx tsx scripts/sync-langfuse-prompts.ts` to regenerate from Langfuse.',
    ' *',
    ' * These fallbacks are used when Langfuse is unavailable (network error, cold start).',
    ' * Langfuse remains the single source of truth — this file is a snapshot for resilience.',
    ' */',
    '',
  ];

  if (fallbacks.length === 0) {
    lines.push(
      '// Add your prompt fallbacks here after running the sync script.',
      '// Example:',
      "// export const MY_PROMPT_FALLBACK = [",
      "//   { role: 'system' as const, content: `Your system prompt here` },",
      "//   { role: 'user' as const, content: `Your user prompt template here` },",
      '// ];',
    );
  } else {
    for (const fb of fallbacks) {
      const constName = fb.name.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase() + '_FALLBACK';
      lines.push(`export const ${constName} = ${JSON.stringify(fb.messages, null, 2)} as const;`);
      lines.push('');
    }
  }

  writeFileSync(FALLBACK_PATH, lines.join('\n') + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
