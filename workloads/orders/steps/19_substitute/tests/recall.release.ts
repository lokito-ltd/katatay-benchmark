import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { identifier, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyers = [];
  for (let i = 0; i < 3; i++) buyers.push(await draft(request, [mug()]));
  const reserved = await submitted(request, [mug()]);
  const shipped = await submitted(request, [mug()]);
  await post(request, shipped + '/ship', { items: [mug()] });
  await post(request, '/warehouse/recalls/mug');
  await post(request, reserved + '/ship', { items: [mug()] }, 4);
  const lot = await identifier(request, shipped + '/return', { items: [mug()], condition: 'damaged' }, 'returnId');
  await post(request, reserved + '/cancel');
  await post(request, '/warehouse/returns/' + lot + '/clear');
  await post(request, buyers[0] + '/submit', {}, 4);
  await submitted(request, [tea()]);
  await post(request, '/warehouse/recalls/mug/lift');
  await placed(request, buyers[0]);
  await placed(request, buyers[1]);
  await post(request, buyers[2] + '/submit', {}, 4);
});
