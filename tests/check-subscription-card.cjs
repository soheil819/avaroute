const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const native={NativeModules:{},AppState:{currentState:'active'},StyleSheet:{create:x=>x},View:'View',ActivityIndicator:'ActivityIndicator',useWindowDimensions:()=>({width:390,height:800,fontScale:1})};
const transpile=name=>ts.transpileModule(fs.readFileSync(name,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}}).outputText;
const service={},usage={},card={};
vm.runInNewContext(transpile('AvaServiceAccount.ts'),{exports:service,require:()=>native,Date,JSON});
vm.runInNewContext(transpile('OrdinarySubscriptionUsage.ts'),{exports:usage,Date,Map});
let now=Date.parse('2026-12-22T12:00:00Z');
const React={useState:v=>[typeof v==='function'?now:v,()=>{}],useEffect(){},createElement:(type,props,...children)=>({type,props,children})};
const surface={backgroundColor:'#222',borderColor:'#444'};
const mocks={react:{default:React},'react-native':native,'react-native-svg':{default:'Svg',Path:'Path'},'./AvaText':{Text:'Text'},'./AvaTheme':{resolveCardSurface:()=>surface},'./AppLanguage':{formatLocale:()=> 'en-US',isRtlLanguage:()=>false},'./OrdinarySubscriptionUsage':usage,'./AvaServiceAccount':service};
vm.runInNewContext(transpile('AvaAccountStrip.tsx'),{exports:card,require:n=>mocks[n]??{},Date,Intl});
const expiry=Date.parse('2026-12-22T13:26:00Z')/1000;
const header='upload=10;download=20;total=100;expire='+expiry;
function flatten(n){return n==null?[]:Array.isArray(n)?n.flatMap(flatten):typeof n==='object'?[n,...flatten(n.children)]:[];}
function labels(ordinary){return flatten(card.default({url:'https://example.test/sub',language:'en',palette:{},ordinary})).map(n=>n.props?.accessibilityLabel).filter(Boolean);}
const report={header,checking:false,failed:false,checkedAt:now};
assert.ok(labels(report).includes('Time left: 1 h 26 min'));
now+=60_000;
assert.ok(labels(report).includes('Time left: 1 h 25 min'));
now=Date.parse('2026-12-22T13:26:00Z');
assert.ok(labels(report).includes('Time left: Expired'));
assert.ok(labels({...report,header:'total=0;expire=0'}).includes('Time left: No expiry'));
assert.ok(labels({...report,header:'total=100'}).includes('Time left: Unknown'));
console.log('Subscription card: live countdown, expiry, unlimited and unknown time verified');
