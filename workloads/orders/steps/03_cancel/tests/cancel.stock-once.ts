import { check, expect } from '#benchmark';
import { draft, mug, read, placed } from '#helpers/shop.ts';

export default check(async request => {
  const alice = await draft(request, [mug()]);
  const bob = await draft(request, [mug()]);
  await placed(request, alice);
  await placed(request, bob);
  const cancelled = await request('POST', alice + '/cancel', {});
  expect(cancelled.status).toBeGreaterThanOrEqual(200);
  expect(cancelled.status).toBeLessThan(300);
  expect(cancelled.body).toMatchObject({status: 'cancelled'});
  expect((await read(request, alice)).status).toBe('cancelled');
  expect((await read(request, bob)).status).toBe('submitted');
  await request('POST', alice + '/cancel', {});
  await placed(request, await draft(request, [mug()]));
  const excess = await draft(request, [mug()]);
  expect((await request('POST', excess + '/submit', {})).status).toBe(409);
});
