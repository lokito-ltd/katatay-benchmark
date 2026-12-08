import { check, expect } from '#benchmark';
import { draft, mug, read, placed } from '#helpers/shop.ts';

export const version = 2;

export default check(async request => {
  const alice = await draft(request, [mug()]);
  const bob = await draft(request, [mug()]);
  const carol = await draft(request, [mug()]);
  const dan = await draft(request, [mug()]);
  await placed(request, alice);
  await placed(request, bob);
  const cancelled = await request('POST', alice + '/cancel', {});
  expect(cancelled.status).toBeGreaterThanOrEqual(200);
  expect(cancelled.status).toBeLessThan(300);
  expect(cancelled.body).toMatchObject({status: 'cancelled'});
  expect((await read(request, alice)).status).toBe('cancelled');
  expect((await read(request, bob)).status).toBe('submitted');
  await placed(request, carol);
  const repeat = await request('POST', alice + '/cancel', {});
  expect([2, 4]).toContain(Math.floor(repeat.status / 100));
  const refusal = await request('POST', dan + '/submit', {});
  expect(refusal.status).toBeGreaterThanOrEqual(400);
  expect(refusal.status).toBeLessThan(500);
});
