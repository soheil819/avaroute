const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'VpnWorkspace.tsx'), 'utf8');
const tree = ts.createSourceFile('VpnWorkspace.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let lookup;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'native' && ts.isObjectLiteralExpression(node.initializer)) {
    lookup = node.initializer.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(tree) === 'ikev2').initializer.getText(tree);
  }
  ts.forEachChild(node, visit);
}
visit(tree);
assert.ok(lookup, 'Native IKEv2 lookup must exist');
const js = ts.transpileModule(`result = ${lookup};`, {compilerOptions: {target:ts.ScriptTarget.ES2022}}).outputText;
const sentinel = {};
for (const [OS, Version, expected] of [['android',24,false],['android',27,false],['android',29,false],['android',30,true],['android',36,true],['ios','18.0',false]]) {
  let accessed = false;
  const context = {Platform:{OS,Version},NativeModules:{get AvaIkev2(){accessed = true; if (!expected) throw Error('Legacy OS cannot resolve VpnManager'); return sentinel;}}};
  vm.runInNewContext(js,context);
  assert.equal(accessed, expected, `${OS} ${Version}`);
  assert.equal(context.result,expected ? sentinel : undefined);
}
// Native registration must also be guarded before Reflect.getDeclaredMethods runs.
const kotlin = fs.readFileSync(path.join(root,'android/app/src/main/java/com/avatun/mobile/Ikev2Module.kt'),'utf8');
assert.match(kotlin,/override fun createNativeModules\(context: ReactApplicationContext\): List<NativeModule> =\s*if \(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R\) listOf\(Ikev2Module\(context\)\)\s*else emptyList\(\)/);
console.log('Legacy IKEv2 registration and lookup checks passed');
