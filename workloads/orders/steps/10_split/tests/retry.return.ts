import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  const buyer = await draft(request, [mug(2)]);
  const extra = await draft(request, [mug()]);
  await placed(request, order);
  await post(request, order + '/ship', { items: [mug(2)], operationId: 'warehouse-a' });
  const first = { items: [mug()], operationId: 'warehouse-a' };
  const second = { items: [mug()], operationId: 'warehouse-b' };
  await post(request, order + '/return', first);
  await post(request, order + '/return', first);
  await post(request, buyer + '/submit', {}, 4);
  await post(request, order + '/return', second);
  await post(request, order + '/return', second);
  await placed(request, buyer);
  await post(request, extra + '/submit', {}, 4);
});
