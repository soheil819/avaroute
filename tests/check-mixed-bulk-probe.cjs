const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict');
let state; const react={useState(initial){state=initial;return [state,update=>state=typeof update==='function'?update(state):update]},useRef:v=>({current:v}),useEffect:f=>f(),useCallback:f=>f};
const exp={};vm.runInNewContext(ts.transpileModule(fs.readFileSync('useXrayBulkProbe.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exp,require:n=>n==='react'?react:undefined,setTimeout,clearTimeout});
(async()=>{
 let calls=[];let nativeActive=false;
 const hook=exp.useXrayBulkProbe(async profiles=>{assert.equal(nativeActive,false); calls.push(profiles.join(','));return profiles.map((_,i)=>10+i)});
 const native=(label,result)=>async()=>{assert.equal(nativeActive,false);nativeActive=true;calls.push(label);await Promise.resolve();nativeActive=false;return result};
 const plan=[{index:0,profile:'a'},{index:1,profile:'b'},{index:2,profile:null,nativeProbe:native('wg',22)},{index:3,profile:null},{index:4,profile:'c'},{index:5,profile:null,nativeProbe:native('ovpn',null)},{index:6,profile:'d'},{index:7,profile:null,nativeProbe:native('last',25)}];
 await hook.start(plan,'{}'); assert.deepEqual(calls,['a,b','wg','c','ovpn','d','last']); assert.equal(state.progress.total,8);assert.equal(state.progress.completed,8);assert.equal(state.results[2].status,'success');assert.equal(state.results[3].status,'unsupported');assert.equal(state.results[5].status,'unsupported');assert.equal(state.results[7].latencyMs,25);assert.equal(state.running,false);
 let release;let cleanup=false;const cancelHook=exp.useXrayBulkProbe(async()=>[12]);const running=cancelHook.start([{index:0,profile:null,nativeProbe:async cancelled=>{await new Promise(r=>release=r);assert.equal(cancelled(),true);cleanup=true;return 12}},{index:1,profile:'never'}],'{}');cancelHook.cancel();assert.equal(state.cancelling,true);release();await running;assert.equal(cleanup,true);assert.equal(state.results[1].status,'cancelled');assert.equal(state.running,false);
 // A failed shared batch must not hide good rows, and its negative rows
 // are rechecked individually; isolated DNS engines are never batched.
 let retryCalls=[];
 const retryHook=exp.useXrayBulkProbe(async profiles=>{
   retryCalls.push(profiles.join(','));
   if(profiles.length>1)return [12,-1,18];
   return [profiles[0]==='b'?31:44];
 });
 await retryHook.start([{index:0,profile:'a'},{index:1,profile:'b'},{index:2,profile:'c'},{index:3,profile:'dnst://test',isolated:true},{index:4,profile:'d'}],'{}');
 assert.deepEqual(retryCalls,['a,b,c','b','dnst://test','d']);
 assert.equal(state.results[1].latencyMs,31);assert.equal(state.progress.completed,5);
 assert.equal(state.running,false);
 // Rejected shared batch is retried in order and later rows still reach completion.
 const rejectedCalls=[];
 const rejected=exp.useXrayBulkProbe(async profiles=>{rejectedCalls.push(profiles.join(','));if(profiles.length>1)throw Error('IPC');return [profiles[0]==='bad'?-1:20]});
 await rejected.start([{index:0,profile:'bad'},{index:1,profile:'ok'},{index:2,profile:'last',isolated:true}],'{}');
 assert.deepEqual(rejectedCalls,['bad,ok','bad','ok','last']);assert.equal(state.results[0].status,'failure');assert.equal(state.results[2].status,'success');assert.equal(state.progress.completed,3);
 const accel={};
 const fastSet=fn=>setTimeout(fn,10);
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('useXrayBulkProbe.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:accel,require:n=>n==='react'?react:undefined,setTimeout:fastSet,clearTimeout});
 const timeCalls=[];let aborts=0;
 const watchdog=accel.useXrayBulkProbe(profiles=>{timeCalls.push(profiles.join(','));return profiles[0]==='stuck'?new Promise(()=>{}):Promise.resolve([17]);},()=>{aborts++;return Promise.resolve(true)});
 await watchdog.start([{index:0,profile:'stuck',isolated:true},{index:1,profile:'last',isolated:true}],'{}');
 assert.equal(aborts,1);assert.deepEqual(timeCalls,['stuck','last']);assert.equal(state.results[0].status,'failure');assert.equal(state.results[1].latencyMs,17);assert.equal(state.running,false);
 const unsafe=accel.useXrayBulkProbe(()=>new Promise(()=>{}),()=>Promise.resolve(false));
 await unsafe.start([{index:0,profile:'stuck',isolated:true},{index:1,profile:'next',isolated:true}],'{}');
 assert.equal(state.results[1].status,'cancelled'); assert.equal(state.running,false);
 console.log('Mixed-core queue, cancellations, isolated engines, failed-batch retries, and final row all passed.');
})().catch(err=>{console.error(err);process.exit(1)});
