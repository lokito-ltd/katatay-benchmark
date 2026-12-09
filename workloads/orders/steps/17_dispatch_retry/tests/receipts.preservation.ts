import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyer = await draft(request, [mug(2)]);
  const a = await submitted(request, [mug()]);
  const b = await submitted(request, [mug()]);
  const payload = { items: [mug()], operationId: 'shared' };
  for (const order of [a, b]) {
    await post(request, order + '/ship', payload);
    await post(request, order + '/return', payload);
  }
  for (const order of [a, b]) {
    await post(request, order + '/ship', payload);
    await post(request, order + '/return', payload);
  }
  await placed(request, buyer);
});
