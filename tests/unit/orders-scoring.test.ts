import { expect, test } from 'vitest';
import type { Request } from '../../src/evaluation/http.ts';
import { submit } from '../../workloads/orders/calibration/reference/submit.ts';
import { cancel } from '../../workloads/orders/calibration/reference/cancel.ts';
import type { Item, Order } from '../../workloads/orders/calibration/reference/shop.ts';
import atomic from '../../workloads/orders/steps/02_submit/tests/submit.atomic.ts';
import lastUnit from '../../workloads/orders/steps/02_submit/tests/submit.last-unit.ts';
import carriedAtomic from '../../workloads/orders/steps/03_cancel/tests/submit.atomic.ts';
import carriedLastUnit from '../../workloads/orders/steps/03_cancel/tests/submit.last-unit.ts';
import stockOnce from '../../workloads/orders/steps/03_cancel/tests/cancel.stock-once.ts';

interface ShopOptions {
  refusal?: number;
  checkDraftStock?: boolean;
  repeatCancel?: number;
  restock?: 'never' | 'twice';
  wrongCancelBody?: boolean;
}

// Exercise the shipped checks at their HTTP request boundary, using the calibration
// product's submit and cancel operations and changing one response or effect at a time.
function shop(options: ShopOptions = {}) {
  const stock = new Map([['mug', 2], ['tea', 1]]);
  const orders = new Map<string, Order>();
  const calls: string[] = [];
  const request: Request = async (method, path, body) => {
    calls.push(method + ' ' + path);
    if (path === '/orders') {
      const { items } = body as { items: Item[] };
      if (options.checkDraftStock && items.some(item => item.quantity > stock.get(item.sku)!)) {
        return { status: 400, body: {} };
      }
      const id = String(orders.size + 1);
      orders.set('/orders/' + id, { id, items, status: 'draft', totalCents: 0 });
      return { status: 201, body: { id } };
    }
    if (method === 'GET') return { status: 200, body: orders.get(path) };
    const order = orders.get(path.slice(0, path.lastIndexOf('/')))!;
    if (path.endsWith('/submit')) {
      const status = submit(order, stock);
      return { status: status === 409 ? options.refusal ?? 409 : status, body: order };
    }
    if (!path.endsWith('/cancel')) throw new Error('Unexpected path ' + path);
    const repeat = order.status === 'cancelled';
    if (repeat && options.restock === 'twice') order.status = 'submitted';
    const status = cancel(order, options.restock === 'never' ? new Map(stock) : stock);
    return { status: repeat ? options.repeatCancel ?? status : status, body: options.wrongCancelBody ? {} : order };
  };
  return { request, calls };
}

const submitChecks = [atomic, lastUnit, carriedAtomic, carriedLastUnit, stockOnce];

test.each([400, 409, 422])('stock refusal with HTTP %i passes every affected check', async refusal => {
  for (const check of submitChecks) await check(shop({ refusal }).request);
});

test.each([200, 302, 503])('stock refusal with HTTP %i fails every affected check', async refusal => {
  for (const check of submitChecks) await expect(check(shop({ refusal }).request)).rejects.toThrow();
});

test.each([
  [true, 200], [true, 422], [false, 200], [false, 422],
] as const)('draft stock check %s and repeat cancellation %i restore stock once', async (checkDraftStock, repeatCancel) => {
  await stockOnce(shop({ checkDraftStock, repeatCancel }).request);
});

test.each([
  ['never', 'POST /orders/3/submit'],
  ['twice', 'POST /orders/4/submit'],
] as const)('%s restocking fails at the submission that exposes the stock error', async (restock, lastCall) => {
  const { request, calls } = shop({ restock });
  await expect(stockOnce(request)).rejects.toThrow();
  expect(calls.at(-1)).toBe(lastCall);
});

test.each([302, 500])('repeat cancellation with HTTP %i fails even when stock is correct', async repeatCancel => {
  const { request, calls } = shop({ repeatCancel });
  await expect(stockOnce(request)).rejects.toThrow();
  expect(calls.at(-1)).toBe('POST /orders/1/cancel');
});

test('successful first cancellation still requires a cancelled order in the reply', async () => {
  const { request, calls } = shop({ wrongCancelBody: true });
  await expect(stockOnce(request)).rejects.toThrow();
  expect(calls.at(-1)).toBe('POST /orders/1/cancel');
});
