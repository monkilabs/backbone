/**
 * `{{scope}}/api` — typed Convex api surface.
 *
 * Source-only pass-through: re-exports the generated Convex api so shared
 * libs (`{{scope}}/domain`, `{{scope}}/features`) never deep-import
 * `convex/_generated` by relative path. Regenerate the underlying files with
 * `npx convex dev`.
 */
export { api, internal } from '../../../convex/_generated/api';
export type { DataModel, Doc, Id, TableNames } from '../../../convex/_generated/dataModel';
