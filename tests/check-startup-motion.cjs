// Astra startup animation regression check: real app types plus mocked RN lifecycle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const ts = require(require.resolve('typescript', { paths: [root] }));
const name = 'AvaStartupMotion.tsx';
const src = fs.readFileSync(path.join(root, name), 'utf8');
const virtual = path.join(root, name);
assert(fs.existsSync(path.join(root, 'assets/avatun-logo.png')));

// Type-check the TSX as if it were in the app root. No symlink, copied module,
// emitted code, Metro process, device or network connection is needed.
const config = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, {
  ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw Error(d.messageText); },
});
const options = { ...config.options, noEmit: true, incremental: false, typeRoots: [path.join(root, 'node_modules/@types')] };
const host = ts.createCompilerHost(options);
const read = host.readFile, exists = host.fileExists;
host.fileExists = f => path.resolve(f) === virtual || exists(f);
host.readFile = f => path.resolve(f) === virtual ? src : read(f);
const program = ts.createProgram([virtual], options, host);
const errors = ts.getPreEmitDiagnostics(program);
assert(!errors.length, ts.formatDiagnosticsWithColorAndContext(errors, host));
console.log('PASS TypeScript with app tsconfig, real React Native declarations and AvaTheme');

const js = ts.transpileModule(src, { compilerOptions: {
  jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
}}).outputText;
function mount() {
  let cleanup, listener, resolve, reject, clock, config, stopped = false, removed = false;
  const preference = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: create => [create()], useMemo: create => create(),
    useEffect: effect => { cleanup = effect(); },
  };
  const native = {
    View: 'View', Image: 'Image', StyleSheet: { create: s => s }, Easing: { linear: t => t },
    AccessibilityInfo: {
      addEventListener(event, callback) {
        assert.equal(event, 'reduceMotionChanged');
        listener = callback;
        return { remove() { removed = true; } };
      },
      isReduceMotionEnabled: () => preference,
    },
    Animated: {
      View: 'Animated.View',
      Value: class {
        constructor(t) { clock = this; this.t = t; }
        setValue(t) { this.t = t; }
        interpolate(spec) { return spec; }
      },
      timing(value, spec) {
        assert.equal(clock, value);
        return { start() { assert(!config); config = spec; }, stop() { stopped = true; } };
      },
    },
  };
  const lib = { react, 'react-native': native, './assets/avatun-logo.png': 'logo' };
  const exports = {};
  vm.runInNewContext(js, { exports, require: key => { assert(key in lib); return lib[key]; } });
  const tree = exports.default({ palette: { page: '#07100f', accent: '#23ddc6' } });
  const [orbit, mark] = tree.children;
  assert.equal(mark.children[0].props.source, 'logo');
  assert.equal(mark.children[0].props.fadeDuration, 0);
  return { tree, resolve, reject, listener, cleanup, clock, orbit, mark,
    get config() { return config; }, get stopped() { return stopped; }, get removed() { return removed; } };
}

async function check() {
  const running = mount();
  assert.equal(running.config, undefined);
  running.resolve(false);
  await Promise.resolve();
  const config = running.config;
  assert(config.useNativeDriver && !config.isInteraction);
  assert.equal(config.duration, 1000);
  assert.equal(config.toValue, 1000);
  assert.equal(config.easing(.6), .6);
  const orbit = running.orbit.props.style[1], logo = running.mark.props.style;
  const scale = logo.transform[0].scale;
  for (const spec of [scale, orbit.opacity, orbit.transform[0].scale, orbit.transform[1].rotate]) {
    assert.equal(spec.inputRange.length, spec.outputRange.length);
    assert.equal(spec.inputRange[0], 0);
    assert.equal(spec.inputRange.at(-1), 1000);
    assert(spec.inputRange.every((t, i, a) => !i || t > a[i - 1]));
  }
  assert.equal(scale.outputRange[0], 1);
  assert.equal(scale.outputRange.at(-1), 1);
  assert.equal(orbit.opacity.outputRange[0], 0);
  assert.equal(orbit.opacity.outputRange.at(-1), 0);
  running.listener(true);
  assert(running.stopped && running.clock.t === 1000);
  running.listener(false);
  running.cleanup();
  assert(running.removed);
  for (const mode of ['enabled', 'read error', 'changed before read', 'unmount before read']) {
    const test = mount();
    if (mode === 'unmount before read') test.cleanup();
    if (mode === 'changed before read') test.listener(true);
    if (mode === 'read error') test.reject(Error('Unavailable'));
    else test.resolve(mode === 'enabled');
    await Promise.resolve();
    assert.equal(test.config, undefined);
    assert.equal(test.clock.t, mode === 'unmount before read' ? 0 : 1000);
    if (!test.removed) test.cleanup();
    assert(test.removed);
  }
  console.log('PASS native timing config, keyframes, Reduce Motion, errors, race and cleanup (mock lifecycle)');
}
if (require.main === module) check().catch(e => { console.error(e); process.exitCode = 1; });
module.exports = mount;
