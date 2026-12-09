import { check, expect } from '#benchmark';
import { draft, mug, placed } from '#helpers/shop.ts';
import { post } from '#helpers/actions.ts';
import { identifier, repeatClear, submitted } from '#helpers/warehouse.ts';

export default check(async request => {
  const buyers = [];
  for (let i = 0; i < 3; i++) buyers.push(await draft(request, [mug()]));
  const order = await submitted(request, [mug(2)]);
  await post(request, order + '/ship', { items: [mug(2)] });
  await post(request, order + '/return', { items: [mug()] });
  const damaged = { items: [mug()], condition: 'damaged', operationId: 'lot' };
  const path = order + '/return';
  const lot = await identifier(request, path, damaged, 'returnId');
  await placed(request, buyers[0]);
  await post(request, buyers[1] + '/submit', {}, 4);
  await post(request, path, { items: [mug()], operationId: 'lot' }, 4);
  expect(await identifier(request, path, damaged, 'returnId')).toBe(lot);
  const clear = '/warehouse/returns/' + lot + '/clear';
  await post(request, clear);
  await placed(request, buyers[1]);
  await repeatClear(request, clear);
  await post(request, buyers[2] + '/submit', {}, 4);
});
