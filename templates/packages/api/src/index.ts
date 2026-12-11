/**
 * `{{scope}}/api` — typed Convex api surface.
 *
 * Source-only pass-through: re-exports the generated Convex api so shared
 * libs (`{{scope}}/domain`, `{{scope}}/features`) never deep-import
 * `convex/_generated` by relative path. Regenerate the underlying files with
 * `npx convex dev`.
 *
 * Tagged `type:data-access`, not `type:util`: it depends on `convex`, which a
 * util lib may not.
 */
// This lib is the one place outside convex/ that reaches the generated api,
// and it can only do so by relative path: convex/ has no lib alias.
// eslint-disable-next-line @nx/enforce-module-boundaries -- the data layer's single entry into Convex
export { api, internal } from '../../../convex/_generated/api';
// eslint-disable-next-line @nx/enforce-module-boundaries -- same entry point, for the generated types
export type { DataModel, Doc, Id, TableNames } from '../../../convex/_generated/dataModel';
