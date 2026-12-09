import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const catalogue = JSON.parse(readFileSync(new URL('../catalogue.json', import.meta.url)));
const prices = new Map(catalogue.map(item => [item.sku, item.priceCents]));
export class Refusal extends Error {}
export function requireThat(condition) {
  if (!condition) throw new Refusal();
}
export function items(lines) {
  requireThat(Array.isArray(lines) && lines.length);
  const counts = new Map();
  for (const {sku, quantity} of lines) {
    requireThat(prices.has(sku) && Number.isSafeInteger(quantity) && quantity > 0);
    counts.set(sku, (counts.get(sku) ?? 0) + quantity);
  }
  return Array.from(counts, ([sku, quantity]) => ({sku, quantity})).sort((a,b) => a.sku.localeCompare(b.sku));
}
export function setBasket(order, basket) {
  order.items = basket;
  order.totalCents = basket.reduce((sum, item) => sum + prices.get(item.sku) * item.quantity, 0);
}
export function adjusted(basket, removed, added = []) {
  const counts = new Map(basket.map(({sku,quantity}) => [sku,quantity]));
  for (const {sku,quantity} of removed) counts.set(sku, counts.get(sku) - quantity);
  for (const {sku,quantity} of added) counts.set(sku, (counts.get(sku) ?? 0) + quantity);
  return Array.from(counts, ([sku,quantity]) => ({sku,quantity})).filter(i => i.quantity > 0);
}
export function remaining(order, sku) {
  const ordered = order.items.find(i => i.sku === sku)?.quantity ?? 0;
  return ordered - (order.shipped.get(sku) ?? 0) - (order.cancelled.get(sku) ?? 0);
}
export function increment(counts, lines) {
  for (const {sku,quantity} of lines) counts.set(sku, (counts.get(sku) ?? 0) + quantity);
}
export function returnable(order, lines) {
  requireThat(lines.every(({sku,quantity}) => quantity <= (order.shipped.get(sku) ?? 0) - (order.returned.get(sku) ?? 0)));
}
export function shop(installers) {
  const orders = new Map();
  function create(basket, status, id = randomUUID()) {
    const order = { id, status, shipped: new Map(), returned: new Map(), cancelled: new Map() };
    setBasket(order, basket);
    orders.set(id, order);
    return order;
  }
  const ctx = {
    orders, create, actions: new Map(), warehouse: [], stock: new Map(catalogue.map(i => [i.sku, i.stock])),
    canShip: () => true,
  };
  create([{sku:'mug', quantity:2}], 'draft', 'example');
  ctx.actions.set('edit', (order, body) => {
    requireThat(order.status === 'draft');
    setBasket(order, items(body.items));
  });
  ctx.actions.set('ship', (order, body) => {
    const basket = items(body.items);
    requireThat(order.status === 'submitted' && basket.every(i => ctx.canShip(i.sku) && remaining(order,i.sku) >= i.quantity));
    increment(order.shipped, basket);
  });
  for (const install of installers) install(ctx);
  return createServer(async (req,res) => {
    function reply(status, body) {
      res.writeHead(status, {'content-type':'application/json'});
      res.end(JSON.stringify(body));
    }
    try {
      const path = decodeURI(req.url);
      const [,resource,id,action] = path.split('/');
      const order = orders.get(id);
      if (req.method === 'GET' && resource === 'orders' && order) return reply(200,order);
      requireThat(req.method === 'POST');
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || '{}');
      if (resource === 'orders') {
        if (!id) return reply(201, {id:create(items(body.items),'draft').id});
        requireThat(order && ctx.actions.has(action));
        const result = ctx.actions.get(action)(order,body);
        return reply(200,result ?? {status:order.status});
      }
      for (const [pattern,handle] of ctx.warehouse) {
        const match = path.match(pattern);
        if (match) return reply(200,handle(body,match) ?? {});
      }
      reply(404,{});
    } catch (error) {
      if (error instanceof Refusal || error instanceof SyntaxError || error instanceof TypeError) return reply(409,{});
      console.error(error);
      reply(500,{});
    }
  });
}
