package com.avatun.mobile

import org.json.JSONObject

fun main() {
    val saved = """{"mtu":1337,"dns":"10.0.0.1","ipv6":false,"route_order":"blocked","appMode":"include","packages":["com.old.app"],"localProxy":{"socks":10808,"http":10809}}"""
    val source = JSONObject(saved)
    val immutableKeys = source.keySet() - setOf("appMode", "packages")
    fun apply(mode: String, apps: List<String>): JSONObject {
        val result = JSONObject(XrayAppTrafficOptions.apply(saved, AppTrafficPolicy.Snapshot(mode, apps)))
        check(result.getString("appMode") == mode)
        val effective = result.getJSONArray("packages")
        check((0 until effective.length()).map(effective::getString) == if (mode == "all") emptyList() else apps.distinct())
        check(result.keySet() == source.keySet())
        for (key in immutableKeys) check(result.get(key).toString() == source.get(key).toString())
        return result
    }
    apply("all", listOf("com.stale.app"))
    apply("include", listOf("com.new.app", "com.new.app"))
    apply("exclude", listOf("com.blocked.app"))
    apply("exclude", emptyList())
    // Reject invalid or incomplete policy, never fall back to stale options.
    check(runCatching { apply("include", emptyList()) }.isFailure)
    check(runCatching { apply("invalid", emptyList()) }.isFailure)
    check(runCatching { XrayAppTrafficOptions.apply("broken", AppTrafficPolicy.Snapshot("all", emptyList())) }.isFailure)
    check(source.getString("appMode") == "include" && source.getJSONArray("packages").getString(0) == "com.old.app")
    println("Quick Xray overlay: stale all/include/exclude replaced, invalid policy rejected, non-ACL options preserved")
}
