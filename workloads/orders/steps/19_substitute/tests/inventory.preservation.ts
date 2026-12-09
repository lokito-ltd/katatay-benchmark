import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { child, repeatClear, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyers = [];
  for (let i = 0; i < 3; i++) buyers.push(await draft(request, [mug()]));
  const parent = await submitted(request, [mug(2)]);
  const receipt = { items: [mug()], operationId: 'parent' };
  await post(request, parent + '/ship', receipt);
  const split = await child(request, parent + '/split', { items: [mug()] });
  await post(request, buyers[0] + '/submit', {}, 4);
  await post(request, parent + '/ship', receipt);
  await post(request, split + '/cancel');
  await placed(request, buyers[0]);
  await repeatClear(request, split + '/cancel');
  await post(request, buyers[1] + '/submit', {}, 4);
  await post(request, parent + '/return', { items: [mug()] });
  await placed(request, buyers[1]);
  await post(request, buyers[2] + '/submit', {}, 4);
});
