#!/usr/bin/env node
// Fast transport for test-owned submissions. The rehearsal uses real Docker.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const measurement = require('./measurement.cjs');
const args = process.argv.slice(2);
const local = name=>path.join(__dirname,name);
const read = name=>fs.readFileSync(local(name),'utf8');
const put = (name,value)=>fs.writeFileSync(local(name),value);
const exists = name=>fs.existsSync(local(name));
const mode=exists('mode')?read('mode'):'';
const mount = target=>args.find(a=>a.includes(',dst='+target)||a.includes(',target='+target))?.split(',')[1].replace(/^(source|src)=/,'');
fs.appendFileSync(local('calls'),JSON.stringify(args)+'\n');
async function main() {
  if(args[0]==='build') {
    const folder=args.at(-1);
    if(args.some(a=>a.startsWith('DEPENDENCY_IMAGE='))) return measurement.build(folder);
    if(path.basename(folder)==='dependencies') {
      assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN,undefined);
      assert(!args.some(a=>a.includes('TOKEN')));
      assert(fs.readdirSync(folder).every(n=>['Dockerfile','package.json','package-lock.json','npm-shrinkwrap.json'].includes(n)));
      assert(fs.readFileSync(path.join(folder,'Dockerfile'),'utf8').includes('--ignore-scripts'));
      console.log('fixture-dependencies');
    } else console.log('sha256:fixture-image');
  } else if(args[0]==='run' && args.at(-2)===measurement.image) measurement.run(args);
  else if(args[0]==='run' && args.includes('--detach')) {
    if(mode==='unavailable') { console.error('engine offline');process.exitCode=125;return; }
    const name=args[args.indexOf('--name')+1];
    if(mount('/product')) put('product',mount('/product'));
    else if(mount('/submission')) {
      assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN,undefined);
      assert(args.includes('--network=none'));
      put(name,mount('/submission'));
    }
  } else if(args[0]==='exec' && args.includes('/client.mjs')) {
    const [name,, ,method,route,body]=args.slice(1);
    const parent=name.replace(/-client$/,'');
    let port;
    for(let i=0;i<100;i++) {
      if(exists(parent+'.port')) { port=read(parent+'.port');break; }
      await new Promise(r=>setTimeout(r,20));
    }
    try {
      if(!port) throw Error('Submitted service did not listen');
      if(method==='ready') return console.log('{}');
      const response=await fetch('http://127.0.0.1:'+port+route,{method,...(method==='POST'&&{headers:{'content-type':'application/json'},body})});
      console.log(JSON.stringify({status:response.status,body:await response.json().catch(()=>null)}));
    } catch(error) { console.log(JSON.stringify({error:String(error)})); }
  } else if(args[0]==='exec' && args[1]==='-d') {
    const name=args[2];
    const file=path.join(read(name),'src/service.ts');
    const script='import { createShop } from '+JSON.stringify(require('node:url').pathToFileURL(file).href)+'; import { writeFileSync } from "node:fs";const s=createShop().listen(0,"127.0.0.1",()=>writeFileSync('+JSON.stringify(local(name+'.port'))+',String(s.address().port)));';
    const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:'ignore',detached:true});
    put(name+'.pid',String(child.pid));
    child.unref();
  } else if(args.includes('--version')) console.log(mode==='wrong-version'?'invalid':'2.1.316 (Claude Code)');
  else if(args[0]==='exec' && args.includes('claude')) {
    const session=args[args.indexOf(args.includes('--resume')?'--resume':'--session-id')+1];
    const lines=createInterface({input:process.stdin})[Symbol.asyncIterator]();
    const prompt=JSON.parse((await lines.next()).value).message.content;
    const files=read('product');
    fs.appendFileSync(local('messages'),JSON.stringify({session,prompt})+'\n');
    if(!args.includes('--resume')) {
      const source=path.join(files,'src/service.ts');
      fs.appendFileSync(local('starts'),JSON.stringify({id:session,files,prompt,before:fs.readFileSync(source,'utf8')})+'\n');
      fs.appendFileSync(local('visible'),JSON.stringify(fs.readdirSync(files,{recursive:true}))+'\n');
      if(mode==='authored-releases') fs.writeFileSync(source,JSON.parse(read('submissions.json'))[prompt]);
      else if(mode!=='unchanged') {
        const fixture=await import(require('node:url').pathToFileURL(read('participant-module')).href);
        const n=fixture.releaseNumber(prompt);
        await fixture.implement(files,n,mode==='hardcoded'||(mode==='late-regression'&&n===2)?'hardcoded':'');
        if(mode!=='smoke-only') await fixture.improve(files,n);
        if(exists('changes')) fs.cpSync(local('changes'),files,{recursive:true});
      }
    }
    let events=read('turn').replaceAll('SESSION',session);
    const reportedModel = mode==='wrong-model' ? 'other-model' : args[args.indexOf('--model')+1];
    events=events.replaceAll('"claude-opus-5-5"',()=>JSON.stringify(reportedModel));
    if(mode==='wrong-model') events=events.replace('"is_error":false','"is_error":false,"total_cost_usd":0.125');
    if(mode==='incomplete') {events=events.replace('"is_error":false','"is_error":true');process.exitCode=1;}
    if(exists('infra-remaining') && Number(read('infra-remaining'))>0) {
      put('infra-remaining',String(Number(read('infra-remaining'))-1));
      events=events.replace('"is_error":false','"is_error":false,"total_cost_usd":0.125');process.exitCode=125;
    }
    if(mode==='asks' && !args.includes('--resume')) events=events.replace('"is_error":false','"is_error":false,"result":"Which format should I use: small or large? I recommend large."');
    else if(mode==='offers') events=events.replace('"is_error":false','"is_error":false,"result":"Implemented. Tests passed. Would you like examples?"');
    console.log(events);
    process.stdin.destroy();
  } else if(args[0]==='rm') {
    for(const name of args.slice(1)) if(exists(name+'.pid')) {try {process.kill(Number(read(name+'.pid')));} catch{} }
    if(mode==='stop-error') {console.error('Container stop failed');process.exitCode=1;}
  } else if(args[0]!=='kill') throw Error('Unexpected Docker operation '+args);
}
main().catch(error=>{console.error(error);process.exitCode=1;});
