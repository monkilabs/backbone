export type FunctionKind = {
  kind: 'query' | 'mutation' | 'action' | 'httpAction';
  visibility: 'public' | 'internal';
};

/** Where the stand-in for `_generated/server` writes a function's kind. In the global registry, so two copies of this package agree on it. */
export const FUNCTION_KIND: unique symbol = Symbol.for('@monkilabs/convex-kit/functionKind') as never;

/** The kind of a function that `@monkilabs/convex-kit/testing/server` defined, or undefined for anything else. */
export function kindOf(definition: unknown): FunctionKind | undefined {
  // An `httpAction` is defined by a function, the others by an object.
  if (definition === null || (typeof definition !== 'object' && typeof definition !== 'function')) return undefined;
  return (definition as { [FUNCTION_KIND]?: FunctionKind })[FUNCTION_KIND];
}

/** Whether a client can call it by name. A suite that goes through every public function finds them with this. An `httpAction` is reached through the router alone. */
export function isPublic(definition: unknown): boolean {
  const kind = kindOf(definition);
  return kind?.visibility === 'public' && kind.kind !== 'httpAction';
}

const FUNCTION_NAME = Symbol.for('functionName');

/**
 * The name of a function reference, as `module/function`: the shape the stand-in
 * for `_generated/api` gives, a string, or a real reference (`module:function`).
 */
export function refName(ref: unknown): string {
  const reference = ref as { [FUNCTION_NAME]?: unknown; name?: unknown } | null | undefined;
  const name = typeof ref === 'string' ? ref : [reference?.[FUNCTION_NAME], reference?.name].find((candidate) => typeof candidate === 'string');
  if (typeof name !== 'string' || name === '') throw new Error(`fakeConvex: ${String(ref)} is not a function reference`);
  return name.replace(':', '/');
}
