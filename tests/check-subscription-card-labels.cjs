const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const file = path.resolve(__dirname, '../VpnWorkspace.tsx');
const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = new Map();
const initializers = new Map();
let cardCopy;
function scan(node) {
  if (ts.isFunctionDeclaration(node) && node.name) functions.set(node.name.text, node.getText(source));
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    initializers.set(node.name.text, node.initializer.getText(source));
  }
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === 'View' &&
      node.openingElement.attributes.properties.some(prop => prop.getText(source) === 'style={styles.librarySquareCopy}')) {
    cardCopy = node.getText(source);
  }
  ts.forEachChild(node, scan);
}
scan(source);
assert.ok(cardCopy, 'Main subscription card copy must be present');
const get = (map, name) => {
  assert.ok(map.has(name), name);
  return map.get(name);
};
const load = [
  ...['subscriptionEndpointLabel', 'subscriptionProtocolLabel', 'subscriptionLinkName', 'subscriptionConfigLabel', 'singleProfileLabelRow'].map(name => get(functions, name)),
  'const profileSubtitle = ' + get(initializers, 'profileSubtitle') + ';',
  'function renderCardCopy(row) {',
  ...['protocolTitle', 'configSubtitle', 'endpoint'].map(name => 'const ' + name + ' = ' + get(initializers, name) + ';'),
  'const unavailableReason = "";',
  'return (' + cardCopy + ').children.filter(child => child && child.tag === Text).map(child => child.children.join(""));',
  '}',
  'function preview(quickKind) { const quickProfile = ' + get(initializers, 'quickProfile') + ';',
  'return quickProfile && [subscriptionProtocolLabel(quickProfile.kind), profileSubtitle(quickProfile)]; }',
  'function home({dnsLive=false,mmdConnected, currentEngine, nativeChoice, rows=[], source, connectedEntry, selected, profile="", activeLabel, engine=currentEngine, savedSubscription=false, activeSaved=null, saved=[], canUseSavedOc=false, savedOvpn=null}) {',
  'const tr = x => x;',
  ...['dashboardProfile', 'singleProfile', 'dashboardProtocol', 'configName'].map(name => 'const ' + name + ' = ' + get(initializers, name) + ';'),
  'return [dashboardProtocol, configName]; }',
  'Object.assign(exports,{renderCardCopy,preview,home});',
].join('\n');
const exportsUnderTest = {};
vm.runInNewContext(ts.transpileModule(load, {
  compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  exports: exportsUnderTest, atob, dnsCarrierKinds:new Set(["dnstt","vaydns","slipstream","masterdns","stormdns","cottendns","soar"]), tx: (_fa, en) => en,
  React: { createElement: (tag, _props, ...children) => ({ tag, children }) },
  View: 'View', Text: 'Text', styles: {},
});
const render = (row) => Array.from(exportsUnderTest.renderCardCopy(row));
const xray = { kind: 'VLESS', name: 'VLESS 1', profile: 'vless://fixture@edge.example.test:8443' };
assert.deepEqual(render({ ...xray, profile: xray.profile + '#%D8%A2%D9%84%D9%85%D8%A7%D9%86' }),
  ['VLESS', 'آلمان', 'edge.example.test:8443']);
assert.deepEqual(render({ ...xray, profile: xray.profile + '?remarks=Panel%20East' }),
  ['VLESS', 'Panel East', 'edge.example.test:8443']);
const vmess = 'vmess://' + Buffer.from(JSON.stringify({ ps: 'Panel West', add: 'vm.example.test', port: '443' })).toString('base64url');
assert.deepEqual(render({ kind: 'VMESS', name: 'VMESS 1', profile: vmess }), ['VMess', 'Panel West', 'vm.example.test:443']);
assert.deepEqual(render({ kind: 'WireGuard', name: 'Panel Direct', profile: null, nativeConfig: JSON.stringify(['Endpoint = wg.example.test:51820']) }),
  ['WireGuard (Native)', 'Panel Direct', 'wg.example.test:51820']);
assert.deepEqual(render({...xray,name:"Edited locally",profile:xray.profile+"#Original",localEdit:true}),["VLESS","Edited locally","edge.example.test:8443"]);
assert.deepEqual(render(xray), ['VLESS', 'Unnamed configuration', 'edge.example.test:8443']);
assert.deepEqual(render({kind:'VLESS',name:'Panel outer name',profile:'ava-outbound:'+JSON.stringify({protocol:'vless',tag:'inner'})}),
  ['VLESS','Panel outer name']);
assert.deepEqual(render({kind:'SSH',name:'SSH 4',profile:null,nativeConfig:JSON.stringify(['ssh.example.test','22','fixture','fixture'])}),
  ['SSH','SSH 4','ssh.example.test:22']);
assert.match(get(initializers, 'profileTiles'), /profileSubtitle\(row\)/, 'The picker uses the same label logic');
const list = (value) => Array.from(value);
const named = { ...xray, profile: xray.profile + '#VLESS%201' };
assert.deepEqual(list(exportsUnderTest.preview({kind:'profile',value:named.profile})), ['VLESS', 'VLESS 1']);
assert.deepEqual(list(exportsUnderTest.preview({kind:'profile',value:'ava-outbound:'+JSON.stringify({
  protocol:'trojan',tag:'Panel JSON',settings:{secret:'not a label'},
})})), ['Trojan', 'Panel JSON']);
assert.deepEqual(list(exportsUnderTest.preview({kind:'profile',value:'vmess://'+Buffer.from(JSON.stringify({ps:'آلمان'})).toString('base64')})), ['VMess', 'آلمان']);
assert.equal(exportsUnderTest.preview({kind:'subscription'}), undefined, 'Do not guess names before fetching a subscription');
assert.deepEqual(list(exportsUnderTest.home({source:'subscription',currentEngine:'xray',activeLabel:'Xray',rows:[xray,named],selected:0,connectedEntry:1})), ['VLESS','VLESS 1']);
assert.deepEqual(list(exportsUnderTest.home({source:'single',currentEngine:'xray',activeLabel:'Xray',profile:named.profile})), ['VLESS','VLESS 1']);
assert.deepEqual(list(exportsUnderTest.home({source:'subscription',currentEngine:'mmdssh',mmdConnected:{target:'mmdssh',row:{kind:'SSH',name:'Panel SSH',profile:null}}})), ['SSH','Panel SSH']);
assert.match(source.text, /serverName=\{dashboardServer\} protocolLabel=\{dashboardProtocol\}/);
assert.match(source.text, /\{profileSubtitle\(quickProfile\)\}/);
console.log('Subscription cards, add preview and home display protocol and actual profile names');
