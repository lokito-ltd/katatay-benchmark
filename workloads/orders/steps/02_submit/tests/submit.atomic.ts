import { check, expect } from '#benchmark';
import { draft, mug, tea, placed, read } from '#helpers/shop.ts';

export default check(async request => {
  const mixed = await draft(request, [mug(2), tea()]);
  await placed(request, await draft(request, [tea()]));
  expect((await request('POST', mixed + '/submit', {})).status).toBe(409);
  expect((await read(request, mixed)).status).toBe('draft');
  await placed(request, await draft(request, [mug(2)]));
});
