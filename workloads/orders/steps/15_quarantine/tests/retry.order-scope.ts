import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';

export default check(async request => {
  const alice = await draft(request, [mug()]);
  const bob = await draft(request, [mug()]);
  const buyer = await draft(request, [mug(2)]);
  await placed(request, alice);
  await placed(request, bob);
  for (const order of [alice, bob]) {
    await post(request, order + '/ship', { items: [mug()], operationId: 'dispatch' });
    await post(request, order + '/return', { items: [mug()], operationId: 'receive' });
  }
  await placed(request, buyer);
});
