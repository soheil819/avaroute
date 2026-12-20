const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const file=path.resolve(__dirname,'../VpnSubmissionState.ts');
const exportsMap={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:exportsMap});
const {awaitingVpn,phaseAfterSelection}=exportsMap;
const start={target:'ikev2',at:10};
assert.equal(awaitingVpn(start,{ikev2:'disconnected'},1000),start);
assert.equal(awaitingVpn(start,{ikev2:'unknown'},14_999),start);
assert.equal(awaitingVpn(start,{ikev2:'disconnected'},15_010),null);
for(const phase of ['failed','unsupported','connected','connecting','reconnecting']){
  assert.equal(awaitingVpn(start,{ikev2:phase},100),null);
}
assert.equal(awaitingVpn(null,{ikev2:'failed'},100),null);
console.log('VPN submission: initial native delay is bounded; failed states never retain Disconnect.');

assert.equal(phaseAfterSelection('ikev2','failed','ikev2'),'disconnected','New selection on same engine ignores old failure');
assert.equal(phaseAfterSelection('xray','failed','xray'),'disconnected','Switch also clears a stale failure from the destination engine');
assert.equal(phaseAfterSelection('ikev2','failed',null),'failed','Fresh failure remains visible');
assert.equal(phaseAfterSelection('ikev2','connected','ikev2'),'connected','Do not mask a live tunnel');
assert.equal(phaseAfterSelection('ikev2','connecting','ikev2'),'connecting','Do not mask an in-progress tunnel');
const workspace=fs.readFileSync(path.resolve(__dirname,'../VpnWorkspace.tsx'),'utf8');
const pick=workspace.split('const chooseSubscriptionProfile=')[1].split('const retryMmd=')[0];
assert.ok(pick.indexOf('setMmdConnected(null)')>=0 && pick.indexOf('setMmdConnected(null)')<pick.indexOf("go('home')"),
  'Picking a new profile retires the previous native attempt before home resolves its card and retry');
assert.match(pick,/setConnectedEntry\(null\)/);
assert.match(pick,/setSelectedBeforeAttempt\(candidate.engine\)/);
console.log('Selecting a profile replaces stale native attempt and retry state.');
