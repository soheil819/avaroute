package com.avatun.mobile

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.net.URI

/** Local configuration editing uses the same restricted import boundary as
 * subscriptions. It never grants a new transport capability or disables TLS. */
internal object ProfileEditor {
    private fun objectValue(text: String): JSONObject {
        val tokener = JSONTokener(text)
        val value = tokener.nextValue() as? JSONObject ?: throw IllegalArgumentException()
        require(tokener.nextClean() == '\u0000')
        return value
    }

    fun editable(source: String): String = when {
        source.startsWith(XrayFullProfile.PREFIX) -> XrayFullProfile.parse(source).json.toString(2)
        source.startsWith(XraySubscription.JSON_PREFIX) ->
            objectValue(source.removePrefix(XraySubscription.JSON_PREFIX)).toString(2)
        DnsCarrierProfile.isLink(source) -> {
            val canonical = requireNotNull(DnsCarrierProfile.parse(source)).canonicalLink()
            objectValue(String(Base64.decode(canonical.substringAfter("://"), Base64.URL_SAFE), Charsets.UTF_8)).toString(2)
        }
        source.startsWith("vmess://", true) -> {
            val encoded=source.substringAfter("://").substringBefore('#').substringBefore('?')
            val decoded=runCatching { Base64.decode(encoded,Base64.DEFAULT) }.getOrElse { Base64.decode(encoded,Base64.URL_SAFE) }
            objectValue(String(decoded,Charsets.UTF_8)).toString(2)
        }
        else -> source
    }

    fun label(value: String): String = value.trim().also {
        require(it.isNotBlank() && it.length <= 100 && !it.contains("://") &&
            it.none { c -> c.isISOControl() || (Character.getType(c)==Character.FORMAT.toInt() && c!='\u200c' && c!='\u200d') })
    }

    data class Edited(val source: String, val row: XraySubscription.Row)
    fun source(original: String, edited: String): Edited {
        val input = edited.trim()
        require(input.isNotEmpty() && input.length <= 131072)
        if(input.startsWith("{")&&XrayFullProfile.eligible(original)){
            val json=objectValue(input)
            if(original.startsWith(XrayFullProfile.PREFIX)||json.has("inbounds")||json.has("outbounds")){
                require(json.has("inbounds")&&json.has("outbounds"))
                val full=XrayFullProfile.validate(json)
                val originalProtocol=if(original.startsWith(XrayFullProfile.PREFIX))XrayFullProfile.parse(original).protocol else XrayFullProfile.project(original).getString("protocol")
                require(full.protocol==originalProtocol)
                full.testConstruction()
                val stored=full.stored()
                val originalKind=if(original.startsWith(XrayFullProfile.PREFIX))full.kind() else XraySubscription.parse(
                    if(original.startsWith(XraySubscription.JSON_PREFIX))original.removePrefix(XraySubscription.JSON_PREFIX) else original).single().kind
                return Edited(stored,XraySubscription.Row(originalKind,originalKind,stored))
            }
        }
        val normalized = when {
            original.startsWith(XraySubscription.JSON_PREFIX) && input.startsWith("{") ->
                XraySubscription.JSON_PREFIX + XraySubscription.checkedOutbound(objectValue(input)).toString()
            original.startsWith("vmess://", true) && input.startsWith("{") -> {
                val json = objectValue(input)
                require(json.optString("add").isNotBlank() && json.optString("port").toIntOrNull() in 1..65535)
                "vmess://" + Base64.encodeToString(json.toString().toByteArray(), Base64.NO_WRAP)
            }
            DnsCarrierProfile.isLink(original) && input.startsWith("{") -> {
                val before=requireNotNull(DnsCarrierProfile.parse(original))
                val after=requireNotNull(DnsCarrierProfile.parseJson(objectValue(input)))
                require(after.kind==before.kind)
                after.copy(providerId=before.providerId,resolverDefaults=before.resolverDefaults).canonicalLink()
            }
            else -> input
        }
        require(normalized.length in 10..XrayIpc.MAX_CONFIG)
        // Reject malformed ordinary endpoints before the parser's share-link
        // scheme check. The runtime still validates the full core settings.
        if (normalized.substringBefore("://").lowercase() in setOf("vless","trojan","socks","socks5")) {
            val uri = URI(normalized)
            require(uri.host != null && uri.port in 1..65535)
        }
        require(normalized.startsWith(XraySubscription.JSON_PREFIX) || normalized.startsWith("{") ||
            !normalized.any { it=='\n' || it=='\r' })
        if(normalized.startsWith("vmess://",true)){
            val data=objectValue(editable(normalized))
            require(data.optString("add").isNotBlank() && data.optString("port").toIntOrNull() in 1..65535)
        }
        val row = if (normalized.startsWith(XraySubscription.JSON_PREFIX)) {
            XraySubscription.parse(normalized.removePrefix(XraySubscription.JSON_PREFIX)).single()
        } else {
            XraySubscription.standaloneNativeRow(normalized)?.takeIf { it.nativeConfig != null }
                ?: XraySubscription.parse(normalized).single()
        }
        require(row.profile != null || row.nativeConfig != null)
        // The persisted standalone form is the validated canonical profile, or
        // the original standalone native URI (whose parser runs again on load).
        val canonical = if (input == runCatching { editable(original) }.getOrNull()) original else row.profile ?: normalized
        return Edited(canonical, row)
    }

    fun native(kind: String, value: String): String {
        require(value.length <= 300000)
        val args = JSONArray(value)
        val list = List(args.length()) { args.get(it) as? String ?: throw IllegalArgumentException() }
        fun literal(s: String, max: Int) = s.isNotBlank() && s.length <= max &&
            s.none { it.isISOControl() || Character.getType(it)==Character.FORMAT.toInt() }
        fun credentials() = literal(list[1],256) && literal(list[2],1024)
        fun host(s:String) = s.length in 1..253 && s.matches(Regex("[A-Za-z0-9.:-]+"))
        when(kind) {
            "SSH" -> require(list.size==4 && host(list[0]) && list[1].toIntOrNull() in 1..65535 &&
                literal(list[2],256) && literal(list[3],1024))
            "OpenConnect" -> require(list.size==3 && parseServer(list[0])!=null && credentials())
            "SSTP" -> require(list.size==3 && parseSstpEndpoint(list[0])!=null && literal(list[1],128) && list[1].all { it.code in 32..126 } && literal(list[2],256))
            SoftEtherSstpProfile.KIND -> require(list.size==3 && SoftEtherSstpProfile.validArgs(list[0],list[1],list[2]))
            "IKEv2" -> require(list.size==4 && host(list[0]) && literal(list[1],256) && literal(list[2],256) && literal(list[3],1024))
            "L2TP/IPsec" -> require(list.size==4 && MmdSubscription.validL2tpArgs(list[0],list[1],list[2],list[3])!=null)
            "WireGuard" -> require(list.size==1 && list[0].length<=262144 &&
                list[0].reader().buffered().use { com.wireguard.config.Config.parse(it) }.peers.isNotEmpty())
            "AmneziaWG" -> require(list.size==1 && list[0].length<=262144 &&
                list[0].reader().buffered().use { org.amnezia.awg.config.Config.parse(it) }.peers.isNotEmpty())
            "OpenVPN TCP","OpenVPN UDP" -> require(list.size==3 &&
                importOpenVpnProfile(list[0],kind.substringAfterLast(' ').lowercase())!=null &&
                validOpenVpnSecret(list[1],256) && validOpenVpnSecret(list[2],1024))
            "SmartDNS" -> require(list.size==1 && JustDnsVpn.parseResolver(list[0])==list[0])
            "MTProto" -> require(list.size==1 && RebeccaSubscription.validMTProtoLink(list[0]))
            else -> throw IllegalArgumentException()
        }
        return JSONArray(list).toString()
    }
}
