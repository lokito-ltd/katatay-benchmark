import { check } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { identifier, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyer = await draft(request, [mug(2)]);
  const order = await submitted(request, [mug()]);
  await post(request, order + '/ship', { items: [mug()] });
  const lot = await identifier(request, order + '/return', { items: [mug()], condition: 'damaged' }, 'returnId');
  await post(request, '/warehouse/recalls/mug');
  await post(request, '/warehouse/recalls/mug/lift');
  await post(request, buyer + '/submit', {}, 4);
  await post(request, '/warehouse/returns/' + lot + '/clear');
  await placed(request, buyer);
});
