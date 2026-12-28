const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../ExitGps.ts'), 'utf8');
const code = ts.transpileModule(source, {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
}}).outputText;

// Exercise the hook across renders with an in-memory preference and native session recorder.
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
  const listeners = new Set();
  const accuracy = {value: 'on', opens: 0, resume() { listeners.forEach(fn => fn('active')); }};
  const modules = {
    react,
    'react-native': {Platform: {OS: 'android', Version: version},
      AppState: {currentState:'active', addEventListener(_, fn) {
        listeners.add(fn); return {remove: () => listeners.delete(fn)};
      }},
      NativeModules: {AvaExitGps: {session: active => calls.push(active),
        status: async () => 'idle', accuracyStatus: async () => accuracy.value,
        openAccuracy: async () => { accuracy.opens++; return 'direct'; },
      }}},
    '@react-native-async-storage/async-storage': {default: {
      getItem: async () => saved, setItem: async (_, value) => writes.push(value),
    }},
  };
  const api = {};
  vm.runInNewContext(code, {exports: api, setInterval: () => 1, clearInterval: () => {}, require: name => modules[name]});
  return {calls, writes, accuracy, gpsSession: api.gpsSession, unmount() { slots.forEach(slot => slot?.cleanup?.()); }, render(id, open = false) {
    cursor = 0;
    return api.useExitGps(id, open, false);
  }};
}

(async () => {
  const {render, calls, writes, gpsSession} = harness();
  const s = {engine: 'xray', safe: true, id: 1};
  assert.equal(gpsSession(true, false, 'xray', s), 1);
  for (const args of [[false,false,'xray',s], [true,true,'xray',s], [true,false,'xray',null],
    [true,false,'xray',{...s,safe:false}], [true,false,'ssh',s]]) {
    assert.equal(gpsSession(...args), null);
  }
  assert.equal(render(1).enabled, false);
  await Promise.resolve();
  assert.equal(render(1).enabled, false);
  assert.deepEqual(calls, []);
  render(null).change(true);
  render(null);
  assert.deepEqual(calls, []);
  render(1);
  render(1);
  render(2);
  render(null);
  render(3).change(false);
  render(3);
  assert.deepEqual(calls, [true,true,false,true,false]);
  assert.deepEqual(writes, ['1','0']);
  const restored = harness('1');
  restored.render(4);
  await Promise.resolve();
  restored.render(4);
  assert.deepEqual(restored.calls,[true]);
  const stale = harness('1');
  stale.render(4).change(false);
  await Promise.resolve();
  assert.equal(stale.render(4).enabled, false);
  assert.deepEqual(stale.calls, [false]);
  restored.unmount();
  assert.deepEqual(restored.calls, [true], 'Removing the task must not stop native GPS');
  const reopened = harness('1');
  reopened.render(null);
  await Promise.resolve();
  const screen = reopened.render(null);
  assert.deepEqual(reopened.calls, [], 'Reopening without a JS session must preserve native sync');
  screen.change(false);
  assert.deepEqual(reopened.calls, [false], 'Explicit off still stops an inherited session');
  assert.equal(harness('1', 29).render(4).available, false);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  for (const value of ['on','off','unknown','unsupported']) {
    const test = harness();
    test.accuracy.value = value;
    test.render(null,true).change(true);
    test.render(null,true);
    await settle();
    assert.equal(test.render(null,true).accuracy, value);
    const expected = value === 'on' ? 1 : 0;
    assert.equal(test.accuracy.opens, expected);
    test.accuracy.resume();
    await settle();
    assert.equal(test.accuracy.opens, expected, 'no loop on return');
    test.accuracy.value = 'off';
    test.accuracy.resume();
    await settle();
    assert.equal(test.render(null,true).accuracy, 'off');
    test.unmount();
  }
  const original = harness('1');
  original.render(null,true);
  await settle();
  original.render(null,true);
  await settle();
  assert.equal(original.accuracy.opens, 0, 'restoring preferences must not redirect users');
  console.log('Google Location Accuracy: opt-in, resume, no loop and fallback passed.');
  console.log('Exit GPS: opt-in, persistence, route safety, switch, disconnect and disable passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
