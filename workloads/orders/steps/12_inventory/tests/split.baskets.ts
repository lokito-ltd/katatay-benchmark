import { check, expect } from '#benchmark';
import { mug, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';
import { child, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const parent = await submitted(request, [mug(2), tea()]);
  await post(request, parent + '/ship', { items: [mug()], operationId: 'first' });
  const split = await child(request, parent + '/split', { items: [mug(), tea()] });
  expect(split).not.toBe(parent);
  await basket(request, parent, 'submitted', [mug()], 1200);
  await basket(request, split, 'submitted', [mug(), tea()], 1650);
  await post(request, parent + '/ship', { items: [mug()], operationId: 'first' });
  await post(request, parent + '/ship', { items: [mug()] }, 4);
  await post(request, split + '/ship', { items: [mug(), tea()] });
});
