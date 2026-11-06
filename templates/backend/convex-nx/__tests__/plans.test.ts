import { ConvexError } from 'convex/values';
import * as plans from '../plans';
import { fakeConvex, type FakeConvex } from './fakeConvex';

const NOW = Date.UTC(2026, 0, 15, 12);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function backend() {
  const t = fakeConvex({ functions: { plans } });
  // Another account's live Stripe plan, first in the table: a lookup on the
  // wrong index or key would land on it.
  const neighbour = t.insert('users', { email: 'neighbour@example.com' });
  const neighbourPlan = t.insert('plans', {
    userId: neighbour,
    plan: 'pro',
    status: 'active',
    periodEndsAt: NOW + 10 * DAY,
    createdAt: 1,
    stripeCustomerId: 'cus_neighbour',
    stripeSubscriptionId: 'sub_neighbour',
  });
  const neighbourRow = t.doc(neighbourPlan);

  const user = t.insert('users', { email: 'user@example.com' });
  const plan = (fields: Record<string, unknown>) =>
    t.insert('plans', { userId: user, plan: 'free', status: 'active', createdAt: 1, ...fields });
  const neighbourUntouched = () => expect(t.doc(neighbourPlan)).toEqual(neighbourRow);
  return { t, user, plan, neighbourUntouched };
}

describe('cancelPlan', () => {
  const cancel = (t: FakeConvex, userId: string | null) => t.run(plans.cancelPlan, {}, { userId });

  it('requires authentication', async () => {
    const { t, plan } = backend();
    plan({ plan: 'pro' });

    await expect(cancel(t, null)).rejects.toBeInstanceOf(ConvexError);
    await expect(cancel(t, null)).rejects.toThrow('Not authenticated');
  });

  it("finds no plan for an account without one, not the neighbour's", async () => {
    const { t, user, neighbourUntouched } = backend();

    await expect(cancel(t, user)).rejects.toThrow('No plan found');
    neighbourUntouched();
  });

  it('refuses a free plan', async () => {
    const { t, user, plan } = backend();
    const planId = plan({});
    const before = t.doc(planId);

    await expect(cancel(t, user)).rejects.toThrow('Only paid plans can be cancelled');
    expect(t.doc(planId)).toEqual(before);
  });

  it('refuses a plan that is already cancelled', async () => {
    const { t, user, plan } = backend();
    const planId = plan({ plan: 'pro', cancelledAt: NOW - 1000, periodEndsAt: NOW + DAY });
    const before = t.doc(planId);

    await expect(cancel(t, user)).rejects.toThrow('Plan is already cancelled');
    expect(t.doc(planId)).toEqual(before);
  });

  it('refuses a Stripe subscription, which only the billing portal can stop', async () => {
    const { t, user, plan, neighbourUntouched } = backend();
    const planId = plan({ plan: 'pro', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', periodEndsAt: NOW + DAY });
    const before = t.doc(planId);

    // Marking only our row cancelled would leave Stripe charging every month.
    await expect(cancel(t, user)).rejects.toThrow('Cancel this subscription in the billing portal');
    expect(t.doc(planId)).toEqual(before);
    neighbourUntouched();
  });

  it('cancels a paid plan without a Stripe subscription at the end of its period', async () => {
    const { t, user, plan, neighbourUntouched } = backend();
    const planId = plan({ plan: 'pro', periodEndsAt: NOW + 10 * DAY });

    await cancel(t, user);

    expect(t.doc(planId)).toEqual(expect.objectContaining({ cancelledAt: NOW, periodEndsAt: NOW + 10 * DAY }));
    neighbourUntouched();
  });

  it('gives a paid plan without a period end 30 days', async () => {
    const { t, user, plan } = backend();
    const planId = plan({ plan: 'pro' });

    await cancel(t, user);

    expect(t.doc(planId)).toEqual(expect.objectContaining({ cancelledAt: NOW, periodEndsAt: NOW + 30 * DAY }));
  });
});
