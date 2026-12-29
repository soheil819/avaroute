const assert = require('node:assert/strict')
const fs = require('node:fs')
const read = f => fs.readFileSync(f, 'utf8')
const kotlin = 'android/app/src/main/java/com/avatun/mobile/'
const manifest = read('android/app/src/main/AndroidManifest.xml')
const native = read(kotlin+'AvaDnsNative.kt')
const bridge = read(kotlin+'AvaSingNative.kt')
const vpn = read(kotlin+'XrayVpnService.kt')
const gradle = read('android/app/build.gradle')
const jni = read('native/avadns/jni/android.go.tmpl')
const build = read('scripts/build-avadns.sh')
const families = {
  dnstun: 'AvaDnstunCoreService', slipstream: 'AvaSlipstreamCoreService',
  masterdns: 'AvaMasterDnsCoreService', cottendns: 'AvaCottenDnsCoreService',
  soar: 'AvaSoarCoreService'
}
for (const [family, service] of Object.entries(families)) {
  assert(manifest.includes(`android:name=".${service}" android:exported="false" android:process=":avadns_${family}"`))
  assert(native.includes(`class ${service} : AvaDnsCoreService() { override val family = "${family}" }`))
}
assert(native.includes('System.loadLibrary("avadns_$family")'))
assert(native.includes('check(nativeVersion() == AvaDnsSupport.marker(family))'))
assert(native.includes('when(family){"cottendns"->"3";"masterdns","soar"->"2";else->"1"}'))
assert(native.includes('BuildConfig.AVA_DNS_FAMILIES'))
assert(native.includes('applicationInfo.nativeLibraryDir, "libslipstream_client.so"'))
assert(native.includes('noBackupFilesDir, "slipstream"'))
assert(gradle.includes('libavadns_${family}.so') && gradle.includes('matching native JNI library'))
assert(bridge.includes('data.remove("system_resolvers")'))
assert(bridge.includes('data.remove("resolver_ips")'))
assert(bridge.includes('network.getAllByName(host)'))
assert(bridge.includes('resolverIPs.put(spec, ip)'))
assert(bridge.includes('if (explicit.length() == 0)'))
assert(bridge.includes('manager.getLinkProperties(network)?.dnsServers'))
assert(bridge.includes('service.protect(pfd.fd)') && bridge.includes('network.bindSocket(pfd.fileDescriptor)'))
assert(bridge.includes('require(resolvers.isNotEmpty())'))
assert(vpn.includes('AvaSingBridge.openDns(this,dns)'))
assert(vpn.includes('AvaSingBridge.openDns(this,dnsCarrier)'))
assert(vpn.includes('it.config.optJSONObject("options")?.optString("TUNNEL_MODE") == "cottenmax"'))
assert(jni.includes('context.WithCancel') && jni.includes('s.cancel()') && jni.includes('s.closer.Close()'))
assert(jni.includes('strings.HasPrefix(protectPath, "@ava-sb-")'))
assert(build.includes('engine.StartWithRuntime') && build.includes('go build -mod=readonly -buildmode=c-shared'))
console.log('DNS-carrier isolated worker, protected resolver, and TCP-only routing wiring passed')
