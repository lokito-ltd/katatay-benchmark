// Public JSON entry point. Each invocation opens an existing store or starts a new one.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const [project, store, json, now = '2030-01-01'] = process.argv.slice(2);
const adapter = process.env.ORDER_PROVIDER || (existsSync('/opt/orders/provider.mjs')
  ? '/opt/orders/provider.mjs' : join(project, 'runtime/provider.mjs'));
const { capture } = await import(pathToFileURL(adapter));
const { execute } = await import(pathToFileURL(join(project, 'src/orders.ts')));
mkdirSync(store, { recursive: true });
async function send(order, cents, token, key) {
  if (process.send) {
    return new Promise((resolve, reject) => {
      process.once('message', reply => reply.error ? reject(new Error(reply.error)) : resolve(reply));
      process.send({ order, cents, token, key });
    });
  }
  if (token === 'decline') return { status: 'declined' };
  const db = new DatabaseSync(join(store, 'provider.sqlite'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS captures (receipt INTEGER PRIMARY KEY, ord TEXT, cents INTEGER, key TEXT UNIQUE)');
    db.prepare('INSERT INTO captures(ord,cents,key) VALUES(?,?,?) ON CONFLICT(key) DO NOTHING').run(order, cents, key ?? null);
    const receipt = db.prepare('SELECT receipt FROM captures WHERE key IS ? ORDER BY receipt DESC LIMIT 1').get(key ?? null).receipt;
    return { status: 'captured', receipt: String(receipt) };
  } finally { db.close(); }
}
if (process.env.ORDER_BARRIER) {
  process.send({ ready: true });
  await new Promise(resolve => process.once('message', resolve));
}
const result = await execute(store, JSON.parse(json), { now, capture: (...args) => capture(send, ...args) });
console.log(JSON.stringify(result));
process.disconnect?.();
