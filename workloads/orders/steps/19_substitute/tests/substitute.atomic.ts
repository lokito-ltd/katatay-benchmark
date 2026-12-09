import { check } from '#benchmark';
import { draft, mug, placed, tea } from '#helpers/shop.ts';
import { basket, post } from '#helpers/actions.ts';
import { id, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const mugs = await draft(request, [mug(2)]);
  const extra = await draft(request, [mug()]);
  const teaBuyer = await draft(request, [tea()]);
  const a = await submitted(request, [mug()]);
  const b = await submitted(request, [mug()]);
  await post(request, '/warehouse/recalls/mug');
  const sub = (orders: string[]) => ({ fromSku: 'mug', toSku: 'tea', lines: orders.map(path => ({ orderId: id(path), quantity: 1 })) });
  await post(request, '/warehouse/substitutions', sub([a, b]), 4);
  await basket(request, a, 'submitted', [mug()], 1200);
  await basket(request, b, 'submitted', [mug()], 1200);
  await post(request, '/warehouse/substitutions', sub([a]));
  await basket(request, a, 'submitted', [tea()], 450);
  await post(request, a + '/ship', { items: [tea()] });
  await post(request, b + '/cancel');
  await post(request, '/warehouse/recalls/mug/lift');
  await placed(request, mugs);
  await post(request, extra + '/submit', {}, 4);
  await post(request, teaBuyer + '/submit', {}, 4);
});
