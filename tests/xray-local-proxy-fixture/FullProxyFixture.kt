package com.avatun.mobile
import org.json.JSONArray
import org.json.JSONObject
import java.net.BindException

fun main() {
    val opts=JSONObject().put("localProxy",JSONObject().put("socks",10808).put("http",10809))
    val proxy=checkNotNull(XrayLocalProxy.parse(opts))
    val tun=JSONObject().put("protocol","tun").put("tag","vpn")
    val custom=JSONObject().put("listen","127.0.0.1").put("port",19090).put("settings",JSONObject()).put("protocol","http").put("tag","user-inbound")
    val full=JSONArray().put(tun).put(custom)
    proxy.appendMissingTo(full)
    check(full.length()==4 && full.getJSONObject(1)==custom)
    for(i in 2..3)check(full.getJSONObject(i).getString("listen")=="127.0.0.1")
    val existing=full.toString()
    proxy.appendMissingTo(full)
    check(full.toString()==existing)
    // User port, reserved tag or different auth must be rejected transactionally.
    for(conflict in listOf(
        JSONObject(custom.toString()).put("port",10809),
        JSONObject(custom.toString()).put("tag","ava-local-http"),
        JSONObject(full.getJSONObject(2).toString()).put("settings",JSONObject().put("auth","password"))
    )) {
        val candidate=JSONArray().put(tun).put(conflict)
        val before=candidate.toString()
        check(runCatching{proxy.appendMissingTo(candidate)}.exceptionOrNull() is BindException)
        check(candidate.toString()==before)
    }
    val reserved=JSONArray().put(tun)
    check(runCatching{proxy.appendMissingTo(reserved,setOf("ava-local-http"))}.exceptionOrNull() is BindException)
    check(reserved.length()==1)
    println("Custom full JSON local proxies: append, exact reuse, no port/tag/auth shadowing, transactional rejection passed")
}
