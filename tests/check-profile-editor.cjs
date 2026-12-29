const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const transpile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const util={};vm.runInNewContext(transpile(fs.readFileSync('AvaProfileEditor.ts','utf8')),{exports:util});
const {editableUri,updateEditableUri}=util;
const raw='vless://test-uuid@edge.example.test:443?security=tls&sni=old.example.test&path=%2Fa#Original';
const uri=editableUri(raw);
assert.equal(updateEditableUri(uri,{host:'new.example.test',port:'8443'}),'vless://test-uuid@new.example.test:8443?security=tls&sni=old.example.test&path=%2Fa#Original');
assert.equal(editableUri('vless://test-uuid@:443').host,'');
assert.equal(editableUri('vless://id@[2001:db8::1]:443').host,'[2001:db8::1]');
assert.equal(editableUri('dnst://opaque'),null);
const ui=fs.readFileSync('VpnWorkspace.tsx','utf8');
const ast=ts.createSourceFile('VpnWorkspace.tsx',ui,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let save,refresh;
function walk(n){
  if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='saveConfigEdit')save=n.initializer.getText(ast);
  if(ts.isVariableDeclaration(n)&&n.name.getText(ast)==='importSubscription')refresh=n.initializer.getText(ast);
  ts.forEachChild(n,walk);
}walk(ast);
const original={kind:'VLESS',name:'Original',profile:raw};
const changed={kind:'VLESS',name:'Local name',profile:updateEditableUri(uri,{port:'8443'}),localEdit:true};
const other={kind:'VLESS',name:'Other',profile:raw+'2'};
const no=()=>{};
async function run(){
  let stored;let selection;let singleWrites=0;let visibleRows;
  const context={configEdit:{type:'subscription',index:0,id:'sub-id',url:'https://example.test/sub',row:original,original:raw,label:changed.name,value:changed.profile},native:{xray:{
    validateProfileEdit:async()=>({...changed,source:changed.profile}),
    rememberEditedSelection:async(...a)=>{stored=JSON.parse(a[2]);selection=a[3];return true;},
    saveSource:async()=>{singleWrites++;return {id:'single-id'};},
    listSaved:async()=>[],
  }},quickFingerprint:async()=>"a".repeat(64),lock:{current:false},savedBusy:false,probeBulk:{running:false},liveConnection:false,activeSaved:'sub-id',refetchUrl:'https://example.test/sub',rows:[original,other],selected:0,selectedNative:null,usage:null,setRows:r=>{visibleRows=r;},setSavedBusy:no,setConfigEditError:no,Keyboard:{dismiss:no},setDelays:no,setBulkResultsCurrent:no,setProbeDelay:no,setProbeFeedback:no,setMmdConnected:no,setMmdOpenVpnDraft:no,setError:no,setConfigEdit:no,setSaved:no,tx:(_a,b)=>b};
  const action=vm.runInNewContext(transpile('globalThis.action='+save+';'),context);
  await context.action();
  assert.equal(visibleRows[0].profile,changed.profile);
  assert.equal(visibleRows[0].name,changed.name);
  assert.equal(visibleRows[1],other);
  assert.deepEqual(stored,[{...changed,localEditKey:"a".repeat(64)},other]);
  assert.equal(selection,0);
  assert.equal(singleWrites,0);
  // Failure must not mutate visible list.
  visibleRows=undefined;context.native.xray.rememberEditedSelection=async()=>false;await context.action();assert.equal(visibleRows,undefined);
  // Standalone updates only the same saved profile, not the subscription.
  context.configEdit={type:'single',item:{id:'single-id',kind:'profile',label:'Old'},original:raw,label:'Local name',value:changed.profile};
  await context.action();assert.equal(singleWrites,1);
  // Refresh uses the upstream rows and keeps the selected original even after
  // a reorder; no edited payload is written to the subscription URL.
  let refreshedRows,refreshedSelection,cache;
  const refreshContext={...context,lock:{current:false},rows:stored,selected:0,selectedNative:null,
    selectedProfile:changed.profile,profile:'',cap:{xray:true},activeEngine:null,dnsLive:false,recentlySubmitted:{current:null},
    native:{xray:{importSubscription:async()=>({rows:[other,original],usage:null})}},
    setRows:r=>{refreshedRows=r;},setSelected:i=>{refreshedSelection=i;},
    keepSelection:async(_id,_url,list,index)=>{cache={list,index};},setLoadingSub:no,setSwipeRow:no,
    setActiveSaved:no,setRefetchUrl:no,setUsage:no,setSource:no,setSelectedNative:no,setVisibleRows:no,setProfile:no,
    setEngine:no,selectableUiEngine:x=>x,go:no,setPickingProfile:no,isAvaServiceLink:()=>false,
    quickFingerprint:async json=>JSON.parse(json)[1]==='Original'?'a'.repeat(64):'b'.repeat(64),
    selectSubscriptionDefault:(list,_cap,current)=>({engine:'xray',index:current.index??0,row:list[current.index??0]}),
  };
  vm.runInNewContext(transpile('globalThis.refresh='+refresh+';'),refreshContext);
  const result=await refreshContext.refresh('https://example.test/sub','sub-id');
  assert.equal(result.ok,true);assert.equal(refreshedSelection,1);
  assert.deepEqual(refreshedRows,[other,original]);
  assert.equal(cache.index,1);assert.equal(cache.list[1].profile,raw);
  assert.match(ui,/onLongPress=\{\(\)=>void openSaved\(item,true\)\}/);
  assert.match(ui,/onEdit=\{i=>void openRowEditor\(i\)\}/);
  console.log('Profile editor: URI fields, in-place local subscriber edit, selection, failed save and standalone save verified.');
}
run().catch(e=>{console.error(e);process.exit(1);});
