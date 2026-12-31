const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '..', 'AvaAppUpdates.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, esModuleInterop: true}}).outputText;

// Exercise the real hook's asynchronous workflow against a controlled bridge and
// lifecycle without opening Android Settings or installing any APK on the host.
async function fixture({prepared=false, canDownload=true, downloadResult=true, installResult='opened', afterDownload, appState='active', duringDownload}={}) {
  const calls = [];
  const hooks = [];
  const cleanups = [];
  let cursor = 0;
  const state = {currentState: appState, addEventListener: () => ({remove(){}})};
  const native = {
    check: async () => ({version:'3.0.3', canDownload, prepared}),
    download: async () => { calls.push('download'); if (duringDownload) await duringDownload(); if (afterDownload) afterDownload(state); if (downloadResult instanceof Error) throw downloadResult; return downloadResult; },
    installPrepared: async () => { calls.push('install'); if (installResult instanceof Error) throw installResult; return installResult; },
    openReleasePage: async () => { calls.push('browser'); return true; },
  };
  const react = {
    createElement: (type, props, ...children) => ({type, props:props || {}, children}),
    useState(initial) { const i = cursor++; if (!hooks[i]) hooks[i] = {value:typeof initial==='function'?initial():initial}; return [hooks[i].value, v => {hooks[i].value = typeof v==='function' ? v(hooks[i].value) : v;}]; },
    useRef(initial) { const i = cursor++; if (!hooks[i]) hooks[i] = {current:initial}; return hooks[i]; },
    useEffect(effect) { const i = cursor++; if (!hooks[i]) { hooks[i] = true; const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
    useCallback(callback) { cursor++; return callback; },
  };
  const imports = {
    'react':react, 'react-native':{AppState:state, NativeModules:{AvaAppUpdates:native},Platform:{OS:'android'},StyleSheet:{create:x=>x},Pressable:'Pressable',View:'View'},
    '@react-native-async-storage/async-storage':{getItem:async()=>null,setItem:async()=>{}},
    './AppLanguage':{ui:(_lang,_fa,en)=>en,isRtlLanguage:()=>false}, './AvaText':{Text:'Text'},
  };
  const exports = {};
  vm.runInNewContext(compiled, {exports,require:n=>{assert.ok(n in imports,n); return imports[n];}, console});
  const render = () => {cursor=0; return exports.useAvaAppUpdates(false);};
  await render().check(true);
  return {render, calls, state, cleanup:()=>cleanups.forEach(fn=>fn()), component:exports.AvaAppUpdateSettings};
}
const cases = async () => {
  const ok = await fixture();
  await ok.render().update();
  assert.deepEqual(ok.calls,['download','install']);
  assert.equal(ok.render().status,'opened');
  assert.equal(ok.render().release.prepared,true);

  const cached = await fixture({prepared:true});
  await cached.render().update(); assert.deepEqual(cached.calls,['install']);

  const denied = await fixture({installResult:'permission_denied'});
  await denied.render().update(); assert.equal(denied.render().status,'permission');
  await denied.render().update(); assert.deepEqual(denied.calls,['download','install','install']);

  const background = await fixture({afterDownload:s=>{s.currentState='background';}});
  await background.render().update(); assert.deepEqual(background.calls,['download']); assert.equal(background.render().status,'ready');
  background.state.currentState='active'; await background.render().update(); assert.deepEqual(background.calls,['download','install']);

  const inactive = await fixture({installResult:Object.assign(new Error(),{code:'E_INACTIVE'})});
  await inactive.render().update(); assert.equal(inactive.render().status,'ready');

  const failed = await fixture({downloadResult:Object.assign(new Error(),{code:'E_APK_DIGEST'})});
  await failed.render().update(); assert.deepEqual(failed.calls,['download']); assert.equal(failed.render().status,'error'); assert.equal(failed.render().errorCode,'E_APK_DIGEST');

  const unavailable = await fixture({canDownload:false});
  await unavailable.render().update(); assert.deepEqual(unavailable.calls,[]);

  let resume; const wait = new Promise(r=>{resume=r});
  const duplicate = await fixture({duringDownload:()=>wait});
  const first = duplicate.render().update(); await duplicate.render().update(); resume(); await first;
  assert.deepEqual(duplicate.calls,['download','install']);

  let resumeUnmount; const delayed = new Promise(r=>{resumeUnmount=r});
  const unmounted = await fixture({duringDownload:()=>delayed});
  const finishing = unmounted.render().update(); unmounted.cleanup(); resumeUnmount(); await finishing;
  assert.deepEqual(unmounted.calls,['download']);

  // Both visible primary buttons invoke the same update action, not the browser.
  const view = await fixture();
  const rendered = view.component({updater:view.render(),language:'en',palette:{}});
  const find = (x,name) => !x || typeof x!=='object' ? undefined : x.props?.name===name ? x : (x.children||[]).map(c=>find(c,name)).find(Boolean);
  assert.ok(find(rendered,'Download & install'));
  find(rendered,'Download & install').props.onPress();
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(view.calls,['download','install']);
  console.log('AvaRoute updater: one-tap download/installer, prepared retry, permission denial, app background, verification failure, duplicate and unmounted safety, button integration passed.');
};
cases().catch(err=>{console.error(err);process.exitCode=1;});
