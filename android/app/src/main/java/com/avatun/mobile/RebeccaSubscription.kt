package com.avatun.mobile

import com.wireguard.config.Config
import okhttp3.HttpUrl
import org.json.JSONArray
import org.json.JSONObject

/** Rebecca's documented subscription /info gives access profiles omitted from
 * the ordinary share-link response. Treat it as data, never as a web page. */
internal object RebeccaSubscription {
    private const val MAX_ITEMS = 128
    private val controls = Regex("[\\p{Cc}\\p{Cf}]")
    private val path = Regex("^/sub/[A-Za-z0-9_-]{16,128}/?$")
    private val safeTag = Regex("[A-Za-z0-9._-]{1,160}")
    private val remoteHost = Regex("[A-Za-z0-9_.:\\[\\]-]{1,253}")
    private val ovAuthOpen = "<auth-user-pass>"
    private val ovAuthClose = "</auth-user-pass>"

    fun infoUrl(link: HttpUrl): HttpUrl? =
        link.takeIf { it.isHttps && it.query == null && path.matches(it.encodedPath) }
            ?.newBuilder()?.encodedPath(link.encodedPath.trimEnd('/') + "/info")?.build()

    private fun array(value: JSONObject, field: String): List<JSONObject> {
        val records = value.optJSONArray(field) ?: return emptyList()
        if (records.length() > MAX_ITEMS) throw XraySubscription.ImportError("E_SUB_SIZE")
        return (0 until records.length()).mapNotNull(records::optJSONObject)
    }

    private fun text(obj: JSONObject, key: String, max: Int): String? =
        (obj.opt(key) as? String)?.takeIf { it.isNotBlank() && it.length <= max && !controls.containsMatchIn(it) }

    private fun title(obj: JSONObject, fallback: String) =
        sequenceOf("remark", "host_name", "filename", "host_tag")
            .mapNotNull { text(obj, it, 512)?.trim()?.take(100) }.firstOrNull() ?: fallback

    private fun downloadUrl(base: HttpUrl, value: String, folder: String, extension: String): HttpUrl? {
        val link = base.resolve(value) ?: return null
        if (!link.isHttps || link.host != base.host || link.port != base.port ||
            link.username.isNotEmpty() || link.password.isNotEmpty() || link.query != null || link.fragment != null) return null
        val prefix = base.encodedPath.trimEnd('/') + "/$folder/"
        if (!link.encodedPath.startsWith(prefix) || !link.encodedPath.endsWith(extension)) return null
        val tag = link.encodedPath.removePrefix(prefix).removeSuffix(extension)
        if (!safeTag.matches(tag)) return null
        return link
    }

    private fun credentials(obj: JSONObject): Pair<String, String>? {
        val user = text(obj, "username", 256) ?: return null
        val password = text(obj, "password", 1024) ?: return null
        return user to password
    }

    private fun remote(obj: JSONObject, protocol: String, kind: String): MmdSubscription.Profile {
        val host = text(obj, "server", 253)?.takeIf(remoteHost::matches)
        val port = obj.optInt("port", -1)
        val login = credentials(obj)
        val args = if (host == null || obj.optString("protocol") != protocol ||
            obj.optString("auth_mode") != "password" || login == null) null else when (kind) {
            "IKEv2" -> if (port == 500) listOf(host.removeSurrounding("[", "]"), host.removeSurrounding("[", "]"), login.first, login.second) else null
            else -> if (port in 1..65535) runCatching {
                val url = HttpUrl.Builder().scheme("https").host(host).port(port).build().toString()
                listOf(url, login.first, login.second)
            }.getOrNull() else null
        }
        return MmdSubscription.Profile(kind, title(obj, kind), args)
    }

    internal fun openVpn(name: String, config: String): MmdSubscription.Profile {
        val normalized = config.replace("\r\n", "\n")
        val mode = Regex("(?m)^proto[ \\t]+(udp|tcp)(?:[46])?(?:-client)?[ \\t]*$").find(normalized)
            ?.groupValues?.get(1) ?: return MmdSubscription.Profile("OpenVPN", name, null)
        val kind = "OpenVPN ${mode.uppercase()}"
        val unavailable = MmdSubscription.Profile(kind, name, null)
        val lines = normalized.split('\n')
        val starts = lines.indices.filter { lines[it].trim().equals(ovAuthOpen, true) }
        val ends = lines.indices.filter { lines[it].trim().equals(ovAuthClose, true) }
        var user = ""
        var pass = ""
        val start = starts.singleOrNull()
        val end = ends.singleOrNull()
        if (starts.isNotEmpty() || ends.isNotEmpty()) {
            if (start == null || end != start + 3 ||
                lines.any { it.trim().startsWith("auth-user-pass") }) return unavailable
            user = lines[start + 1]
            pass = lines[start + 2]
            if (user.isBlank() || pass.isBlank() || user.length > 256 || pass.length > 1024 ||
                controls.containsMatchIn(user) || controls.containsMatchIn(pass)) return unavailable
        }
        val clean = lines.mapIndexedNotNull { i, line ->
            when {
                start != null && end != null && i in (start + 1)..end -> null
                i == start -> "auth-user-pass"
                // Windows-only DNS handling and a desktop socket performance hint.
                line.trim() in setOf("block-outside-dns", "fast-io") -> null
                else -> line
            }
        }.joinToString("\n")
        val verified = validateOpenVpnProfile(clean) ?: return unavailable
        return MmdSubscription.Profile(kind, name, listOf(verified, user, pass))
    }

    private fun wireGuardConfig(body: String?): String? = body
        ?.takeIf { it.length in 1..131072 && '\u0000' !in it }
        ?.let { runCatching { Config.parse(it.reader().buffered()).takeIf { cfg -> cfg.peers.isNotEmpty() }?.toWgQuickString() }.getOrNull() }

    fun profiles(base: HttpUrl, json: String, download: (HttpUrl) -> String?): List<MmdSubscription.Profile>? {
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return null
        val openvpn = root.optJSONObject("openvpn") ?: return null
        val wg = root.optJSONObject("wireguard") ?: return null
        if (root.optJSONObject("user") == null || openvpn.optJSONArray("profiles") == null ||
            wg.optJSONArray("profiles") == null || root.optJSONArray("ikev2") == null ||
            root.optJSONArray("l2tp") == null || root.optJSONArray("anyconnect") == null) return null
        val ovRecords = array(openvpn, "profiles")
        // Budget is enforced by the caller as well. Preserve metadata when a file is unavailable.
        val fetched = mutableMapOf<HttpUrl, String?>()
        fun body(rec: JSONObject, folder: String, extension: String): String? {
            val url = text(rec, "download_url", 8192)?.let { downloadUrl(base, it, folder, extension) } ?: return null
            if (url in fetched) return fetched[url]
            if (fetched.size >= 12) return null
            return download(url).also { fetched[url] = it }
        }
        return buildList {
            addAll(array(wg, "profiles").map { rec ->
                val link = text(rec, "link", 8192)?.let { WireGuardSubscriptionLink.parse(it, 1) }
                val config = link?.config ?: wireGuardConfig(textMultiline(rec, "body"))
                    ?: wireGuardConfig(body(rec, "wg", ".conf"))
                MmdSubscription.Profile("WireGuard", title(rec, "WireGuard"), config?.let(::listOf))
            })
            root.optJSONObject("amneziawg")?.let { awg ->
                for (rec in array(awg, "profiles")) {
                    val body = textMultiline(rec, "body") ?: body(rec, "awg", ".conf")
                    // Use the existing AmneziaWG parser guard, not the WireGuard engine.
                    val profile = body?.let {
                        MmdSubscription.downloaded(MmdSubscription.Download(base, "awg-rebecca"), it, emptyList())
                    }
                    add(MmdSubscription.Profile("AmneziaWG", title(rec, "AmneziaWG"), profile?.args))
                }
            }
            for ((field, kind) in listOf("ikev2" to "IKEv2", "anyconnect" to "OpenConnect", "sstp" to "SSTP")) {
                addAll(array(root, field).map { remote(it, field, kind) })
            }
            for ((field, kind) in listOf("l2tp" to "L2TP/IPsec", "pptp" to "PPTP", "gre" to "GRE")) {
                // Metadata only: never store unused legacy authentication material.
                addAll(array(root, field).map { MmdSubscription.Profile(kind, title(it, kind), null) })
            }
            for (rec in ovRecords) {
                val name = title(rec, "OpenVPN")
                val profile = body(rec, "ov", ".ovpn")?.let { openVpn(name, it) }
                add(profile ?: MmdSubscription.Profile("OpenVPN", name, null))
            }
        }
    }

    private fun textMultiline(obj: JSONObject, key: String) =
        (obj.opt(key) as? String)?.takeIf { it.length in 1..131072 && '\u0000' !in it }
}
