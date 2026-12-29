package com.avatun.mobile

import com.wireguard.config.Config
import com.wireguard.config.Interface

/** Keep the imported tunnel intact; change only the device's application ACL.
 * Like AmneziaWG, all preserves any explicit ACL embedded in the profile. */
internal object WireGuardAppTrafficPolicy {
    fun apply(config: Config, policy: AppTrafficPolicy.Snapshot): Config {
        require(policy.mode in setOf("all", "include", "exclude"))
        if (policy.mode == "all") return config
        require(policy.mode != "include" || policy.packages.isNotEmpty())
        val old = config.`interface`
        val builder = Interface.Builder()
            .setKeyPair(old.keyPair)
            .addAddresses(old.addresses)
            .addDnsServers(old.dnsServers)
            .addDnsSearchDomains(old.dnsSearchDomains)
        old.listenPort.ifPresent { builder.setListenPort(it) }
        old.mtu.ifPresent { builder.setMtu(it) }
        when (policy.mode) {
            "include" -> builder.includeApplications(policy.packages)
            "exclude" -> builder.excludeApplications(policy.packages)
        }
        return Config.Builder().setInterface(builder.build()).addPeers(config.peers).build()
    }
}
