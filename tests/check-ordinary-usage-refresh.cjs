const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const ex={},hwid={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../AvaHwidErrors.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,{exports:hwid,require:()=>({ui:(_lang,_fa,en)=>en})});
let snapshot=null, deps, cleanup, listener, timer, timerMs;
const AppState={currentState:'active',addEventListener(_,f){listener=f;return {remove(){listener=null;}}}};
const pending=[];
const react={
  useState(){return [snapshot,update=>{snapshot=typeof update==='function'?update(snapshot):update;}];},
  useEffect(f,d){if(!deps||d.some((v,i)=>v!==deps[i])){cleanup?.();deps=d;cleanup=f();}},
};
const NativeModules={AvaXray:{queryOrdinarySubscriptionUsage(url){return new Promise((resolve,reject)=>pending.push({url,resolve,reject}));}}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../useOrdinaryUsageRefresh.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText,{exports:ex,require:n=>n==='react'?react:n==='./AvaHwidErrors'?hwid:{NativeModules,AppState},Date,
  setInterval:(fn,ms)=>{timer=fn;timerMs=ms;return 1;},clearInterval:()=>{timer=null;}});
const render=ex.useOrdinaryUsageRefresh;
const state=s=>{AppState.currentState=s;listener?.(s);};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  render('https://example.test/a','cached');
  assert.equal(pending.length,1,'fresh request on cold entry');
  assert.equal(snapshot.checking,true);
  assert.equal(snapshot.header,'cached');
  pending.shift().resolve('fresh');
  await tick();
  assert.equal(snapshot.header,'fresh');
  assert.ok(snapshot.checkedAt>0);
  assert.equal(timerMs,60_000);
  timer();
  assert.equal(pending.length,1,'auto refresh while the card is visible');
  timer();assert.equal(pending.length,1,'no overlapping periodic request');
  pending.shift().resolve('automatic');await tick();
  assert.equal(snapshot.header,'automatic');
  timer();pending.shift().resolve(null);await tick();
  assert.equal(snapshot.header,'automatic','missing server data preserves last good values');
  assert.equal(snapshot.failed,true);
  state('active');
  assert.equal(pending.length,0,'duplicate active events do not fetch');
  state('background');timer();assert.equal(pending.length,0,'no background card request');state('active');
  assert.equal(pending.length,1,'refresh upon returning to the app');
  pending.shift().reject(new Error('offline'));
  await tick();
  assert.equal(snapshot.header,'automatic');
  assert.equal(snapshot.failed,true,'retained values are identified as not fresh');
  timer();pending.shift().reject({code:'E_HWID_LIMIT'});await tick();
  assert.equal(snapshot.hwidError,'E_HWID_LIMIT');
  assert.equal(snapshot.header,'automatic');
  timer();pending.shift().resolve('recovered');await tick();assert.equal(snapshot.hwidError,null);
  state('background');state('active');
  const old=pending.shift();
  render('https://example.test/b',null);
  old.resolve('old subscription');
  await tick();
  assert.equal(snapshot.url,'https://example.test/b');
  assert.equal(snapshot.header,null);
  pending.shift().resolve(null);
  await tick();
  assert.equal(snapshot.checking,false);
  assert.equal(snapshot.failed,true);
  render('https://example.test/b',null,false);
  assert.equal(timer,null,'hidden card cancels periodic work');
  assert.equal(pending.length,0);
  render('',null);
  assert.equal(pending.length,0,'no selected subscription means no request');
  console.log('Cold entry, 60-second refresh, no overlap/background/hidden requests, stale fallback and profile switch verified.');
})().catch(err=>{console.error(err);process.exitCode=1;});
