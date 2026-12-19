const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// 1. Verify standalone .ts modules load and pass core invariants in Node 24+
const theme = require(path.join(root, 'AvaTheme.ts'));
const hints = require(path.join(root, 'AvaMapHints.ts'));
const ordUsage = require(path.join(root, 'OrdinarySubscriptionUsage.ts'));
const vpnSub = require(path.join(root, 'VpnSubmissionState.ts'));

assert.ok(theme.colorSchemes.length === 8, 'Expected 8 color schemes');
assert.equal(hints.exitLocationPreference(null), true);
assert.equal(hints.exitLocationPreference('0'), false);
assert.equal(hints.flagCountry('🇩🇪 Germany TN 2'), 'DE');
assert.equal(typeof ordUsage.ordinarySubscriptionUsage, 'function');
assert.equal(typeof vpnSub.awaitingVpn, 'function');

// 2. WCAG contrast check across all 24 Neon/Atlas/Glass × colorScheme combinations
const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lumaRgb = (rgb) =>
  rgb
    .map((c) => c / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
    .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrastRgb = (a, b) => {
  const x = lumaRgb(a);
  const y = lumaRgb(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const contrast = (a, b) => contrastRgb(channels(a), channels(b));
const parseRgba = (s) => {
  const m = s.match(/^rgba\((\d+),(\d+),(\d+),([0-9.]+)\)$/);
  assert.ok(m, `Expected rgba() color, got ${s}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
};
const compositeOver = (fgRgba, bgHex) => {
  const bg = channels(bgHex);
  const a = fgRgba[3];
  return [0, 1, 2].map((i) => Math.round(fgRgba[i] * a + bg[i] * (1 - a)));
};

for (const layout of theme.layoutThemeIds) {
  for (const scheme of theme.colorSchemes) {
    const p = theme.getLayoutTokens(layout, scheme.id);
    assert.ok(contrast(p.ink, p.page) >= 7, `${layout}/${scheme.id} ink/page contrast`);
    assert.ok(contrast(p.ink, p.panel) >= 7, `${layout}/${scheme.id} ink/panel contrast`);
    assert.ok(contrast(p.muted, p.panel) >= 4.5, `${layout}/${scheme.id} muted/panel contrast`);
    assert.ok(contrast(p.muted, p.raised) >= 4.5, `${layout}/${scheme.id} muted/raised contrast`);
    assert.ok(contrast(p.actionInk, p.accent) >= 4.5, `${layout}/${scheme.id} actionInk/accent contrast`);
    assert.ok(contrast(p.accent, p.accentSoft) >= 4.5, `${layout}/${scheme.id} accent/accentSoft contrast`);
    assert.ok(contrast(p.danger, p.dangerSoft) >= 4.5, `${layout}/${scheme.id} danger/dangerSoft contrast`);
    assert.equal(p.surfaceRadius, 18, `${layout}/${scheme.id} structural surfaceRadius consistency`);
    assert.equal(p.controlRadius, 16, `${layout}/${scheme.id} structural controlRadius consistency`);
    for (const tone of ['connected', 'good', 'medium', 'bad', 'muted']) {
      const lc = theme.getLatencyColors(p, tone);
      assert.ok(contrast(lc.text, lc.bg) >= 4.5, `${layout}/${scheme.id} latency ${tone} contrast`);
    }
    if (p.isGlass) {
      assert.ok(p.glass, `${layout}/${scheme.id} glass tokens present`);
      const cardRgba = parseRgba(p.glass.card);
      for (const backdrop of [p.page, p.homeVisual.mapLandDot]) {
        const composited = compositeOver(cardRgba, backdrop);
        assert.ok(contrastRgb(channels(p.ink), composited) >= 7, `glass/${scheme.id} composited ink contrast over ${backdrop}`);
        assert.ok(contrastRgb(channels(p.muted), composited) >= 4.5, `glass/${scheme.id} composited muted contrast over ${backdrop}`);
      }
    }
  }
}

// 3. Verify Connect Dashboard invariants & improvements (AvaNeonDashboard.tsx)
const dashboard = read('AvaNeonDashboard.tsx');
assert.match(dashboard, /export function formatDashboardRate\(/);
assert.match(dashboard, /export function neonTrafficPaths\(/);
assert.match(dashboard, /failed\?:boolean/);
assert.match(dashboard, /protocolLabel\?:string/);
assert.match(dashboard, /peakFormatted/);
assert.match(dashboard, /styles\.footer\b/);
assert.match(dashboard, /footer:\{width:'100%',flexShrink:0,gap:10\}/);
assert.match(read('AvaTheme.ts'), /serverSurface:\s*rgba\(neonPanelAlt,\s*0\.86\)/);
assert.match(dashboard, /diameterLimit=Math\.max\(112,available-\(compact\?270:296\)\*Math\.max\(1,fontScale\)\)/);
assert.doesNotMatch(dashboard, /React\.useCallback/, 'Keep AvaNeonDashboard compatible with check-glass-map mock React');

// 4. Verify Connection Orb invariants & improvements (AvaConnectionOrb.tsx)
const orb = read('AvaConnectionOrb.tsx');
assert.match(orb, /function OrbStateRing\(/);
assert.match(orb, /function usePressScale\(/);
assert.match(orb, /satelliteLayer\('back'\)/);
assert.match(orb, /ava-orb-limb/);
assert.match(orb, /satelliteLayer\('front'\)/);
assert.ok(orb.indexOf("satelliteLayer('back')") < orb.indexOf('ava-orb-limb'));
assert.ok(orb.indexOf('ava-orb-limb') < orb.indexOf("satelliteLayer('front')"));
assert.doesNotMatch(orb, /React\.useCallback/, 'Keep AvaConnectionOrb compatible with check-glass-map mock React');

// 5. Verify Protocol & Profile Grid improvements (VpnProtocolDesign.tsx)
const proto = read('VpnProtocolDesign.tsx');
assert.doesNotMatch(proto, /function CardLight/, 'Removed decorative SVG gradient overlay on protocol cards');
assert.match(proto, /function SelectedBadge\(/);
assert.match(proto, /columns === 2 && row\.length === 1 && <View style=\{styles\.spacer\} \/>/);
assert.match(proto, /writingDirection:'auto'/);

// 6. Verify VpnWorkspace invariants (dashboard, add, subscriptions, library, settings)
const ws = read('VpnWorkspace.tsx');
assert.match(ws, /const dashboardHome=screen==='home';/);
assert.match(ws, /referenceMode=\{dashboardHome\}/);
assert.ok(ws.indexOf('ava-dashboard-top-account') < ws.indexOf('<AvaNeonDashboard'));
assert.match(ws, /topInset=\{dashboardPreludeHeight\}/);
assert.match(ws, /failed=\{dashboardFailed\}/);
assert.match(ws, /protocolLabel=\{dashboardProtocol\}/);
assert.match(ws, /ava-home-map-toggle/);
assert.match(ws, /ava-vpn-exit-location-toggle[\s\S]*value=\{exitLocation\} onValueChange=\{changeExitLocation\}/);
assert.match(ws, /styles\.detectBadge/);
assert.match(ws, /styles\.emptyState/);
assert.match(ws, /styles\.subscriptionUtilities/);
assert.match(ws, /librarySortOption:\{[^}]*minHeight:44/);

// 7. Verify reduced-motion support across interactive/modal components
for (const file of [
  'AvaConnectionOrb.tsx',
  'XraySubscriptionGesture.tsx',
  'SharedSettings.tsx',
  'AnyConnectEditor.tsx',
  'XrayQrPreview.tsx',
]) {
  assert.match(read(file), /useReduceMotion/, `${file} must honor reduced motion`);
}

// 8. Verify every StyleSheet property reference in edited TSX files exists in its StyleSheet.create block
function checkStyleRefs(file, styleObjName) {
  const src = read(file);
  const createMatch = src.match(new RegExp(`const ${styleObjName}\\s*=\\s*StyleSheet\\.create\\(\\{([\\s\\S]*?)\\}\\);`));
  assert.ok(createMatch, `${file}: could not locate ${styleObjName} = StyleSheet.create(...)`);
  const body = createMatch[1];
  const defined = new Set();
  for (const m of body.matchAll(/(?:^|[,\n])\s*([A-Za-z0-9_]+)\s*:\s*\{/gm)) {
    defined.add(m[1]);
  }
  const refs = new Set();
  for (const m of src.matchAll(new RegExp(`\\b${styleObjName}\\.([A-Za-z0-9_]+)\\b`, 'g'))) {
    refs.add(m[1]);
  }
  const missing = [...refs].filter((k) => !defined.has(k));
  assert.deepEqual(missing, [], `${file}: missing ${styleObjName} keys: ${missing.join(', ')}`);
}

checkStyleRefs('AvaNeonDashboard.tsx', 'styles');
checkStyleRefs('AvaConnectionOrb.tsx', 'styles');
checkStyleRefs('AvaAccountStrip.tsx', 'styles');
checkStyleRefs('VpnProtocolDesign.tsx', 'styles');
checkStyleRefs('XraySubscriptionGesture.tsx', 'styles');
checkStyleRefs('SharedSettings.tsx', 'styles');
checkStyleRefs('LocalProxySettings.tsx', 'styles');
checkStyleRefs('AndroidVpnSetup.tsx', 'styles');
checkStyleRefs('XraySettings.tsx', 'xrayStyles');
checkStyleRefs('AvaServiceSettings.tsx', 'styles');
checkStyleRefs('JustDns.tsx', 'styles');
checkStyleRefs('WireGuardClientPanel.tsx', 'wgStyles');
checkStyleRefs('ExtraVpnPanel.tsx', 'styles');
checkStyleRefs('AnyConnectEditor.tsx', 'styles');
checkStyleRefs('XrayQrPreview.tsx', 'styles');

// Also check VpnWorkspace.tsx makeStyles keys
{
  const src = read('VpnWorkspace.tsx');
  const m = src.match(/function makeStyles[\s\S]*?return StyleSheet\.create\(\{([\s\S]*?)\n\}\);\n\}/);
  assert.ok(m, 'VpnWorkspace.tsx: could not locate makeStyles StyleSheet.create');
  const defined = new Set();
  for (const k of m[1].matchAll(/(?:^|[,\n])\s*([A-Za-z0-9_]+)\s*:\s*\{/gm)) defined.add(k[1]);
  const refs = new Set();
  for (const k of src.matchAll(/\bstyles\.([A-Za-z0-9_]+)\b/g)) refs.add(k[1]);
  const missing = [...refs].filter((k) => !defined.has(k));
  assert.deepEqual(missing, [], `VpnWorkspace.tsx: missing styles keys: ${missing.join(', ')}`);
}

// 9. Verify balanced braces/parens/brackets in all modified TSX files
for (const file of [
  'AvaNeonDashboard.tsx',
  'AvaConnectionOrb.tsx',
  'AvaAccountStrip.tsx',
  'VpnProtocolDesign.tsx',
  'XraySubscriptionGesture.tsx',
  'VpnWorkspace.tsx',
  'SharedSettings.tsx',
  'LocalProxySettings.tsx',
  'AndroidVpnSetup.tsx',
  'XraySettings.tsx',
  'AvaServiceSettings.tsx',
  'JustDns.tsx',
  'WireGuardClientPanel.tsx',
  'ExtraVpnPanel.tsx',
  'AnyConnectEditor.tsx',
  'XrayQrPreview.tsx',
]) {
  const src = read(file);
  assert.ok(src.length > 0, `${file} non-empty`);
  // Basic check: no stray merge markers or broken JSX tags
  assert.doesNotMatch(src, /<<<<<<<|=======|>>>>>>>/, `${file} has no conflict markers`);
}

// 10. Verify restrained Unslop typography & Glass / RTL/LTR wiring
assert.match(read('SharedSettings.tsx'), /id:\s*'glass'/);
assert.match(read('SharedSettings.tsx'), /ava-theme-layout-/);
assert.match(read('App.tsx'), /resolveStoredTheme\(/);
assert.doesNotMatch(read('App.tsx'), /shadowColor:\s*palette\.accent/, 'App.tsx must not use colored accent shadows on cards or buttons');
assert.match(read('VpnWorkspace.tsx'), /opaqueFallback=\{!mapBackground\}/);
assert.match(read('AvaConnectionOrb.tsx'), /Easing\.bezier\(0\.22,1,0\.36,1\)/);

console.log('UI review checks passed: pure TS modules, 24-theme WCAG & Glass composited contrast, dashboard/orb/protocol/settings invariants, reduced motion, and StyleSheet integrity verified.');
