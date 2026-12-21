const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const cp=require('node:child_process');
const root=path.join(__dirname,'..');
const exportsObject={};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'AvaPromotionPolicy.ts'),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText,{exports:exportsObject,TextDecoder,Uint8Array});
const {parsePromotion,readPromotionResponse,promotionManifestUrl,promotionManifestLimit,readDismissedPromotions}=exportsObject;
const item={version:1,enabled:true,id:'new-release',title:'نسخهٔ تازه',body:'آواروت آماده است.'};
const accept=value=>parsePromotion(JSON.stringify({...item,...value}),Date.UTC(2027,0,9));
const plain=value=>JSON.parse(JSON.stringify(value));
assert.equal(accept().title,item.title);
assert.equal(accept({enabled:false}),null);
assert.equal(accept({id:'https://example.org'}),null);
assert.equal(accept({title:'fake\u202eme'}),null);
assert.equal(accept({body:'a'.repeat(601)}),null);
assert.equal(accept({body:'line one\nline two'}).body,'line one\nline two');
assert.equal(accept({startsAt:'2027-01-10T00:00:00Z'}),null);
assert.equal(accept({expiresAt:'2027-01-09T00:00:00Z'}),null);
assert.equal(accept({expiresAt:'2027-02-30T00:00:00Z'}),null);
assert.equal(accept({startsAt:'2027-01-09T00:00:00Z'}).id,item.id);
const link={label:'Releases',url:'https://github.com/soheil819/avaroute/releases'};
assert.deepEqual(plain(accept({link}).link),link);
for(const url of [
  'javascript:alert(1)','http://accountia.ir','https://user@github.com/private',
  'https://github.com:443/x','https://github.com/?q=test','https://github.com/#a',
  'https://github.com%2Fhost.test',
])assert.equal(accept({link:{...link,url}}),null,url);
const graphic={
  html:'<section class="hero"><h2 class="name">✦ Ava &amp; Route</h2><p>First line<br/>Second <strong>line</strong></p></section>',
  css:'.hero {background-color:#156850;gap:12px;padding:8px} .name {font-size:30px;text-align:center}',
};
const parsed=accept({graphic});
assert.equal(parsed.graphic[0].tag,'section');
assert.equal(parsed.graphic[0].style.backgroundColor,'#156850');
assert.equal(parsed.graphic[0].children[0].children[0],'✦ Ava & Route');
assert.equal(parsed.graphic[0].children[1].children[1].tag,'br');
for(const html of [
  '<script>alert(1)</script>', '<img src="https://attacker.invalid/leak">',
  '<a href="javascript:alert(1)">link</a>', '<div onclick="ask()"><p>text</p></div>',
  '<svg><foreignObject>bad</foreignObject></svg>', '<h2 style="color:red">text</h2>',
  '<div>bare content</div>', '<p><div><h2>bad nesting</h2></div></p>', '<div><p>unclosed</p>',
  '<div class="unknown"><p>missing style</p></div>',
])assert.equal(accept({graphic:{...graphic,html}}),null,html);
for(const css of [
  '@import url(https://attacker.invalid/style)', '.x {background-image:url(https://attacker.invalid/a)}',
  '.hero {padding:-40px}', '.name {font-size:99px}', '.x,.y {padding:2px}', '.x {position:fixed}',
  '.x {color:#000!important}',
])assert.equal(accept({graphic:{...graphic,css}}),null,css);
assert.deepEqual(plain(readDismissedPromotions('["new-release","<script>",123,"spring"]')),['new-release','spring']);
assert.deepEqual(plain(readDismissedPromotions(null)),[]);
assert.equal(readDismissedPromotions(JSON.stringify(Array.from({length:34},(_,i)=>'id-'+i))).length,32);

(async()=>{
  const text=Buffer.from(JSON.stringify(item));
  const body=(chunks)=>new ReadableStream({
    start(controller){for(const chunk of chunks)controller.enqueue(chunk);controller.close();},
  });
  const reply=(fields={})=>({ok:true,url:promotionManifestUrl,headers:new Headers(),body:body([text.slice(0,51),text.slice(51)]),...fields});
  assert.equal((await readPromotionResponse(reply())).title,item.title);
  assert.equal(await readPromotionResponse(reply({ok:false})),null);
  assert.equal(await readPromotionResponse(reply({url:'https://example.org/redirect'})),null);
  assert.equal(await readPromotionResponse(reply({headers:new Headers({'content-length':String(promotionManifestLimit+1)})})),null);
  assert.equal(await readPromotionResponse(reply({body:body([Buffer.alloc(promotionManifestLimit),Buffer.alloc(1)])})),null);
  assert.equal(await readPromotionResponse(reply({body:body([Buffer.from('bad')])})),null);

  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ava-promo-test-'));
  try{
    const author=path.join(tmp,'popup.ts');
    const docs=fs.readFileSync(path.join(root,'ad','README.md'),'utf8');
    const sample=docs.match(/\x60{3}ts\n([\s\S]*?)\x60{3}/)[1];
    fs.writeFileSync(author,sample);
    const builder=path.join(root,'ad','build-popup.cjs');
    const published=path.join(root,'ad','popup.json');
    const manifestBefore=fs.existsSync(published)?fs.readFileSync(published):null;
    const generated=JSON.parse(cp.execFileSync(process.execPath,[builder,author,'--stdout'],{encoding:'utf8'}));
    assert.equal(generated.enabled,false);
    assert.ok(parsePromotion(JSON.stringify({...generated,enabled:true})).graphic);
    fs.writeFileSync(author,'export default { title: process.exit(0) };');
    assert.notEqual(cp.spawnSync(process.execPath,[builder,author,'--stdout']).status,0);
    const manifestAfter=fs.existsSync(published)?fs.readFileSync(published):null;
    assert.deepEqual(manifestAfter,manifestBefore,'Authoring preview must not create or alter the published popup.');
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
  const app=fs.readFileSync(path.join(root,'App.tsx'),'utf8');
  assert.match(app,/<AvaPromotion enabled=\{!showAdmin\}/);
  const component=fs.readFileSync(path.join(root,'AvaPromotion.tsx'),'utf8');
  assert.match(component,/credentials:'omit',redirect:'error'/);
  assert.match(component,/AppState\.addEventListener\('change',prepare\)/);
  assert.doesNotMatch(component,/WebView|eval\(/);
  console.log('Optional AvaRoute promotion: empty/disabled/offline policy, safe graphics, TS authoring, foreground and body bounds passed.');
})().catch(err=>{console.error(err);process.exitCode=1;});
