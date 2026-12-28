package com.avatun.mobile

import java.net.URI
import java.net.URLDecoder

/** Rebecca's SoftEther listener supports Microsoft SSTP only when explicitly
 * advertised. PPP authenticates as username@hub. The existing SSTP engine
 * verifies TLS; a native SoftEther link is not a license to bypass that check.
 * Separate dial host/SNI cannot currently be represented by the SSTP engine. */
internal object SoftEtherSstpProfile {
    const val KIND = "SoftEther (SSTP)"
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val hubName = Regex("[A-Za-z0-9_-]{1,128}")
    private val userName = Regex("[A-Za-z0-9_.-]{1,128}")
    private val dnsName = Regex("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")
    data class Profile(val endpoint: String, val username: String, val password: String, val title: String)

    private fun decode(raw: String, form: Boolean): String =
        URLDecoder.decode(if (form) raw else raw.replace("+", "%2B"), "UTF-8")
    private fun validHost(host: String) = host.length <= 253 && host.split('.').all(dnsName::matches) &&
        !host.equals("localhost", true) && !host.endsWith(".localhost", true) &&
        !host.matches(Regex("[0-9.]+"))
    private fun validPassword(pass: String) = pass.length in 1..256 && !controls.containsMatchIn(pass) &&
        '\uFFFD' !in pass && pass.isNotBlank()

    fun validArgs(endpoint: String, username: String, password: String): Boolean = runCatching {
        val uri = URI(endpoint)
        val host = uri.host ?: error("endpoint")
        require(validHost(host) && uri.scheme == "https" && uri.port in 1..65535 &&
                endpoint == "https://$host:${uri.port}/")
        val names = username.split('@')
        require(username.length <= 128 && names.size == 2 && userName.matches(names[0]) &&
                hubName.matches(names[1]) && validPassword(password))
        true
    }.getOrDefault(false)

    fun parse(link: String): Profile? = runCatching {
        require(link.length in 10..8192 && link.none(Char::isWhitespace) && !controls.containsMatchIn(link))
        val uri = URI(link)
        require(uri.scheme.equals("softether", true) && uri.port in 1..65535)
        val host = uri.host ?: error("host")
        // The current SSTP engine requires a DNS endpoint and verifies that name.
        // Reject literal local/wildcard addresses and deliberate host substitutions.
        require(validHost(host))
        val rawInfo = uri.rawUserInfo ?: error("credentials")
        require(':' in rawInfo)
        // Rebecca uses Go url.QueryEscape for userinfo, including spaces as +.
        val user = decode(rawInfo.substringBefore(':'), true)
        val pass = decode(rawInfo.substringAfter(':'), true)
        require(userName.matches(user) && validPassword(pass))
        val rawPath = uri.rawPath ?: error("hub")
        require(rawPath.startsWith('/') && rawPath.count { it == '/' } == 1)
        val hub = decode(rawPath.substring(1), false)
        require(hubName.matches(hub))
        val combined = "$user@$hub"
        require(combined.length <= 128) // SSTP module limits the whole PPP identity.
        val query = mutableMapOf<String, String>()
        for (pair in (uri.rawQuery ?: error("query")).split('&')) {
            require('=' in pair)
            val key = decode(pair.substringBefore('='), true)
            val value = decode(pair.substringAfter('='), true)
            require(key in setOf("sstp", "sni", "openvpn", "l2tp") && query.put(key, value) == null)
        }
        require(query["sstp"] == "1")
        require(listOfNotNull(query["openvpn"], query["l2tp"]).all { it in setOf("0", "1") })
        require(query["sni"]?.equals(host, true) != false)
        val title = uri.rawFragment?.let { decode(it, false) }
            ?.takeIf { it.isNotBlank() && it.length <= 100 && !controls.containsMatchIn(it) &&
                    !it.contains(pass) && !it.contains(user) } ?: "SoftEther"
        val endpoint = "https://$host:${uri.port}/"
        require(validArgs(endpoint, combined, pass))
        Profile(endpoint, combined, pass, title)
    }.getOrNull()
}
