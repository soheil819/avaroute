const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTsx(file, { requireFn, setTimeoutFn, clearTimeoutFn, setIntervalFn, clearIntervalFn } = {}) {
  const exports = {};
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const ctx = {
    exports,
    require: requireFn,
    console,
    setTimeout: setTimeoutFn || setTimeout,
    clearTimeout: clearTimeoutFn || clearTimeout,
    setInterval: setIntervalFn || setInterval,
    clearInterval: clearIntervalFn || clearInterval,
  };
  vm.runInNewContext(out, ctx);
  return exports;
}

function createHarness() {
  const states = [];
  const refs = [];
  const effects = [];
  const cleanups = [];
  const intervals = [];
  let nextIntervalId = 1;
  let stateUpdates = 0;
  let hookIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;

  const React = {
    __esModule: true,
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: ({ children }) => children,
    useState: (init) => {
      const idx = hookIdx++;
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init;
      const set = (updater) => {
        const next = typeof updater === 'function' ? updater(states[idx]) : updater;
        if (!Object.is(next, states[idx])) {
          stateUpdates += 1;
        }
        states[idx] = next;
      };
      return [states[idx], set];
    },
    useRef: (init) => {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useEffect: (fn, deps) => {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed = !prev || !deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]));
      effects[idx] = { fn, deps, changed };
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  };
  React.default = React;

  return {
    React,
    setIntervalFn: (fn, ms) => {
      const id = nextIntervalId++;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearIntervalFn: (id) => {
      const entry = intervals.find((x) => x.id === id);
      if (entry) entry.cleared = true;
    },
    render(Component, props) {
      hookIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      const out = Component(props);
      for (let i = 0; i < effects.length; i += 1) {
        if (effects[i]?.changed) {
          effects[i].changed = false;
          if (cleanups[i]) cleanups[i]();
          const c = effects[i].fn();
          cleanups[i] = typeof c === 'function' ? c : undefined;
        }
      }
      return out;
    },
    cleanupAll() {
      while (cleanups.length) {
        const c = cleanups.pop();
        if (typeof c === 'function') c();
      }
    },
    activeIntervals: () => intervals.filter((x) => !x.cleared),
    getStateUpdates: () => stateUpdates,
    resetStateUpdates: () => { stateUpdates = 0; },
    getStates: () => [...states],
  };
}

const flush = () => new Promise((r) => setImmediate(r));
const flattenTree = (node) => {
  if (!node) return [];
  if (Array.isArray(node)) return node.flatMap(flattenTree);
  if (typeof node !== 'object') return [];
  return [node, ...(node.children || []).flatMap(flattenTree)];
};

(async () => {
  // 1. LocalProxySettings: gated when active=false, deduplicates identical polls, survives transient failure & background AppState
  {
    let lanCalls = 0;
    let shouldFail = false;
    let currentLan = { supported: true, state: 'ready', addresses: ['192.168.1.42'], socks: 10808, http: 10809, username: 'ava', password: 'secret' };
    const appState = { currentState: 'active', listeners: [] };
    const h = createHarness();

    const rn = {
      Platform: { OS: 'android', Version: 33 },
      StyleSheet: { create: (x) => x, hairlineWidth: 1 },
      AppState: {
        get currentState() { return appState.currentState; },
        addEventListener: (_ev, cb) => {
          appState.listeners.push(cb);
          return { remove: () => {} };
        },
      },
      NativeModules: {
        AvaLocalProxy: {
          lanStatus: async () => {
            lanCalls += 1;
            if (shouldFail) throw new Error('transient');
            return { ...currentLan };
          },
        },
      },
      Pressable: 'Pressable',
      Switch: 'Switch',
      View: 'View',
    };

    const { default: LocalProxySettings } = loadTsx('LocalProxySettings.tsx', {
      setIntervalFn: h.setIntervalFn,
      clearIntervalFn: h.clearIntervalFn,
      requireFn: (id) => {
        if (id === 'react') return h.React;
        if (id === 'react-native') return rn;
        if (id === 'react-native-svg') return { __esModule: true, default: 'Svg', Path: 'Path' };
        if (id === './AvaText') return { ControlLabel: 'ControlLabel', Text: 'Text', TextInput: 'TextInput' };
        if (id === './AppLanguage') return { isRtlLanguage: () => false, ui: (_l, _f, e) => e };
        if (id === './ComponentTranslations') return { componentText: (_l, s) => s };
        if (id === './AvaTheme') return { getLayoutTokens: () => ({ panel: '#111', panelAlt: '#222', raised: '#333', field: '#000', surface: '#fff', line: '#444', ink: '#fff', muted: '#aaa', accent: '#0f0', accentSoft: '#030', danger: '#f00', dangerSoft: '#300', controlRadius: 12, surfaceRadius: 16 }) };
        if (id === './XraySettings') return { useXraySettings: () => ({ localProxy: { enabled: true, lan: true, socks: 10808, http: 10809 }, setLocalProxy: () => {} }) };
        throw new Error('Unexpected require: ' + id);
      },
    });

    // Expand LocalProxySettings card first
    const tree0 = h.render(LocalProxySettings, { layoutTheme: 'neon', language: 'en', active: false });
    const disclosure = flattenTree(tree0).find((n) => n.type === 'Pressable' && n.props?.accessibilityState?.expanded === false);
    assert.ok(disclosure, 'LocalProxySettings must render an expandable disclosure');
    disclosure.props.onPress();

    // Hidden / inactive Settings tab even while card is expanded: zero polling
    h.render(LocalProxySettings, { layoutTheme: 'neon', language: 'en', active: false });
    await flush();
    assert.equal(lanCalls, 0, 'LocalProxySettings must not probe lanStatus when inactive');
    assert.equal(h.activeIntervals().length, 0, 'LocalProxySettings must not schedule polling when inactive');

    // Activated: initial probe populates lanStatus, no spurious second-tick update when unchanged
    h.render(LocalProxySettings, { layoutTheme: 'neon', language: 'en', active: true });
    await flush();
    assert.equal(lanCalls, 1, 'LocalProxySettings should probe once upon becoming active');
    assert.equal(h.activeIntervals().length, 1, 'LocalProxySettings should register one polling interval when active');

    h.resetStateUpdates();
    await h.activeIntervals()[0].fn();
    await flush();
    assert.equal(lanCalls, 2, 'Polling interval fires when active & foreground');
    assert.equal(h.getStateUpdates(), 0, 'Identical lanStatus snapshot must NOT trigger a React state update/blink');

    // Background AppState suppresses interval polling
    appState.currentState = 'background';
    await h.activeIntervals()[0].fn();
    await flush();
    assert.equal(lanCalls, 2, 'Background AppState must skip lanStatus polling');
    appState.currentState = 'active';

    // Transient native error preserves last valid lanStatus instead of collapsing card height to null
    shouldFail = true;
    await h.activeIntervals()[0].fn();
    await flush();
    assert.equal(lanCalls, 3);
    const statesBeforeHide = h.getStates();
    assert.ok(statesBeforeHide.some((s) => s && typeof s === 'object' && Array.isArray(s.addresses) && s.addresses[0] === '192.168.1.42'), 'Transient lanStatus error must preserve last valid snapshot');

    // Deactivating clears interval
    h.render(LocalProxySettings, { layoutTheme: 'neon', language: 'en', active: false });
    assert.equal(h.activeIntervals().length, 0, 'Deactivating LocalProxySettings must clear its interval');
    h.cleanupAll();
  }

  // 2. KillSwitchSettings: gated by active, AppState-guarded, equality-deduped
  {
    let statusCalls = 0;
    const appState = { currentState: 'active' };
    const h = createHarness();
    const { default: KillSwitchSettings } = loadTsx('KillSwitchSettings.tsx', {
      setIntervalFn: h.setIntervalFn,
      clearIntervalFn: h.clearIntervalFn,
      requireFn: (id) => {
        if (id === 'react') return h.React;
        if (id === 'react-native') return {
          Alert: { alert: () => {} },
          NativeModules: {
            AvaAndroidSetup: {
              killSwitchStatus: async () => {
                statusCalls += 1;
                return { supported: true, enabled: false, alwaysOn: false };
              },
              openKillSwitchSettings: async () => true,
            },
          },
          Platform: { OS: 'android', Version: 33 },
          Pressable: 'Pressable',
          StyleSheet: { create: (x) => x },
          Switch: 'Switch',
          View: 'View',
          AppState: {
            get currentState() { return appState.currentState; },
            addEventListener: () => ({ remove: () => {} }),
          },
        };
        if (id === './AvaText') return { ControlLabel: 'ControlLabel', Text: 'Text' };
        if (id === './AppLanguage') return { isRtlLanguage: () => false, ui: (_l, _f, e) => e };
        if (id === './AvaTheme') return { getLayoutTokens: () => ({ panel: '#111', panelAlt: '#222', raised: '#333', line: '#444', ink: '#fff', muted: '#aaa', accent: '#0f0', accentSoft: '#030', surface: '#fff', danger: '#f00', dangerSoft: '#300', controlRadius: 12, surfaceRadius: 16 }) };
        throw new Error('Unexpected require: ' + id);
      },
    });

    h.render(KillSwitchSettings, {
      p: { panel: '#111', panelAlt: '#222', raised: '#333', line: '#444', ink: '#fff', muted: '#aaa', accent: '#0f0', accentSoft: '#030', surface: '#fff', danger: '#f00', dangerSoft: '#300', controlRadius: 12, surfaceRadius: 16 },
      language: 'en',
      active: false,
    });
    await flush();
    assert.equal(statusCalls, 0, 'KillSwitchSettings must not poll when inactive');
    assert.equal(h.activeIntervals().length, 0);

    h.render(KillSwitchSettings, {
      p: { panel: '#111', panelAlt: '#222', raised: '#333', line: '#444', ink: '#fff', muted: '#aaa', accent: '#0f0', accentSoft: '#030', surface: '#fff', danger: '#f00', dangerSoft: '#300', controlRadius: 12, surfaceRadius: 16 },
      language: 'en',
      active: true,
    });
    await flush();
    assert.equal(statusCalls, 1);
    assert.equal(h.activeIntervals().length, 1);
    h.resetStateUpdates();
    await h.activeIntervals()[0].fn();
    await flush();
    assert.equal(statusCalls, 2);
    assert.equal(h.getStateUpdates(), 0, 'Identical kill-switch status must not re-render');
    h.cleanupAll();
  }

  // 3. AvaTrafficHistoryPanel: active-gated + silent background poll (zero busy blink & deduped result)
  {
    let reportCalls = 0;
    const sampleRows = [
      { day: '2026-12-07', engine: 'xray', up: 100, down: 200, samples: 1, gaps: 0 },
    ];
    const h = createHarness();
    const { default: AvaTrafficHistoryPanel } = loadTsx('AvaTrafficHistoryPanel.tsx', {
      setIntervalFn: h.setIntervalFn,
      clearIntervalFn: h.clearIntervalFn,
      requireFn: (id) => {
        if (id === 'react') return h.React;
        if (id === 'react-native') return {
          AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
          NativeModules: {
            AvaTrafficHistory: {
              bounds: async () => ({ oldest: '2026-11-01', today: '2026-12-07' }),
              report: async () => { reportCalls += 1; return JSON.parse(JSON.stringify(sampleRows)); },
              pickDate: async () => null,
            },
          },
          Pressable: 'Pressable',
          Share: { share: async () => {} },
          StyleSheet: { create: (x) => x, hairlineWidth: 1 },
          View: 'View',
        };
        if (id === './AvaText') return { Text: 'Text' };
        if (id === './AppLanguage') return { ui: (_l, _f, e) => e, isRtlLanguage: () => false, formatLocale: () => 'en' };
        if (id === './AvaTheme') return { getLayoutTokens: () => ({ panel: '#111', panelAlt: '#222', line: '#444', ink: '#fff', muted: '#aaa', accent: '#0f0', controlRadius: 12, surfaceRadius: 16 }) };
        if (id === './AvaManualTrafficPanel') return 'AvaManualTrafficPanel';
        if (id === './DebugTraffic') return {
          byteValue: (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0,
          trafficPercent: () => null,
          formatTrafficPercent: () => '—',
          trafficRangeTotals: () => ({ phone: 0, server: 0, difference: 0, intervals: 0, gaps: 0 }),
        };
        if (id === 'react-native-svg') return { __esModule: true, default: 'Svg', Svg: 'Svg', Line: 'Line', Polyline: 'Polyline', Path: 'Path', Circle: 'Circle', Rect: 'Rect' };
        throw new Error('Unexpected require: ' + id);
      },
    });

    h.render(AvaTrafficHistoryPanel, { language: 'en', layoutTheme: 'neon', active: false });
    await flush();
    // Re-render once bounds resolve so valid becomes true while active is still false
    h.render(AvaTrafficHistoryPanel, { language: 'en', layoutTheme: 'neon', active: false });
    await flush();
    const initialCalls = reportCalls;
    assert.equal(initialCalls, 0, 'AvaTrafficHistoryPanel must not query reports while inactive');
    assert.equal(h.activeIntervals().length, 0, 'AvaTrafficHistoryPanel must not schedule 5s background polls while inactive');

    h.render(AvaTrafficHistoryPanel, { language: 'en', layoutTheme: 'neon', active: true });
    await flush();
    assert.equal(reportCalls, initialCalls + 1, 'Activating Debug tab should load current traffic history');
    assert.equal(h.activeIntervals().length, 1);

    h.render(AvaTrafficHistoryPanel, { language: 'en', layoutTheme: 'neon', active: true });
    h.resetStateUpdates();
    await h.activeIntervals()[0].fn();
    await flush();
    assert.equal(reportCalls, initialCalls + 2);
    assert.equal(h.getStateUpdates(), 0, 'Silent background traffic history poll must not blink busy state or replace equal results');
    h.cleanupAll();
  }

  // 4. SharedSettings: notifies parent onSectionChange when switching sections
  {
    const sectionsSeen = [];
    const h = createHarness();
    const { default: SharedSettings } = loadTsx('SharedSettings.tsx', {
      requireFn: (id) => {
        if (id === 'react') return h.React;
        if (id === 'react-native') return {
          Keyboard: { dismiss: () => {} },
          KeyboardAvoidingView: 'KeyboardAvoidingView',
          Modal: 'Modal',
          Platform: { OS: 'android' },
          Pressable: 'Pressable',
          ScrollView: 'ScrollView',
          StyleSheet: { create: (x) => x, hairlineWidth: 1 },
          View: 'View',
          useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
        };
        if (id === 'react-native-svg') return { __esModule: true, default: 'Svg', Path: 'Path' };
        if (id === 'expo-status-bar') return { StatusBar: 'StatusBar' };
        if (id === 'react-native-safe-area-context') return { SafeAreaView: 'SafeAreaView' };
        if (id === './HeaderControl') return 'HeaderControl';
        if (id === './AvaText') return { avaFontFamily: 'Vazirmatn', ControlLabel: 'ControlLabel', kurdishFontFamily: 'Vazirmatn', Text: 'Text' };
        if (id === './AvaConnectionOrb') return { useReduceMotion: () => false };
        if (id === './AppLanguage') return { isRtlLanguage: () => false, languageChoices: [{ id: 'en', label: 'English' }, { id: 'fa', label: 'فارسی' }] };
        if (id === './AdminTranslations') return { adminUi: (_l, _f, e) => e };
        if (id === './ComponentTranslations') return { componentText: (_l, s) => s };
        if (id === './AvaTheme') return {
          colorSchemes: [],
          defaultColorScheme: 'teal',
          getLayoutTokens: () => ({
            page: '#07100f', panel: '#0d1c1a', panelAlt: '#10221f', raised: '#142a26', nav: '#071310',
            line: '#1d3935', ink: '#e8f7f2', muted: '#95ada7', accent: '#23ddc6', accentSoft: '#10332f',
            hero: '#0b2925', actionInk: '#041016', controlRadius: 14, surfaceRadius: 18, isDark: true,
          }),
        };
        throw new Error('Unexpected require: ' + id);
      },
    });
    const tree = h.render(SharedSettings, {
      visible: true,
      onClose: () => {},
      layoutTheme: 'neon',
      colorScheme: 'teal',
      onSelectTheme: () => {},
      language: 'en',
      onSelectLanguage: () => {},
      appTraffic: { type: 'View', props: {}, children: [] },
      debugPanel: { type: 'View', props: {}, children: [] },
      children: { type: 'View', props: {}, children: [] },
      onSectionChange: (s) => sectionsSeen.push(s),
    });
    await flush();
    const tabs = flattenTree(tree).filter((n) => n.type === 'Pressable' && n.props?.accessibilityRole === 'tab');
    assert.equal(tabs.length, 5, 'SharedSettings should expose 5 tabs when all slots are provided');
    tabs[1].props.onPress();
    tabs[4].props.onPress();
    assert.deepEqual(sectionsSeen.slice(-2), ['apps', 'debug'], 'SharedSettings must notify parent on tab switches');
    h.cleanupAll();
  }

  // 5. Static structural invariants across Workspace, App, HomeMap, XraySettings & Translations
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  const ws = read('VpnWorkspace.tsx');
  assert.match(ws, /onSectionChange=\{setSettingsSection\}/);
  assert.match(ws, /<LocalProxySettings[^>]*active=\{visible && settingsOpen && settingsSection === 'apps'\}/);
  assert.match(ws, /<AvaDebugPanel[^>]*active=\{visible && settingsOpen && settingsSection === 'debug'\}/);
  assert.match(ws, /<KillSwitchSettings[^>]*active=\{visible && settingsOpen && settingsSection === 'connection'\}/);
  assert.match(ws, /useExitGps\(verifiedSession,\s*visible && settingsOpen && settingsSection === 'connection'/);
  assert.match(ws, /useExitTimeZone\(verifiedSession,\s*visible && settingsOpen && settingsSection === 'connection'/);
  assert.match(ws, /sameStates\s*\(/);
  assert.match(ws, /sameDns\s*\(/);

  const homeMap = read('AvaHomeMap.tsx');
  assert.match(homeMap, /measuredRef/);

  const xray = read('XraySettings.tsx');
  assert.match(xray, /appIconsRef/);
  assert.doesNotMatch(xray, /useEffect\(\(\)=>\{\s*setAppIcons\(\{\}\);/);

  const appTsx = read('App.tsx');
  assert.match(appTsx, /useReduceMotion/);
  assert.doesNotMatch(appTsx, /tunnelInfoRow:[^}]*#3a6055|usageRow:[^}]*#3a6055|stateBlock:[^}]*#c9cabe/);

  const vpnT = read('VpnTranslations.ts');
  for (const needle of ['VPN connected, but the local proxy could not start.', 'Edit configuration', 'Resolver transport']) {
    assert.ok(vpnT.includes(needle), `VpnTranslations.ts missing ${needle}`);
  }
  const adminT = read('AdminTranslations.ts');
  for (const needle of ["'Neon'", "'Atlas'", "'Glass'", "'Debug'"]) {
    assert.ok(adminT.includes(needle), `AdminTranslations.ts missing ${needle}`);
  }
  const lang = read('AppLanguage.ts');
  assert.ok(lang.includes("'A new AvaRoute version is available'"));

  console.log('LocalProxy UI stability, polling gating, silent refresh, reduced-motion and translation checks passed.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
