import { check, expect } from '#benchmark';
import { draft, mug, tea, placed, read } from '#helpers/shop.ts';

export const version = 2;

export default check(async request => {
  const mixed = await draft(request, [mug(2), tea()]);
  await placed(request, await draft(request, [tea()]));
  const refusal = await request('POST', mixed + '/submit', {});
  expect(refusal.status).toBeGreaterThanOrEqual(400);
  expect(refusal.status).toBeLessThan(500);
  expect((await read(request, mixed)).status).toBe('draft');
  await placed(request, await draft(request, [mug(2)]));
});
