/**
 * `http.ts` is a few lines and the entire public HTTP surface of the backend:
 * every Convex Auth route, plus the Stripe webhook that turns payments into
 * plans. Nothing else checks what it registers: a route bound to the wrong
 * handler, or on the wrong method, type-checks and builds.
 *
 * `../auth` is mocked, and that is not a way around the thing under test: what
 * http.ts does with `auth` IS the assertion, that it hands the router over
 * exactly once. The real module loads the ESM-only auth providers.
 */
// Recorded in a PLAIN ARRAY, not a jest.fn() call log. This config sets
// `clearMocks: true`, and the module under test is imported once and cached, so
// its side effects happen during whichever test runs first and a jest.fn()
// would be wiped before the next one looks.
const authRouterArgs: unknown[] = [];
jest.mock('../auth', () => ({
  auth: {
    addHttpRoutes: (router: unknown) => {
      authRouterArgs.push(router);
    },
  },
}));

const handleStripeWebhook = jest.fn();
jest.mock('../stripe', () => ({ handleStripeWebhook }));

type Route = { path: string; method: string; handler: unknown };
type Router = { getRoutes: () => [string, string, unknown][] };

async function loadRoutes(): Promise<{ router: Router; routes: Route[] }> {
  const router = (await import('../http')).default as unknown as Router;
  const routes = router.getRoutes().map(([path, method, handler]) => ({ path, method, handler }));
  return { router, routes };
}

describe('convex/http.ts', () => {
  it('binds POST /stripe-webhook to handleStripeWebhook', async () => {
    const { routes } = await loadRoutes();
    // The handler identity matters as much as the path: a route bound to the
    // wrong export answers 200 and drops every payment event.
    expect(routes.filter((r) => r.path.startsWith('/stripe-webhook'))).toEqual([
      { path: '/stripe-webhook', method: 'POST', handler: handleStripeWebhook },
    ]);
  });

  it('takes the webhook on POST only', async () => {
    const { routes } = await loadRoutes();
    // Stripe signs POST bodies. A GET or a prefix route on this path would
    // reach a handler written for signed POSTs.
    const methods = routes.filter((r) => r.path === '/stripe-webhook').map((r) => r.method);
    expect(methods).toEqual(['POST']);
  });

  it('hands the router to Convex Auth exactly once', async () => {
    const { router } = await loadRoutes();
    // Not at all and every sign-in 404s; twice and the auth routes register
    // twice. Neither shows in a type-check or a build.
    expect(authRouterArgs).toHaveLength(1);
    expect(authRouterArgs[0]).toBe(router);
  });

  it('registers exactly its own routes', async () => {
    const { routes } = await loadRoutes();
    // addHttpRoutes is mocked and adds nothing, so every route here is one
    // http.ts added itself. An extra endpoint, the cheapest way to widen the
    // backend's public surface, fails here instead of passing review unseen.
    expect(routes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(['POST /stripe-webhook']);
  });
});
