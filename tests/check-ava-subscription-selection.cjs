const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const filename = require('node:path').resolve(__dirname, '../AvaSubscriptionSelection.ts');
const exportsUnderTest = {};
require('node:vm').runInNewContext(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, { exports: exportsUnderTest }, { filename });
const { selectSubscriptionDefault: choose, subscriptionNativeEngine: map, parseSubscriptionNativeArgs: parse, subscriptionRowsForDisplay: display } = exportsUnderTest;
const row = (kind, args) => ({ kind, name: kind, profile: null, nativeConfig: JSON.stringify(args) });
const info = { kind: 'INFO', name: 'remaining volume', profile: null };
const unsupported = row('L2TP/IPsec', ['fake']);
const bad = row('SSH', ['ssh.example.test', '65536', 'alice', 'fixture']);
const malformed = { ...bad, nativeConfig: 'invalid' };
const ssh = row('SSH', ['ssh.example.test', '2020', 'alice', 'fixture']);
const oc = row('OpenConnect', ['https://vpn.example.test/', 'alice', 'fixture']);
const ovpn = row('OpenVPN UDP', ['client\nremote vpn.example.test 443', '', '']);
const xray = { kind: 'VLESS', name: 'xray', profile: 'vless://fixture@xray.example.test:443' };
const rows = [info, unsupported, bad, malformed, ssh, oc, xray];
const cap = { xray: true, mmdssh: true, anyconnect: true };
const indexes = (entries) => Array.from(entries, (entry) => entry.i);
assert.deepEqual(indexes(display(rows,cap,true)), [4,5,6]);
assert.deepEqual(indexes(display(rows,cap,false)), [0,2,3,4,5,6]);
assert.deepEqual(indexes(display(rows,{xray:true},true)), [6]);
assert.deepEqual(indexes(display([unsupported,info],cap,true)), []);
assert.equal(choose([{...xray,kind:'L2TP/IPsec'}],cap), null);
const legacyMetadata = { name: 'Rebecca L2', kind: 'L2TP/IPsec', profile: null };
const masqueMetadata = { name: 'Rebecca MAS', kind: 'MASQUE', profile: null };
assert.deepEqual(indexes(display([legacyMetadata,masqueMetadata],cap,false)), [0,1]);
assert.deepEqual(indexes(display([legacyMetadata,masqueMetadata],cap,true)), []);

assert.equal(choose(rows, cap).index, 6);
assert.equal(choose(rows.slice(0, -1), cap).engine, 'mmdssh');
assert.equal(choose(rows, { xray: false, anyconnect: true }).index, 5);
assert.equal(choose(rows, { xray: false, ssh: true }), null);
assert.equal(choose(rows, cap, { index: 5 }).row, oc);
assert.equal(choose(rows, cap, { row: { ...ssh }, index: 6 }).row, ssh);
assert.equal(choose([xray, oc, ssh], cap, { profile: xray.profile, index: 2 }).index, 0);
assert.equal(choose(rows, cap, { row: { ...oc, nativeConfig: 'different' }, index: 5 }).row, xray);
assert.equal(choose(rows, cap, { row: { ...oc }, engine: 'mmdssh' }).row, xray);
assert.equal(choose([ovpn], { openvpn: true }).engine, 'openvpn');
assert.equal(choose([row('SSTP', ['https://vpn.example.test/', '', 'fixture'])], { sstp: true }), null);
assert.equal(choose([], cap), null);
for (const [kind, engine, args] of [
  ['WireGuard', 'wireguard', ['[Interface]']],
  ['AmneziaWG', 'amneziawg', ['[Interface]']],
  ['OpenVPN TCP', 'openvpn', ['client', '', '']],
  ['SSTP', 'sstp', ['https://vpn.example.test/', 'alice', 'fixture']],
  ['IKEv2', 'ikev2', ['vpn.example.test', 'alice', 'alice', 'fixture']],
]) {
  const valid = row(kind, args);
  assert.equal(choose([valid], { [engine]: true }).engine, engine);
  assert.equal(choose([valid], { [engine]: false }), null);
  assert.equal(choose([row(kind, args.slice(1))], { [engine]: true }), null);
}
assert.equal(choose([oc, ssh], cap).row, oc, 'fallback preserves source order');
assert.equal(choose([xray, ssh], cap, { row: ssh }).row, ssh, 'keep a valid explicit native selection');

assert.equal(map(ssh), 'mmdssh');
assert.equal(map(unsupported), null);
assert.equal(parse(bad), null);
assert.equal(parse(malformed), null);
assert.equal(parse(ssh)[1], '2020');
console.log('Subscription selection checks passed');
