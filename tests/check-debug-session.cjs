const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const compile=name=>ts.transpileModule(fs.readFileSync(name,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}}).outputText;
const counters={},debug={};
vm.runInNewContext(compile('DebugTraffic.ts'),{exports:counters,Set});
const slots=[];let idx=0;
const react={
  useState(initial){const i=idx++;if(!(i in slots))slots[i]=initial;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];},
  useRef(initial){const i=idx++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
  useEffect(){},
};
let nativeBytes=0,queries=[],results=[];
const NativeModules={AvaXray:{
  async trafficSnapshot(){nativeBytes+=100;return {upBytes:nativeBytes,downBytes:nativeBytes*2,session:'vpn1',at:nativeBytes};},
  async queryOrdinarySubscriptionUsage(url){queries.push(url);assert.ok(results.length,'unexpected query');const result=results.shift();if(result instanceof Error)throw result;return result;}
}};
const rn={NativeModules,StyleSheet:{create:x=>x},AppState:{currentState:'active'}};
const requires={'react':react,'react-native':rn,'./DebugTraffic':counters,'./AvaServiceAccount':{isAvaIssuedLink:()=>false}};
vm.runInNewContext(compile('AvaDebug.tsx'),{exports:debug,require:n=>requires[n]??{},setTimeout:f=>f(),Date});
const url='https://example.test/fixture';
const render=(subscription=url)=>{idx=0;return debug.useAvaDebug('xray','connected',subscription,'',null);};
const failure=Object.assign(new Error('private data'),{code:'E_SUB_NETWORK'});
(async()=>{
  results=[failure,failure];
  await render().start();
  assert.equal(render().run,null,'failed baseline never starts automatic capture');
  assert.equal(render().serverProblem,'network');
  assert.equal(queries.length,2);
  assert.ok(render().events.every(e=>!e.detail.includes('private data')));
  results=[failure,'upload=100;download=200'];
  await render().start();
  assert.equal(render().run.status,'running');
  assert.equal(render().run.serverStart.bytes,300);
  results=['upload=150;download=250'];
  await render().stop();
  assert.equal(render().run.status,'finished');
  assert.equal(render().run.serverEnd.bytes,400);
  assert.equal(counters.comparison(render().run.serverStart,render().run.serverEnd,300).difference,-200);
  results=[null,null];
  await render().start();
  assert.equal(render().serverProblem,'no-usage');
  const before=queries.length;
  await render().start(true);
  await render().stop();
  assert.equal(queries.length,before,'local-only start and stop never query service');
  assert.equal(render().run.serverStart,null);
  assert.equal(render().run.serverEnd,null);
  results=['upload=1;download=2'];
  await render().start();
  await render('https://example.test/other').stop();
  assert.equal(render().run.status,'interrupted','changing account invalidates comparison');
  console.log('Debug session entry point: failed start, fresh retry, complete totals, local-only and account switch PASS');
})().catch(err=>{console.error(err);process.exitCode=1;});
