const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
let queued=[],shared='',alertArgs=null,resetCalls=0,resolveReset;
const native={NativeModules:{AvaTrafficHistory:{bounds(){},report(){},comparisonReport(){},manualReport(){},saveManual(){},deleteManual(){},liveReport(){},resetComparison(){resetCalls++;return new Promise(resolve=>{resolveReset=resolve;});}}},
  Alert:{alert:(...args)=>{alertArgs=args;}},
  StyleSheet:{create:x=>x,hairlineWidth:1},View:'View',Pressable:'Pressable',Switch:'Switch',Share:{share:async v=>{shared=v.message;}},AppState:{currentState:'active'}};
const react={
  createElement:(type,props,...children)=>({type,props,children}),
  useState:value=>[queued.length?queued.shift():value,()=>{}],
  useEffect:()=>{},useRef:value=>({current:value}),Fragment:'Fragment',
};
const mocks={react:{default:react,...react},'react-native':native,'react-native-svg':{default:'Svg',Path:'Path',Line:'Line',Rect:'Rect',Circle:'Circle'},'./AvaText':{Text:'Text',TextInput:'TextInput'},'./AvaTheme':{getLayoutTokens:()=>({})},'./AvaServiceAccount':{}};
const cache={};
function load(name){
  if(name in mocks)return mocks[name];
  if(cache[name])return cache[name];
  const file=fs.existsSync(name+'.ts')?name+'.ts':name+'.tsx';
  const e={};cache[name]=e;
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}}).outputText,{exports:e,require:load,Date});
  return e;
}
const {trafficPercent,formatTrafficPercent}=load('./DebugTraffic');
assert.equal(trafficPercent(100,125),25);
assert.equal(trafficPercent(100,75),-25);
assert.equal(trafficPercent(100,100),0);
assert.equal(trafficPercent(100,0),-100);
assert.equal(trafficPercent(25,75),200);
assert.equal(trafficPercent(0,0),null);
assert.equal(trafficPercent(0,33),null);
for(const n of [null,undefined,-1,Infinity,NaN,Number.MAX_SAFE_INTEGER+1,'1'])assert.equal(trafficPercent(n,100),null);
assert.equal(formatTrafficPercent(25),'+25.00%');
assert.equal(formatTrafficPercent(-25),'−25.00%');
assert.equal(formatTrafficPercent(0),'0.00%');
assert.equal(formatTrafficPercent(0.001),'+<0.01%');
assert.equal(formatTrafficPercent(-0.001),'−<0.01%');
assert.equal(formatTrafficPercent(null),'—');
function flatten(n){return n==null?[]:Array.isArray(n)?n.flatMap(flatten):typeof n==='object'?[n,...flatten(n.children)]:[];}
function content(n){return n==null||typeof n==='boolean'?'':Array.isArray(n)?n.map(content).join(''):typeof n==='object'?content(n.children):String(n);}
function uiRender(component,props,values){queued=values.slice();const result=component(props);assert.equal(queued.length,0);return flatten(result);}
const label='Percentage difference relative to phone';
const metric=(nodes,which)=>nodes.filter(n=>n.type==='Text'&&content(n).startsWith(which));
const defaults={language:'en',layoutTheme:'atlas'};
const now=Date.now();
const s={status:'matched',phoneAt:now,serverAt:now,duration:1000,up:10,down:1000,matchedPhone:100,matchedServer:125,intervals:2,gaps:0,localGaps:0};
const live=load('./AvaLiveTrafficPanel').default;
for(const [phone,server,expected] of [[100,125,'+25.00%'],[100,75,'−25.00%'],[100,100,'0.00%'],[0,0,'—'],[0,100,'—']]){
  const rows=uiRender(live,{...defaults,engine:'xray',connected:true,supported:true},[{engine:'xray',value:{...s,matchedPhone:phone,matchedServer:server}},now,false]);
  assert.equal(metric(rows,label).length,1);assert.ok(metric(rows,expected).length);
}
let rows=uiRender(live,{...defaults,engine:'xray',connected:true,supported:true},[{engine:'xray',value:{...s,intervals:0}},now,false]);
assert.equal(metric(rows,label).length,0);
const from='2026-12-19',to='2026-12-22';
const compared=[{day:from,phone:100,server:150,intervals:1,gaps:0},{day:'2026-12-20',phone:300,server:300,intervals:1,gaps:0},{day:'2026-12-21',phone:0,server:0,intervals:1,gaps:0},{day:to,phone:0,server:0,intervals:0,gaps:1}];
const history=load('./AvaTrafficHistoryPanel').default;
rows=uiRender(history,defaults,[{oldest:from,today:to},from,to,{from,to,rows:[],compared},false,false,false]);
assert.equal(metric(rows,label).length,4); // total and three days, not missing day
assert.equal(metric(rows,'+12.50%').length,1); // sum/total, not daily average
assert.ok(metric(rows,label).some(n=>content(n).includes('+50.00%')));
assert.ok(metric(rows,label).some(n=>content(n).includes('0.00%')));
assert.ok(metric(rows,label).some(n=>content(n).includes('—')));
rows.find(n=>n.type==='Pressable'&&content(n)==='Share comparison report').props.onPress();
assert.match(shared,/2026-12-19,100,150,50,1,0,50\n/);
assert.match(shared,/2026-12-21,0,0,0,1,0,\n/);
assert.match(shared,/2026-12-22,,,,0,1,$/);
const manual=load('./AvaManualTrafficPanel').default;
const phoneDays=new Map([[from,{up:40,down:60,samples:1,gaps:0}],['2026-12-20',{up:0,down:0,samples:1,gaps:0}],['2026-12-21',{up:50,down:50,samples:1,gaps:0}],[to,{up:40,down:60,samples:1,gaps:0}]]);
const manualEntries=[{from,to:from,server:150,sameScope:true},{from:'2026-12-20',to:'2026-12-20',server:10,sameScope:true},{from:to,to,server:100,sameScope:false},{from,to,server:375,sameScope:true}];
rows=uiRender(manual,{...defaults,from,to,phone:phoneDays,chart:()=>null},[manualEntries,'day',to,'','MB',false,false,'',false]);
const manualLabel='Estimated percentage difference relative to phone';
assert.equal(metric(rows,manualLabel).length,3); // unconfirmed entry omitted
assert.ok(metric(rows,manualLabel).some(n=>content(n).includes('+25.00%')));
assert.ok(metric(rows,manualLabel).some(n=>content(n).includes('+50.00%')));
assert.ok(metric(rows,manualLabel).some(n=>content(n).includes('—')));
rows.find(n=>n.type==='Pressable'&&content(n)==='Share manual report').props.onPress();
assert.match(shared,/2026-12-20,2026-12-20,10,true,0,10,\n/);
assert.match(shared,/2026-12-22,2026-12-22,100,false,,,\n/);
assert.match(shared,/2026-12-19,2026-12-22,375,true,300,75,25$/);
const session=load('./AvaDebug').AvaDebugPanel;
const counter={upBytes:500,downBytes:1000,at:1,session:'a'};
const debug={run:{engine:'xray',status:'finished',start:counter,end:{...counter,upBytes:600,at:10},serverStart:{bytes:1000,at:1},serverEnd:{bytes:1125,at:10},started:1,ended:10},events:[],hasAccount:true,canStart:true,connected:true,supported:true,engine:'xray'};
rows=uiRender(session,{...defaults,debug},['','',false]);
assert.equal(metric(rows,label).length,1);
assert.ok(metric(rows,'+25.00%').length);
rows=uiRender(live,{...defaults,language:'fa',engine:'xray',connected:true,supported:true},[{engine:'xray',value:s},now,false]);
assert.ok(metric(rows,'درصد اختلاف نسبت به گوشی').length);
const resetButton=rows.find(n=>n.props?.testID==='ava-comparison-reset');
assert.ok(resetButton);
resetButton.props.onPress();
assert.equal(resetCalls,0,'opening confirmation must not delete data');
assert.equal(alertArgs[2][0].style,'cancel');
assert.equal(alertArgs[2][1].style,'destructive');
alertArgs[2][1].onPress();
alertArgs[2][1].onPress();
assert.equal(resetCalls,1,'double confirmation must not trigger duplicate reset');
resolveReset(true);
console.log('Comparison reset UI: confirmation, cancellation option and double-click guard PASS');
console.log('Traffic percentage: sign, denominator, unknown/zero, weighted range totals, live/history/manual/capture render and report export PASS');
