// Guard against status polling turning disconnected native engines into running services.
// Complements the on-device process census and successful connect/disconnect tests.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const root = 'android/app/src/main/java/com/avatun/mobile/';
const read = name => fs.readFileSync(root + name + '.kt', 'utf8');
const presence = read('AvaStartedService');
assert.match(presence, /getRunningServices\(Int\.MAX_VALUE\)/);
assert.match(presence, /it\.service\.packageName == context\.packageName/);
assert.match(presence, /!startedOnly \|\| it\.started/);
assert.match(presence, /catch \(_:\s*Exception\) \{ null \}/);
for (const [module, ipc] of [['XrayModule','XrayIpc'],['SshVpnModule','SshVpnIpc'],['MmdSshModule','MmdSshIpc']]) {
  const s = read(module);
  assert.match(s, /if \(passive && present\(\) == false\)/, `${module}: absent service returns without binding`);
  assert.match(s, /if\s*\(passive\) 0 else Context\.BIND_AUTO_CREATE/, `${module}: status never creates service`);
  assert.match(s, new RegExp(`operation == ${ipc.replace(/\./g,'\\.') }\\.START\\) .*startForegroundService`), `${module}: explicit start still allowed`);
  assert.match(s, /present\(\) == false\) "disconnected" else "unknown"/, `${module}: unavailable live state is not falsely disconnected`);
}
const awg = read('AmneziaWireGuardModule');
assert.match(awg, /operation != AmneziaIpc.CAPABILITY && operation != AmneziaIpc.START/);
assert.match(awg, /if \(passive && !startPending && !liveWorker\(\)\)/);
assert.match(awg, /backendPresent\(\) == false && inFlight\.isEmpty\(\) && bound/);
assert.match(awg, /operation == AmneziaIpc.START && state == "connecting"\) activeWorker = true/);
assert.match(awg, /state == "disconnected"\) activeWorker = false/);
assert.match(read('XrayVpnService'), /Xray start failed: \$stage \(\$\{e\.javaClass\.simpleName\}\)/);
assert.match(fs.readFileSync('VpnWorkspace.tsx','utf8'), /E_XRAY_RUNTIME:/);
console.log('Idle private-core lifecycle regression checks passed.');
