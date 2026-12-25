/**
 * Stands in for an app's `_generated/api` in its tests. A reference is named by
 * its whole path, `internal.reports.send` → `reports/send`, which is how
 * the in-memory backend finds the function a call or a schedule means.
 */
import type { AnyApi } from 'convex/server';

const FUNCTION_NAME = Symbol.for('functionName');

const reference = (path = ''): unknown =>
  new Proxy(
    {},
    {
      get: (_target, key) => {
        // Convex reads the symbol off a reference it is given, a cron's among them.
        if (key === 'name' || key === FUNCTION_NAME) return path;
        if (key === 'toString' || key === 'valueOf' || key === Symbol.toPrimitive) return () => path;
        if (typeof key === 'symbol') return undefined;
        return reference(path === '' ? key : `${path}/${key}`);
      },
    },
  );

export const api = reference() as AnyApi;
export const internal = reference() as AnyApi;
