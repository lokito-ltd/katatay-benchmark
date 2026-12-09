import { check, expect } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const first = await draft(request, [mug()]);
  const second = await draft(request, [mug()]);
  await placed(request, order);
  await post(request, order + '/ship', { items: [mug()] });
  await post(request, order + '/cancel');
  await placed(request, first);
  const repeat = await request('POST', order + '/cancel', {});
  expect([2, 4]).toContain(Math.floor(repeat.status / 100));
  await post(request, second + '/submit', {}, 4);
  await post(request, order + '/ship', { items: [mug()] }, 4);
});
