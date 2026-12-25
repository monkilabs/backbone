import { getDocumentSize, type Value } from 'convex/values';
import type { Row } from './store.js';

/** What one query or mutation read, with the functions it ran inside it (`runQuery` and `runMutation` from a mutation). */
export type ReadMeter = { name: string; documents: number; bytes: number; ranges: number };

/** Convex's limits per transaction (https://docs.convex.dev/production/state/limits). */
export const READ_LIMITS = { documents: 32_000, bytes: 16 * 1024 * 1024, ranges: 4_096 } as const;

/** Counts what a transaction read, and fails it past Convex's limits. A transaction without a meter reads freely. */
export function charge(meter: ReadMeter | null, documents: readonly Row[], ranges: number): void {
  if (!meter) return;
  meter.ranges += ranges;
  meter.documents += documents.length;
  for (const document of documents) meter.bytes += getDocumentSize(document as Record<string, Value>);
  const over = (['documents', 'bytes', 'ranges'] as const).find((measure) => meter[measure] > READ_LIMITS[measure]);
  if (!over) return;
  const unit = over === 'ranges' ? 'index ranges' : over;
  throw new Error(`fakeConvex: ${meter.name} read too much in one transaction: ${meter[over]} ${unit} (limit ${READ_LIMITS[over]})`);
}
