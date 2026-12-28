const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const cache={};
function load(name){
 if(cache[name])return cache[name];
 const input=fs.readFileSync(path.resolve(__dirname,'..',name+'.ts'),'utf8');
 const js=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 vm.runInNewContext(js,{exports,require:dep=>dep==='react-native'?{NativeModules:{}}:load(dep.slice(2))},{filename:name+'.ts'});
 return cache[name]=exports;
}
const {classifyQuickImport}=load('AvaQuickImport');
const auth='a'.repeat(43);
const sub='https://sub.example.test/feed?account=synthetic';
const expected=[
 [sub,'subscription','regular'],
 ['http://plain-panel.example.test:8080/sub/synthetic','subscription','regular'],
 ['https://panel.example.test:8765/ava/sub/'+auth,'subscription','ava'],
 ['https://panel.example.test:8765/ava/mmd/sub/'+auth,'subscription','ava_mmd'],
 ['https://mmd.example.test/sub/synthetic','subscription','regular'],
 ['https://panel.example.test/other/ava/mmd/sub/'+auth,'subscription','regular'],
 ['vless://synthetic@proxy.example.test:443#Fixture','profile',undefined],
 ['trojan://synthetic@proxy.example.test:443#Fixture','profile',undefined],
 ['ssh://synthetic:dummy@proxy.example.test:22#Fixture','profile',undefined],
 ['softether://synthetic:dummy@proxy.example.test:443/REBECCA?sstp=1','profile',undefined],
 ['wireguard://synthetic@proxy.example.test:51820?address=192.0.2.1','profile',undefined],
 ['dnst://dns.example.test/dnstt/socks?pubkey='+'ab'.repeat(32),'profile',undefined],
 ['slipnet://synthetic-record','profile',undefined],
 ['stormdns://synthetic-record','profile',undefined],
 ['cottendns://synthetic-record','profile',undefined],
 ['soar://synthetic-record','profile',undefined],
 ['{"type":"vaydns","domain":"dns.example.test","pubkey":"fixture"}','profile',undefined],
 ['{"outbounds":[{"protocol":"vless","settings":{}}]}','profile',undefined]
];
for(const [raw,kind,provider] of expected){
 const value=classifyQuickImport(' '+raw+'\n');
 assert.equal(value?.kind,kind);
 assert.equal(value?.provider,provider);
}
assert.equal(classifyQuickImport('HTTPS://panel.example.test/ava/sub/'+auth)?.provider,'ava');
for(const raw of ['http://panel.example.test/ava/sub/'+auth,'https://user@host.test/sub','https://test:65536/sub',
 'https://panel.example.test/ava/sub/too-short','https://panel.example.test/ava/mmd/sub/'+auth+'?q=1',
 'https://panel.example.test/ava/sub/'+auth+'#fragment','vless://','invalid',
 'https://test.example/feed\u202e', 'https://test.example/sub\n/other'])assert.equal(classifyQuickImport(raw),null);
console.log('Quick import detects Ava, Ava MMD, ordinary subscriptions and single links; invalid/private variants are rejected.');
