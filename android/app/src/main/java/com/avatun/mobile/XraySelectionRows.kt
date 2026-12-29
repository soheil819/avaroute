package com.avatun.mobile

import org.json.JSONArray

/** Validates the exact row shape before encrypted selection persistence.
 * Keep this allowlist synchronized with the native subscription parser and UI.
 */
internal fun validateCachedSubscriptionRows(rows: JSONArray) {
    require(rows.length() <= 1024)
    for (i in 0 until rows.length()) {
        val row = rows.getJSONObject(i)
        require(row.length() in 3..7 && row.keys().asSequence().all { it in setOf("name","kind","profile","nativeConfig","localEdit","localEditKey","dnsResolverKey") } && (!row.has("localEdit") || row.opt("localEdit") == true) && row.has("profile") && row.getString("name").length <= 256 && row.getString("kind").length <= 256)
        if(row.has("dnsResolverKey"))require(row.getString("dnsResolverKey").matches(Regex("[a-f0-9]{64}"))&&!row.isNull("profile")&&DnsCarrierProfile.isLink(row.getString("profile")))
        if(row.has("localEditKey")) require(row.optBoolean("localEdit") && row.getString("localEditKey").matches(Regex("[a-f0-9]{64}")))
        if (row.has("nativeConfig")) {
            require(row.isNull("profile") && row.getString("kind") in setOf("SSH","OpenConnect","SSTP",SoftEtherSstpProfile.KIND,"IKEv2","WireGuard","AmneziaWG","OpenVPN TCP","OpenVPN UDP","L2TP/IPsec","MTProto","SmartDNS"))
            val value=row.getString("nativeConfig")
            require(value.length<=300000)
            val arguments=JSONArray(value)
            require(arguments.length() in 1..4)
            for(j in 0 until arguments.length())require(arguments.get(j) is String)
            if (row.getString("kind") == SoftEtherSstpProfile.KIND) {
                require(arguments.length() == 3 && SoftEtherSstpProfile.validArgs(
                    arguments.getString(0), arguments.getString(1), arguments.getString(2)))
            }
            if (row.getString("kind") == "SmartDNS") {
                require(arguments.length()==1 && JustDnsVpn.parseResolver(arguments.getString(0))==arguments.getString(0))
            }
            if (row.getString("kind") == "MTProto") {
                require(arguments.length()==1 && RebeccaSubscription.validMTProtoLink(arguments.getString(0)))
            }
            if (row.getString("kind") == "L2TP/IPsec") {
                require(arguments.length() == 4 && MmdSubscription.validL2tpArgs(
                    arguments.getString(0), arguments.getString(1), arguments.getString(2), arguments.getString(3)) != null)
            }
        }
        if (!row.isNull("profile")) {
            require(!row.getString("kind").equals("L2TP/IPsec", ignoreCase = true) &&
                !row.getString("kind").equals(SoftEtherSstpProfile.KIND, ignoreCase = true))
            val profile = row.getString("profile")
            require(profile.length in 10..XrayIpc.MAX_CONFIG)
            if(profile.startsWith(XrayFullProfile.PREFIX))require(row.optBoolean("localEdit")&&XrayFullProfile.parse(profile).matchesKind(row.getString("kind")))
            if(DnsCarrierProfile.isLink(profile) || row.getString("kind") in setOf("DNSTT","VayDNS","SlipStream","MasterDNS","StormDNS","CottenDNS","Soar","DNS Tunnel")) {
                val dns = DnsCarrierProfile.parse(profile)
                require(dns != null && dns.displayKind == row.getString("kind") && DnsCarrierProfile.available(dns.kind))
            }
        }
    }
}
