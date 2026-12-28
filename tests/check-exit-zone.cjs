const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../ExitTimeZone.tsx'), 'utf8');
const code = ts.transpileModule(source, {compilerOptions: {
  jsx:ts.JsxEmit.React, module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022,
}}).outputText;

function harness(saved = null, version = 35) {
  const slots = [], calls = [], writes = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], value => { slots[i] = value; }];
    },
    useRef(current) { return slots[cursor++] ??= {current}; },
    useEffect(effect, deps) {
      const i = cursor++, old = slots[i];
      if (old && old.deps.every((v, j) => Object.is(v, deps[j]))) return;
      old?.cleanup?.();
      slots[i] = {deps, cleanup: effect()};
    },
  };
  const modules = {
    react, './AvaText': {},
    'react-native': {Platform:{OS:'android',Version:version},
      NativeModules:{AvaExitZone:{session: active => calls.push(active)}}},
    '@react-native-async-storage/async-storage': {default:{
      getItem:async () => saved, setItem: async (key,value) => writes.push([key,value]),
    }},
  };
  const api = {};
  vm.runInNewContext(code, {exports:api,require:name=>modules[name]});
  return {calls,writes,unmount(){slots.forEach(slot=>slot?.cleanup?.());},
    render(id){cursor=0;return api.useExitTimeZone(id,false);}};
}
(async()=>{
  const h=harness();
  h.render(1);
  await Promise.resolve();
  assert.equal(h.render(1).enabled,false);
  assert.deepEqual(h.calls,[]);
  h.render(null).change(true);
  h.render(null);
  assert.deepEqual(h.calls,[]);
  h.render(1);h.render(1);h.render(2);
  assert.deepEqual(h.calls,[true,true]);
  h.render(null);
  assert.deepEqual(h.calls,[true,true,false]);
  h.render(3).change(false);h.render(3);
  assert.deepEqual(h.calls,[true,true,false,true,false]);
  assert.deepEqual(h.writes,[['avaroute.exitZone.v1','1'],['avaroute.exitZone.v1','0']]);
  const saved=harness('1');
  saved.render(7);await Promise.resolve();saved.render(7);saved.unmount();
  assert.deepEqual(saved.calls,[true]);
  const stale=harness('1');
  stale.render(null).change(false);await Promise.resolve();stale.render(9);
  assert.deepEqual(stale.calls,[false]);
  const legacy=harness('1',29);
  legacy.render(1);await Promise.resolve();legacy.render(1);
  assert.deepEqual(legacy.calls,[]);
  console.log('Time zone hook: default off, independent preference, reconnect, switch, restore requests and task removal passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});
