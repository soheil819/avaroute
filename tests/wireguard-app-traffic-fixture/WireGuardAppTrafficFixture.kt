package com.avatun.mobile

import com.wireguard.config.Config
import com.wireguard.crypto.KeyPair

fun main() {
    // Synthetic private/public keys generated only for config construction.
    val key = KeyPair().privateKey.toBase64()
    val peer = KeyPair().publicKey.toBase64()
    val profile = """
        [Interface]
        PrivateKey = $key
        Address = 10.77.0.2/32, fd00::2/128
        DNS = 10.77.0.1, example.test
        ListenPort = 12345
        MTU = 1337
        ExcludedApplications = com.original.app
        [Peer]
        PublicKey = $peer
        AllowedIPs = 0.0.0.0/0, ::/0
        Endpoint = 192.0.2.1:51820
        PersistentKeepalive = 25
    """.trimIndent().reader().buffered().use(Config::parse)
    val initial = profile.toWgQuickString()
    check(WireGuardAppTrafficPolicy.apply(profile, AppTrafficPolicy.Snapshot("all", emptyList())) === profile)
    val allow = WireGuardAppTrafficPolicy.apply(profile, AppTrafficPolicy.Snapshot("include", listOf("com.allowed.app", "com.allowed.other")))
    check(allow.`interface`.includedApplications == setOf("com.allowed.app", "com.allowed.other"))
    check(allow.`interface`.excludedApplications.isEmpty())
    val deny = WireGuardAppTrafficPolicy.apply(profile, AppTrafficPolicy.Snapshot("exclude", listOf("com.denied.app")))
    check(deny.`interface`.includedApplications.isEmpty())
    check(deny.`interface`.excludedApplications == setOf("com.denied.app"))
    check(runCatching { WireGuardAppTrafficPolicy.apply(profile, AppTrafficPolicy.Snapshot("include", emptyList())) }.isFailure)
    for (out in listOf(allow, deny)) {
        check(out.peers == profile.peers)
        check(out.`interface`.keyPair.privateKey == profile.`interface`.keyPair.privateKey)
        check(out.`interface`.addresses == profile.`interface`.addresses)
        check(out.`interface`.dnsServers == profile.`interface`.dnsServers)
        check(out.`interface`.dnsSearchDomains == profile.`interface`.dnsSearchDomains)
        check(out.`interface`.listenPort == profile.`interface`.listenPort)
        check(out.`interface`.mtu == profile.`interface`.mtu)
    }
    check(profile.toWgQuickString() == initial)
    println("Real WireGuard config: all/include/exclude, empty-include reject, immutable imported config and preserved peers/key/address/DNS/port/MTU passed")
}
