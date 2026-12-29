package com.avatun.mobile

/** Keep transport setup and HTTP measurement budgets distinct. The outer IPC
 * budget must outlive native startup, the request, and explicit bridge cleanup.
 * Cold probes always use a disposable private process. */
internal object AvaProbePolicy {
    const val NATIVE_READY_MS = 45_000L
    const val DNS_HTTP_MIN_SECONDS = 30
    private const val DNS_BRIDGE_MS = 60_000L // 8s bind + 45s start + 5s stop
    private const val OTHER_BRIDGE_MS = 30_000L // 8s bind + 15s start + 5s stop
    private const val IPC_GRACE_MS = 12_000L
    private val dnsSchemes = setOf("dnst", "dnstt", "vaydns", "slipnet", "slipstream",
        "masterdns", "stormdns", "cottendns", "soar", "dns-tunnel")
    private val directSchemes = setOf("vless","vmess","trojan","ss","shadowsocks","socks","socks5","masque")

    fun isDns(profile: String?): Boolean = profile?.substringBefore("://")?.lowercase() in dnsSchemes

    fun requiresBridgeBudget(profile: String?): Boolean {
        if (profile.isNullOrBlank()) return false
        if (profile.startsWith("ava-outbound:") || profile.startsWith("ava-core:")) return false
        return profile.substringBefore("://").lowercase() !in directSchemes
    }

    fun httpTimeoutSeconds(requested: Int, profiles: List<String?>): Int =
        if (profiles.any(::isDns)) maxOf(requested, DNS_HTTP_MIN_SECONDS) else requested

    fun coldBudgetMs(requested: Int, profiles: List<String?>): Long =
        profiles.sumOf {
            when {
                isDns(it) -> DNS_BRIDGE_MS
                requiresBridgeBudget(it) -> OTHER_BRIDGE_MS
                else -> 0L
            }
        } + httpTimeoutSeconds(requested, profiles) * 1000L + IPC_GRACE_MS

    fun liveBudgetMs(requested: Int): Long = requested * 1000L + 5_000L

    fun acceptsStatus(path: String, status: Int): Boolean =
        if (path == "/generate_204") status == 204 else status in 200..399
}

/** Only this application's dedicated, disposable probe process may be
 * terminated after a hard IPC deadline. Never kill the primary VPN process. */
internal object AvaProbeProcess {
    fun stopTimedOutProbe(context: android.content.Context) {
        runCatching {
            val manager = context.getSystemService(android.app.ActivityManager::class.java) ?: return
            val expected = context.packageName + ":xrayprobe"
            manager.runningAppProcesses.orEmpty()
                .filter { it.processName == expected && it.uid == context.applicationInfo.uid &&
                    it.pid != android.os.Process.myPid() && it.pid > 0 }
                .forEach { android.os.Process.killProcess(it.pid) }
        }
    }
}
