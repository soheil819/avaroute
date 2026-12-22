const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const read = name => fs.readFileSync(require('node:path').join(__dirname, '..', name), 'utf8');
let lang = 'fa';
const el = (type, props, ...children) => ({type, props: props || {}, children});
const React = {createElement:el,createContext:v=>({value:v}),useContext:c=>c.value==='en'?lang:c.value,useState:v=>[v,()=>{}],forwardRef:f=>p=>f(p,null),Children:{toArray:x=>[x].flat()}};
function load(src, bindings={}){
  const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React,esModuleInterop:true}}).outputText;
  const exports={};
  vm.runInNewContext(out,{exports,React,require:n=>n==='react'?React:n==='react-native'?{Text:'NativeText',TextInput:'NativeTextInput'}:{},...bindings});
  return exports;
}
const font=load(read('AvaText.tsx'));
const workspace=read('VpnWorkspace.tsx');
const input=load('export '+workspace.slice(workspace.indexOf('function Input('),workspace.indexOf('function makeStyles(')),{
  useState:React.useState, VpnStyles:{value:{input:{},placeholder:{color:'#aaa'}}},View:'View',Text:'Text',TextInput:font.TextInput,Pressable:'Pressable'
}).Input;
const descend=(node,type)=>!node||typeof node!=='object'?null:node.type===type?node:(node.children||[]).flat().map(x=>descend(x,type)).find(Boolean);
const flatten=s=>Array.isArray(s)?Object.assign({},...s.map(flatten)):s&&typeof s==='object'?s:{};
const value='https://sub.example.test:9004/sub/1234567890?token=%D9%A1';
for(lang of ['fa','lrc','ckb','en']){
  let changed;
  const tree=input({label:'Link',value,change:v=>changed=v,ltr:true});
  const field=descend(tree,font.TextInput);
  const native=font.TextInput(field.props);
  assert.equal(flatten(native.props.style).fontFamily,'monospace');
  assert.equal(flatten(native.props.style).writingDirection,'ltr');
  assert.equal(native.props.value,value);
  native.props.onChangeText(value);
  assert.equal(changed,value);
  const ordinary=font.TextInput(descend(input({label:'Name',value:'نام 123',change:()=>{}}),font.TextInput).props);
  assert.notEqual(flatten(ordinary.props.style).fontFamily,'monospace');
}
for (const label of ['لینک یا متن کانفیگ','لینک اشتراک','لینک ساب ذخیره‌شده','لینک کانفیگ Xray','آدرس HTTP/HTTPS ساب','آدرس HTTPS سرور AnyConnect']){
  const i=workspace.indexOf('<Input label=', workspace.indexOf(label)-100);
  const field=workspace.slice(i,workspace.indexOf('/>',i));
  assert.ok(field.includes('ltr'),label);
}
assert.match(workspace,/librarySquareSub,\{writingDirection:'ltr',fontFamily:'monospace'\}\].*\{endpoint\}/);
assert.match(read('VpnProtocolDesign.tsx'),/writingDirection:'ltr',fontFamily:'monospace'\}\].*\{item.extra\}/);
console.log('Technical URLs use ASCII digit font and LTR in four languages; URL bytes and native edit values unchanged.');
