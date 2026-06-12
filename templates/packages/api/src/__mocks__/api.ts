/**
 * Jest stand-in for `{{scope}}/api`.
 *
 * The real module re-exports `convex/_generated/api.js`, which is ESM and
 * drags the whole Convex runtime into Jest's CJS world. Tests don't need the
 * runtime — only stable function references to assert against — so this
 * builds them lazily: `api.userSettings.getSettings` is a memoized proxy,
 * identical on every access (`toHaveBeenCalledWith` identity works), for any
 * path that the schema may grow.
 *
 * Wire it via moduleNameMapper:
 *   '^{{scope}}/api$': '<rootDir>/../api/src/__mocks__/api.ts'
 */
type AnyRef = Record<string | symbol, unknown>;

const cache = new Map<string, AnyRef>();

function node(path: string): AnyRef {
  let cached = cache.get(path);
  if (!cached) {
    const target: AnyRef = { _ref: path };
    cached = new Proxy(target, {
      get(t, prop) {
        if (prop in t || typeof prop !== 'string' || prop === 'then') {
          return t[prop as keyof typeof t];
        }
        return node(`${path}.${prop}`);
      },
    });
    cache.set(path, cached);
  }
  return cached;
}

export const api = node('api');
export const internal = node('internal');
