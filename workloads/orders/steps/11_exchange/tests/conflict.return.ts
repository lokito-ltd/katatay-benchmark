import { check } from '#benchmark';
import { mug } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const order = await submitted(request, [mug(2)]);
  await post(request, order + '/ship', { items: [mug(2)] });
  const path = order + '/return';
  const first = { items: [mug()], operationId: 'A' };
  await post(request, path, first);
  await post(request, path, { ...first, items: [mug(2)] }, 4);
  await post(request, path, first);
  await post(request, path, { ...first, operationId: 'B' });
  await post(request, path, { ...first, operationId: 'C' }, 4);
});
