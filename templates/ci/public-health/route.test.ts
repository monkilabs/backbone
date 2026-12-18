/** @jest-environment node */
import { GET } from '../app/api/public-health/route';

// The deploy's smoke check requires exactly this answer from
// /api/public-health, so a change here fails every deploy.
describe('/api/public-health', () => {
  it('answers 200 with "status":"ok"', async () => {
    const res = GET();

    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"status":"ok"');
  });
});
