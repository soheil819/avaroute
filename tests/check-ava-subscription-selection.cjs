const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const filename = require('node:path').resolve(__dirname, '../AvaSubscriptionSelection.ts');
const extra={};
require('node:vm').runInNewContext(ts.transpileModule(fs.readFileSync(require('node:path').resolve(__dirname, '../ExtraVpnProfiles.ts'), 'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText,{exports:extra});
const exportsUnderTest = {};
require('node:vm').runInNewContext(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, { exports: exportsUnderTest, require: n => n==='./ExtraVpnProfiles'?extra:undefined }, { filename });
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
  ['SoftEther (SSTP)', 'sstp', ['https://vpn.example.test/', 'alice@REBECCA_Hub', 'fixture']],
  ['IKEv2', 'ikev2', ['vpn.example.test', 'alice', 'alice', 'fixture']],
  ['L2TP/IPsec','l2tp',['vpn.example.test','alice','fixture','fixture PSK']],
]) {
  const valid = row(kind, args);
  assert.equal(choose([valid], { [engine]: true }).engine, engine);
  assert.equal(choose([valid], { [engine]: false }), null);
  assert.equal(choose([row(kind, args.slice(1))], { [engine]: true }), null);
}
assert.equal(choose([oc, ssh], cap).row, oc, 'fallback preserves source order');
assert.equal(choose([xray, ssh], cap, { row: ssh }).row, ssh, 'keep a valid explicit native selection');

const wgNative=row('WireGuard',['[Interface]']);
const wgXray={kind:'WIREGUARD_XRAY',name:'WG Xray',profile:'ava-outbound:{"protocol":"wireguard","settings":{}}'};
assert.equal(choose([wgXray,wgNative],{xray:true,wireguard:true},{row:wgNative}).engine,'wireguard');
assert.equal(choose([wgNative,wgXray],{xray:true,wireguard:false}).engine,'xray');
assert.equal(choose([wgXray,wgNative],{xray:false,wireguard:true}).engine,'wireguard');
assert.equal(map(wgXray),null);
assert.equal(map(ssh), 'mmdssh');
assert.equal(map(unsupported), 'l2tp');
assert.equal(parse(unsupported),null);
const l2tp=row('L2TP/IPsec',['vpn.example.test','alice','literal password ','literal PSK ']);
assert.equal(choose([l2tp], {l2tp:true}).engine,'l2tp');
assert.deepEqual(indexes(display([l2tp], {l2tp:false},false)),[0]);
assert.deepEqual(indexes(display([l2tp], {l2tp:false},true)),[]);
assert.equal(choose([{...l2tp,kind:'L2TP'}],{l2tp:true,xray:true}),null);
for(const invalid of ['https://example.test','example.test:1701','2001:db8::1','999.1.1.1','a..b','user@host'])
 assert.equal(parse(row('L2TP/IPsec',[invalid,'alice','pwd','psk'])),null);
const manual={...extra.emptyExtraProfile,host:'vpn.example.test',username:'alice',password:' password ',psk:' psk '};
assert.deepEqual(Array.from(extra.extraProfileArgs('l2tp',manual)),['vpn.example.test','alice',' password ',' psk ']);
assert.equal(extra.extraProfileArgs('l2tp',{...manual,psk:''}),null);
assert.equal(extra.extraProfileArgs('l2tp',{...manual,psk:'x\n'}),null);

assert.equal(parse(bad), null);
assert.equal(parse(malformed), null);
assert.equal(parse(ssh)[1], '2020');
const extended=['MIERU','TRUSTTUNNEL','SHADOWQUIC','SUDOKU','NAIVE','WSS','STUNNEL+TLS','SOFTETHER','MTProto','SmartDNS','PPTP'].map(kind=>({kind,name:kind,profile:null}));
assert.deepEqual(indexes(display(extended,cap,true)),[0,1,2,3,4,5,6,7,8,9,10]);
assert.equal(choose(extended,cap),null,'Incomplete advertised protocols are visible but never selectable');
assert.equal(choose([...extended,xray],cap).index,11);
console.log('Subscription selection checks passed');

const wrapperKinds=['WS','WSS','WSTUNNEL','STUNNEL','STUNNEL+TLS','STEALTH'];
for(const kind of wrapperKinds) {
 const unavailable={kind,name:'wrapper fixture',profile:null};
 assert.equal(display([unavailable],cap,true).length,1);
 assert.equal(choose([unavailable],cap),null);
 assert.equal(choose([{...unavailable,profile:'socks://fixture@server.example.test:443'}],cap),null);
}
const stunnel={kind:'STUNNEL+TLS',name:'Stunnel TCP',profile:'stunnel+tls://server.example.test:443?sni=server.example.test&inner=socks5'};
assert.equal(choose([stunnel],cap).engine,'xray');
assert.equal(choose([stunnel],{xray:false}),null);

const wstunnel={kind:'WSTUNNEL',name:'WSTunnel TCP',profile:'wss://server.example.test:443?prefix=fixture&target=127.0.0.1%3A48468&inner=socks5'};
assert.equal(choose([wstunnel],cap).engine,'xray');
assert.equal(choose([wstunnel],{xray:false}),null);

for(const kind of ['DNSTT','VayDNS','SlipStream','MasterDNS','StormDNS','CottenDNS','Soar']){
 const carrier={name:'fixture',kind,profile:'dnst://fixture'};
 assert.equal(choose([carrier],{xray:true}).engine,'xray');
 assert.equal(choose([{...carrier,profile:'vless://fixture'}],{xray:true}),null);
 assert.equal(choose([{...carrier,profile:null}],{xray:true}),null);
 assert.equal(display([{...carrier,profile:null}],{xray:true},true).length,1);
}
