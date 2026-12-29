package com.avatun.mobile

import android.app.Service
import android.content.Context
import org.json.JSONObject
import java.io.File

/**
 * DNS tunnel protocols run in their own native worker processes. Each family
 * links only its pinned upstream implementation (no shared Go runtime, Xray
 * protocol alias, arbitrary carrier executable or direct fallback).
 */
internal object AvaDnsSupport {
    val families = setOf("dnstun", "slipstream", "masterdns", "cottendns", "soar")
    fun family(kind: String): String? = when (kind) {
        "dnstt", "vaydns" -> "dnstun"
        "slipstream" -> "slipstream"
        "masterdns", "stormdns" -> "masterdns"
        "cottendns" -> "cottendns"
        "soar" -> "soar"
        else -> null
    }
    @Volatile private var installed: Set<String> = emptySet()
    fun initialize(context: Context) {
        val dir = File(context.applicationInfo.nativeLibraryDir)
        val enabled = BuildConfig.AVA_DNS_FAMILIES.split(',').filter { it in families }.toSet()
        installed = enabled.filter { family ->
            File(dir, "libavadns_$family.so").isFile &&
                (family != "slipstream" || File(dir, "libslipstream_client.so").canExecute())
        }.toSet()
    }
    fun available(kind: String): Boolean = family(kind) in installed
    fun availableFamily(family: String): Boolean = family in installed
    fun marker(family: String): String = "avadns/$family/" + when(family){"cottendns"->"3";"masterdns","soar"->"2";else->"1"}
    fun serviceClass(kind: String): Class<out Service> = when (family(kind)) {
        "dnstun" -> AvaDnstunCoreService::class.java
        "slipstream" -> AvaSlipstreamCoreService::class.java
        "masterdns" -> AvaMasterDnsCoreService::class.java
        "cottendns" -> AvaCottenDnsCoreService::class.java
        "soar" -> AvaSoarCoreService::class.java
        else -> error("unsupported DNS tunnel")
    }
}

// One JNI object per Android process. Distinct libraries export the same ABI
// but only the worker's own library may be loaded in that process.
internal object AvaDnsNative {
    private var loaded: String? = null
    @Synchronized fun load(family: String): Boolean {
        if (loaded != null) return loaded == family
        if (!AvaDnsSupport.availableFamily(family)) return false
        return runCatching {
            System.loadLibrary("avadns_$family")
            check(nativeVersion() == AvaDnsSupport.marker(family))
            loaded = family
            true
        }.getOrDefault(false)
    }
    private external fun nativeVersion(): String
    external fun nativeStart(data: ByteArray, path: String, port: Int, user: String,
                             password: String, executable: String, privateDir: String): Long
    external fun nativeStop(id: Long)
}

abstract class AvaDnsCoreService : AvaProxyCoreService() {
    protected abstract val family: String
    override fun nativeAvailable() = AvaDnsNative.load(family)
    override fun startNative(data: ByteArray, path: String, port: Int, user: String, password: String): Long {
        require(data.size in 1..65536)
        require(AvaDnsSupport.family(JSONObject(data.toString(Charsets.UTF_8)).getString("type")) == family)
        val executable = if (family == "slipstream") {
            File(applicationInfo.nativeLibraryDir, "libslipstream_client.so").also { check(it.canExecute()) }.absolutePath
        } else ""
        // Runtime paths originate in the application, never from imported links.
        val privateDir = if (family == "slipstream") File(noBackupFilesDir, "slipstream").also {
            check(it.isDirectory || it.mkdirs())
        }.absolutePath else ""
        return AvaDnsNative.nativeStart(data, path, port, user, password, executable, privateDir)
    }
    override fun stopNative(id: Long) = AvaDnsNative.nativeStop(id)
}

class AvaDnstunCoreService : AvaDnsCoreService() { override val family = "dnstun" }
class AvaSlipstreamCoreService : AvaDnsCoreService() { override val family = "slipstream" }
class AvaMasterDnsCoreService : AvaDnsCoreService() { override val family = "masterdns" }
class AvaCottenDnsCoreService : AvaDnsCoreService() { override val family = "cottendns" }
class AvaSoarCoreService : AvaDnsCoreService() { override val family = "soar" }
