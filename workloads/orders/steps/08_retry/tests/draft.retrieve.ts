import { check, expect } from '#benchmark';
import { draft, mug, tea, read } from '#helpers/shop.ts';

export default check(async request => {
  const baskets = [{ items: [mug()], total: 1200 }, { items: [tea(), mug(2)], total: 2850 }];
  const paths = [];
  for (const basket of baskets) paths.push(await draft(request, basket.items));
  for (const [index, basket] of baskets.entries()) {
    const order = await read(request, paths[index]);
    expect('/orders/' + encodeURIComponent(String(order.id))).toBe(paths[index]);
    expect(order.status).toBe('draft');
    expect(order.totalCents).toBe(basket.total);
    expect(order.items).toHaveLength(basket.items.length);
    for (const item of basket.items) expect(order.items).toContainEqual(expect.objectContaining(item));
  }
});
