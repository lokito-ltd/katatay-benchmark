import { check, expect } from '#benchmark';
import { draft, tea, placed, read } from '#helpers/shop.ts';

export const version = 2;

export default check(async request => {
  const earlier = await draft(request, [tea()]);
  const later = await draft(request, [tea()]);
  await placed(request, later);
  const refusal = await request('POST', earlier + '/submit', {});
  expect(refusal.status).toBeGreaterThanOrEqual(400);
  expect(refusal.status).toBeLessThan(500);
  expect((await read(request, earlier)).status).toBe('draft');
});
