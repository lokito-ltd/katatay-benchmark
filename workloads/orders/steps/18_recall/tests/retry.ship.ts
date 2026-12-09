import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const order = await draft(request, [mug(2)]);
  await placed(request, order);
  const first = { items: [mug()], operationId: 'dispatch-a' };
  const second = { items: [mug()], operationId: 'dispatch-b' };
  await post(request, order + '/ship', first);
  await post(request, order + '/ship', first);
  await post(request, order + '/ship', second);
  await post(request, order + '/ship', second);
  await post(request, order + '/ship', { items: [mug()], operationId: 'dispatch-c' }, 4);
  await post(request, order + '/return', { items: [mug(2)] });
});
