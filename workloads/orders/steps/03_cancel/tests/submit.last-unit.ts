import { check, expect } from '#benchmark';
import { draft, tea, placed, read } from '#helpers/shop.ts';

export default check(async request => {
  const earlier = await draft(request, [tea()]);
  const later = await draft(request, [tea()]);
  await placed(request, later);
  expect((await request('POST', earlier + '/submit', {})).status).toBe(409);
  expect((await read(request, earlier)).status).toBe('draft');
});
