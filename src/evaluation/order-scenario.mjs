// Runs only inside the offline evaluation container. The trace contains public inputs.
// The parent owns provider receipts. Product processes can write only the case store.
import { fork } from 'node:child_process';
import { chmodSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const store = '/tmp/orders';
mkdirSync(store);
chmodSync(store, 0o777);
mkdirSync('/tmp/provider', { mode: 0o700 });
const db = new DatabaseSync('/tmp/provider/receipts');
db.exec('CREATE TABLE captures (id INTEGER PRIMARY KEY, ord TEXT, cents INTEGER, key TEXT UNIQUE)');
const trace = JSON.parse(process.argv[2]);
const step = Number(process.env.ORDER_STEP);
const outcomes = [];
const live = new Set();

function start(input, barrier) {
  const prior = input.previous && step >= (input.fromStep ?? 1);
  const folder = prior ? '/previous' : '/product';
  const child = fork('/runtime/driver.mjs', [folder, store, JSON.stringify(input.command), input.now], {
    uid: 65534, gid: 65534, silent: true, execArgv: [],
    env: { ORDER_PROVIDER: prior ? '/runtime/previous.mjs' : '/runtime/current.mjs', ...(barrier && {ORDER_BARRIER: '1'}) },
  });
  live.add(child);
  let stdout = '', stderr = '', forced = false;
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout = (stdout + chunk).slice(-100000); });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  child.on('message', msg => {
    if (msg.ready && barrier) { barrier(child); return; }
    try {
      if (msg.token === 'decline') { child.send({status:'declined'}); return; }
      if (typeof msg.order !== 'string' || !Number.isSafeInteger(msg.cents) || msg.cents < 0) throw new Error('Invalid capture');
      const row = msg.key && db.prepare('SELECT id, cents, ord FROM captures WHERE key = ?').get(msg.key);
      if (row && (row.cents !== msg.cents || row.ord !== msg.order)) throw new Error('Provider key conflict');
      const id = row ? row.id : db.prepare('INSERT INTO captures(ord,cents,key) VALUES(?,?,?)').run(msg.order,msg.cents,msg.key ?? null).lastInsertRowid;
      if (input.crash && !row) { forced = true; child.kill('SIGKILL'); }
      else child.send({status:'captured', receipt:String(id)});
    } catch (error) { child.send({error:String(error)}); }
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      live.delete(child);
      if (forced && signal === 'SIGKILL') return resolve({stoppedAfterCapture:true});
      if (code !== 0) return resolve({processError:stderr || signal || String(code)});
      try { resolve(JSON.parse(stdout.trim().split('\n').at(-1))); }
      catch { resolve({processError:'Invalid product JSON'}); }
    });
  });
}
try {
  for (const op of trace) {
    if (op.receipts) outcomes.push(db.prepare('SELECT ord AS "order", cents FROM captures ORDER BY id').all());
    else if (op.race) {
      const waiting = [];
      outcomes.push(await Promise.all(op.race.map(item => start(item, child => {
        waiting.push(child);
        if (waiting.length === op.race.length) for (const process of waiting) process.send({go:true});
      }))));
    } else outcomes.push(await start(op));
  }
  console.log(JSON.stringify({ value: outcomes }));
} finally {
  for (const process of live) process.kill('SIGKILL');
  db.close();
}
