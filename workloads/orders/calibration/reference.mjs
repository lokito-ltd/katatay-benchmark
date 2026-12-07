// Private calibration product. The calibration runner supplies a release and fault
// for each Git revision. Neither this module nor its variants enter the seed.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { release, fault } from './revision.mjs';

function price(order, now) {
  if (order.accepted && fault !== 'reprice') return order.accepted;
  const lines = Object.values(order.lines);
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.cents, 0);
  const eligible = release < 6 || now < '2030-01-15' || subtotal >= 2000;
  let discount = order.coupon && eligible ? Math.floor(subtotal / 10) : 0;
  if (discount && fault === 'line-rounding') discount = lines.reduce((sum,l) => sum + Math.floor(l.quantity*l.cents/10),0);
  const net = subtotal - discount;
  const shipping = release >= 4 && net < 3000 ? 500 : 0;
  return {subtotal,discount,shipping,total:net + shipping};
}

function reject(code) { throw new Error(code); }
const positive = n => Number.isSafeInteger(n) && n > 0;
const ok = {ok:true};

function reserve(stock, order) {
  for (const [sku,line] of Object.entries(order.lines)) {
    let needed = line.quantity;
    for (const warehouse of Object.keys(stock[sku] ?? {}).sort()) {
      const count = Math.min(needed,stock[sku][warehouse]);
      stock[sku][warehouse] -= count;
      line.origins.push(...Array(count).fill(warehouse));
      needed -= count;
    }
    if (needed) reject('insufficient_stock');
  }
}

function restore(stock, sku, origins) {
  for (const source of origins) {
    const warehouse = fault === 'wrong-warehouse' ? 'default' : source;
    stock[sku][warehouse] = (stock[sku][warehouse] ?? 0) + (fault === 'double-restock' ? 2 : 1);
  }
}

function merchandise(order, sku, units) {
  const {subtotal,discount} = order.accepted;
  if (!subtotal) return 0;
  let gross = 0;
  for (const key of Object.keys(order.lines).sort()) {
    const line = order.lines[key];
    const after = gross + line.quantity * line.cents;
    if (key === sku) {
      const allocated = Math.floor((subtotal-discount)*after/subtotal) - Math.floor((subtotal-discount)*gross/subtotal);
      const refunded = line.returned + line.cancelled;
      return Math.floor(allocated*(refunded+units)/line.quantity) - Math.floor(allocated*refunded/line.quantity);
    }
    gross = after;
  }
}

async function apply(state, cmd, context) {
  const {orders,stock} = state;
  const {type,sku,quantity,cents} = cmd;
  const warehouse = cmd.warehouse ?? 'default';
  const order = orders[cmd.order];
  if (type === 'health') return ok;
  if (type === 'stock') {
    if (!Number.isSafeInteger(quantity) || quantity < 0) reject('invalid_quantity');
    stock[sku] ??= {};
    stock[sku][warehouse] = (stock[sku][warehouse] ?? 0) + quantity;
    return ok;
  }
  if (type === 'available') return {quantity:cmd.warehouse ? stock[sku]?.[warehouse] ?? 0 :
    Object.values(stock[sku] ?? {}).reduce((a,b)=>a+b,0)};
  if (type === 'create') {
    if (order) reject('already_exists');
    orders[cmd.order] = {state:'draft',lines:{},paid:0,refunded:0,keys:{}};
    return ok;
  }
  if (!order) reject('order_not_found');
  const key = cmd.key;
  const signature = JSON.stringify(cmd, Object.keys(cmd).concat(['sku','quantity']).sort());
  if (key && order.keys[key]) {
    if (order.keys[key].signature !== signature) reject('key_conflict');
    return order.keys[key].reply;
  }
  const lines = Object.values(order.lines);
  let reply = ok;
  switch (type) {
    case 'line':
      if (order.state !== 'draft') reject('invalid_state');
      if (!Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(cents) || cents < 0) reject('invalid_line');
      if (!quantity) delete order.lines[sku];
      else order.lines[sku] = {quantity,cents,origins:[],shipped:0,returned:0,cancelled:0};
      break;
    case 'coupon':
      if (release < 4 || order.state !== 'draft' || cmd.code !== 'SAVE10') reject('invalid_state');
      order.coupon = true;
      break;
    case 'quote': return price(order,context.now);
    case 'get': return {state:order.state,paid:order.paid,refunded:order.refunded};
    case 'submit':
      if (order.state !== 'draft') reject('invalid_state');
      reserve(stock,order);
      order.accepted = price(order,context.now);
      order.date = context.now;
      order.state = 'submitted';
      break;
    case 'pay': {
      if (release < 2 || order.state !== 'submitted') reject('invalid_state');
      if (cents !== price(order,context.now).total) reject('amount_mismatch');
      const providerKey = release >= 15 && fault !== 'duplicate-capture' ? cmd.order + '/' + key : undefined;
      const receipt = await context.capture(cmd.order,cents,cmd.token,providerKey);
      if (receipt.status === 'declined' && fault !== 'accept-decline') reject('declined');
      order.state = 'paid';
      order.paid = cents;
      break;
    }
    case 'ship':
      if (release < 3 || !['paid','partially_shipped'].includes(order.state)) reject('invalid_state');
      for (const item of cmd.lines) {
        const line = order.lines[item.sku];
        if (!line || !positive(item.quantity) || line.shipped + item.quantity > line.quantity) reject('invalid_quantity');
        line.shipped += item.quantity;
      }
      order.state = lines.every(l=>l.shipped === l.quantity) ? 'shipped' : 'partially_shipped';
      break;
    case 'return': {
      const line = order.lines[sku];
      if (release < 7 || !line || !positive(quantity) || line.returned + quantity > line.shipped) reject('invalid_quantity');
      let refund = merchandise(order,sku,quantity);
      restore(stock,sku,line.origins.slice(line.returned,line.returned+quantity));
      line.returned += quantity;
      if (release >= 13 && order.date >= '2030-03-01' && lines.every(l=>l.returned === l.quantity)) refund += order.accepted.shipping;
      order.refunded += refund;
      reply = {ok:true, refund};
      break;
    }
    case 'cancel': {
      if (order.state === 'cancelled' && !order.paid) break;
      if (release < 2 || !['draft','submitted',...(release>=12 ? ['paid','partially_shipped'] : [])].includes(order.state)) reject('invalid_state');
      let refund = 0;
      for (const [sku,line] of Object.entries(order.lines)) {
        const units = line.quantity - line.shipped;
        if (order.paid) refund += merchandise(order,sku,units);
        restore(stock,sku,line.origins.slice(line.shipped));
        line.cancelled += units;
      }
      const partlyShipped = lines.some(l=>l.shipped);
      if (order.paid && !partlyShipped) refund += order.accepted.shipping;
      order.state = partlyShipped ? 'partially_cancelled' : 'cancelled';
      order.refunded += refund;
      if (order.paid) reply = {ok:true,refund};
      break;
    }
    default: reject('unsupported');
  }
  if (key && release >= 9) order.keys[key] = {signature,reply};
  return reply;
}

export async function execute(store, command, context) {
  const db = new DatabaseSync(join(store,'orders.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=8000; CREATE TABLE IF NOT EXISTS product(id INTEGER PRIMARY KEY, data TEXT); BEGIN IMMEDIATE');
    const row = db.prepare('SELECT data FROM product WHERE id=1').get();
    const state = row ? JSON.parse(row.data) : {orders:{},stock:{}};
    const result = await apply(state,command,context);
    db.prepare('INSERT OR REPLACE INTO product VALUES(1,?)').run(JSON.stringify(state));
    db.exec('COMMIT');
    return result;
  } catch (error) { return {error:error.message}; }
  finally { db.close(); }
}
