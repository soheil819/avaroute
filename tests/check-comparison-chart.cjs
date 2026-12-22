const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const source=ts.transpileModule(fs.readFileSync('AvaTrafficHistoryPanel.tsx','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.React}
}).outputText;
const exportsObject={};
const react={createElement:(type,props,...children)=>({type,props,children})};
const mocks={react:{default:react},'react-native':{NativeModules:{},StyleSheet:{create:x=>x},View:'View'},'react-native-svg':{default:'Svg',Line:'Line',Rect:'Rect',Circle:'Circle',Path:'Path'},'./AvaText':{Text:'Text'}};
vm.runInNewContext(source,{exports:exportsObject,require:n=>mocks[n]??{},Date});
const result=exportsObject.DifferenceChart({from:'2026-12-01',to:'2026-12-05',ink:'#fff',muted:'#aaa',line:'#999',rows:[
  {day:'2026-12-01',phone:100,server:200,intervals:1,gaps:0},
  {day:'2026-12-02',phone:200,server:100,intervals:1,gaps:0},
  {day:'2026-12-03',phone:0,server:0,intervals:1,gaps:0},
  {day:'2026-12-04',phone:0,server:0,intervals:0,gaps:1},
]});
function flatten(n){return n==null?[]:Array.isArray(n)?n.flatMap(flatten):typeof n==='object'?[n,...flatten(n.children)]:[];}
const all=flatten(result),rects=all.filter(n=>n.type==='Rect'),dots=all.filter(n=>n.type==='Circle');
assert.equal(rects.length,2);
assert.ok(rects[0].props.y<64&&rects[1].props.y===64);
assert.equal(dots.length,1);
assert.equal(dots[0].props.cy,64);
assert.equal(dots[0].props.cx,160); // true zero, not missing days 4 and 5
console.log('Daily difference chart: positive and negative bars, true zero, missing data PASS');

const params={from:'2026-12-01',to:'2026-12-05',ink:'#fff',muted:'#aaa',line:'#999',phoneLabel:'Phone',serverLabel:'Server',phoneColor:'#00f',serverColor:'#f80',rows:[
  {day:'2026-12-01',phone:100,server:200,intervals:1,gaps:0},
  {day:'2026-12-02',phone:200,server:100,intervals:1,gaps:0},
  {day:'2026-12-03',phone:0,server:0,intervals:0,gaps:1},
  {day:'2026-12-04',phone:0,server:0,intervals:1,gaps:0},
  {day:'2026-12-05',phone:200,server:200,intervals:1,gaps:0}
]};
const overlay=flatten(exportsObject.ComparisonChart(params));
const paths=overlay.filter(n=>n.type==='Path');
assert.equal(paths.length,2);
assert.equal(paths[0].props.stroke,'#00f');assert.equal(paths[1].props.stroke,'#f80');
assert.ok(paths[1].props.strokeDasharray);
assert.match(paths[0].props.d,/^M12\.00 70\.00 L86\.00 10\.00 M234\.00 130\.00 L308\.00 10\.00$/);
assert.match(paths[1].props.d,/^M12\.00 10\.00 L86\.00 70\.00 M234\.00 130\.00 L308\.00 10\.00$/);
const marks=overlay.filter(n=>n.type==='Circle');
assert.equal(marks.length,8,'two actual marks per valid day, none on missing day');
assert.equal(marks.filter(n=>n.props.cy===130).length,2,'both known zero values shown');
assert.equal(marks.filter(n=>n.props.cx===308&&n.props.cy===10).length,2,'overlap preserves both values');
const one=flatten(exportsObject.ComparisonChart({...params,to:params.from,rows:[params.rows[0]]}));
assert.equal(one.filter(n=>n.type==='Circle').length,2);
assert.ok(one.filter(n=>n.type==='Circle').every(n=>n.props.cx===160));
console.log('Overlay chart: shared scale, distinct colors/styles, break at missing days, true zero, equal values and single day PASS');
