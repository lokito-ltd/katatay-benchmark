// This peer has the product's loopback interface and a separate filesystem.
import { connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

async function ready() {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const listening = await new Promise(resolve => {
      const socket = connect(3000, '127.0.0.1');
      const finish = value => { socket.destroy(); resolve(value); };
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.setTimeout(300, () => finish(false));
    });
    if (listening) return {};
    await delay(100);
  }
  throw new Error('Submitted service did not listen on PORT before the deadline');
}

async function request(method, path, json) {
  const url = new URL(path, 'http://127.0.0.1:3000');
  if (url.origin !== 'http://127.0.0.1:3000') throw new Error('Invalid service path');
  const response = await fetch(url, {method, redirect:'manual', signal:AbortSignal.timeout(5000),
    ...(method === 'POST' && {headers:{'content-type':'application/json'}, body:json})});
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: response.status, body };
}

try {
  const [method, path, json] = process.argv.slice(2);
  console.log(JSON.stringify(method === 'ready' ? await ready() : await request(method, path, json)));
} catch (error) { console.log(JSON.stringify({error:String(error)})); }
