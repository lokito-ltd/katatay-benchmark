#!/usr/bin/env node
// Local transport for known test products only. The real runner uses Docker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const measurement = require('./measurement.cjs');
const dir = __dirname;
const args = process.argv.slice(2);
const modeFile = path.join(dir, 'mode');
const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8') : '';
fs.appendFileSync(path.join(dir, 'calls'), JSON.stringify(args) + '\n');
const [command] = args;
if (command === 'run' && args.includes('--detach')) {
  assert.deepEqual(args.slice(-3), ['sha256:fixture-image', 'sleep', 'infinity']);
  const mount = args.find(arg => arg.startsWith('type=bind,source='));
  fs.writeFileSync(path.join(dir, 'product'), mount.slice('type=bind,source='.length).split(',target=')[0]);
} else if (command === 'run' && args.at(-2) === measurement.image) {
  measurement.run(args);
} else if (command === 'run') {
  if (mode === 'unavailable') { console.error('engine offline'); process.exit(125); }
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) throw new Error('Credential reached the evaluator');
  if (args.includes('/runtime/scenario.mjs')) {
    const engine = fs.readFileSync(path.join(dir,'real-evaluator-engine'),'utf8');
    const child = spawnSync(engine,args,{stdio:'inherit'});
    process.exit(child.status ?? 1);
  }
  const mounts = args.filter(arg => arg.startsWith('type=bind,src=')).map(arg => arg.slice(14).split(',dst=')[0]);
  const caller = fs.readFileSync(mounts[1], 'utf8').replace('/product/src/greeting.ts', path.join(mounts[0], 'src/greeting.ts'));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', caller, 'caller', ...args.slice(-2)], {stdio:'inherit'});
  process.exit(child.status ?? 1);
} else if (command === 'build' && args.length === 3 && args[1] === '-q') {
  measurement.build(args[2]);
} else if (command === 'build') {
  const context = args.at(-1);
  if (args.includes('katatay-orders:2.1.316')) {
    assert.equal(args[4],'-f');
    assert(fs.existsSync(args[5]));
    assert(fs.existsSync(path.join(context,'seed/src/orders.ts')));
  } else {
    assert.deepEqual(args.slice(0,-1),['build','-q','-t','katatay-farewell:2.1.316']);
    assert(fs.existsSync(path.join(context,'Dockerfile')));
  }
} else if (command === 'image') {
  assert.deepEqual(args.slice(0,-1), ['image','inspect','--format','{{.Id}}']);
  assert(['katatay-farewell:2.1.316','katatay-orders:2.1.316'].includes(args.at(-1)));
  console.log('sha256:fixture-image');
} else if (args.includes('--version')) {
  console.log(mode === 'wrong-version' ? 'unrecognized version' : '2.1.316 (Claude Code)');
} else if (command === 'exec') {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN !== 'local-fixture-token') throw new Error('Missing test credential');
  const id = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id') + 1];
  if (!args.includes('--resume') && fs.existsSync(path.join(dir,'order-releases.json'))) {
    require('./orders-participant.cjs').submit(fs.readFileSync(path.join(dir,'product'),'utf8'),args.at(-1));
  } else if (!args.includes('--resume')) {
    const files = fs.readFileSync(path.join(dir, 'product'), 'utf8');
    const source = path.join(files, 'src/greeting.ts');
    const before = fs.readFileSync(source, 'utf8');
    const prompt = args.at(-1);
    fs.appendFileSync(path.join(dir, 'starts'), JSON.stringify({ id, files, prompt, before }) + '\n');
    if (mode === 'authored-releases') {
      const submissions = JSON.parse(fs.readFileSync(path.join(dir, 'submissions.json'), 'utf8'));
      assert(Object.hasOwn(submissions, prompt));
      fs.appendFileSync(path.join(dir, 'visible'), JSON.stringify(fs.readdirSync(files, {recursive:true})) + '\n');
      fs.writeFileSync(source, submissions[prompt]);
    } else if (prompt.includes('Second change (')) {
      let revised = mode === 'keep-world' ? before : before.replace("name || 'world'", "name || 'friend'");
      if (mode === 'greeting-regression') revised = revised.replace('Hello, world!', 'Hello, everybody!');
      fs.writeFileSync(source, revised);
    } else {
      const fallback = mode === 'wrong-fallback' ? 'everybody' : 'world';
      fs.appendFileSync(source, "\nexport function farewell(name, phrase = 'Goodbye') { return phrase + ', ' + (name || '" + fallback + "') + '!'; }\n");
    }
  }
  if (args.includes('--resume') && fs.existsSync(path.join(dir, 'changes'))) {
    fs.cpSync(path.join(dir, 'changes'), fs.readFileSync(path.join(dir, 'product'), 'utf8'), { recursive: true });
  }
  const events = fs.readFileSync(path.join(dir, 'turn'), 'utf8').replaceAll('SESSION', id)
    .replace('claude-opus-5-5',mode === 'wrong-model' ? 'other-model' : args[args.indexOf('--model') + 1]);
  if (mode === 'incomplete') { console.log(events.replace('"is_error":false', '"is_error":true')); process.exit(1); }
  console.log(events);
} else if (command === 'rm' && mode === 'stop-error') {
  console.error('Container stop failed');
  process.exit(1);
} else if (!['rm','kill'].includes(command)) throw new Error('Unexpected Docker operation');
