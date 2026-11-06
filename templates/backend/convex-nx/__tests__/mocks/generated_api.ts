// Shared mock for `_generated/api` (wired via jest `moduleNameMapper`).
//
// Function references are a recursive Proxy whose `name` is the full path
// joined with `/` (`internal.emailLocale.sweepStaleLocales` →
// `"emailLocale/sweepStaleLocales"`), matching Convex's `module/function`
// naming. The shared fake backend (`../fakeConvex.ts`) finds the function a
// `ctx.runQuery`/`runMutation` call names by that path.
const p = (path = ''): any =>
  new Proxy(
    {},
    {
      get: (_t: any, key: any) => {
        if (key === 'name') return path;
        if (key === 'toString' || key === 'valueOf' || key === Symbol.toPrimitive) {
          return () => path;
        }
        // Convex validates scheduled and cron refs with
        // `ref[Symbol.for('functionName')]` and throws "<ref> is not a
        // functionReference" when it is missing, so without this no test could
        // import `convex/crons.ts`. Every other symbol resolves to undefined.
        if (key === Symbol.for('functionName')) return path;
        if (typeof key === 'symbol') return undefined;
        return p(path ? `${path}/${String(key)}` : String(key));
      },
    },
  );

export const api = p();
export const internal = p();
