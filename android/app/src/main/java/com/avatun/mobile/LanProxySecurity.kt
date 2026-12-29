package com.avatun.mobile

import java.net.Inet4Address
import java.net.InetAddress
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** Only a private IPv4 address on a bounded, identified Wi-Fi/tether interface
 * may listen. Never bind 0.0.0.0, a mobile WAN address, IPv6 or a VPN TUN. */
@ConsistentCopyVisibility
internal data class LanProxyScope private constructor(
    val interfaceName: String, val address: Inet4Address, val prefixLength: Int
) {
    private val bits: Long get() = unsigned(address)
    private val mask: Long get() = (0xffffffffL shl (32-prefixLength)) and 0xffffffffL
    fun accepts(peer: InetAddress): Boolean {
        if (peer !is Inet4Address || !privateAddress(peer)) return false
        val remote = unsigned(peer)
        val network = bits and mask
        val broadcast = network or (mask xor 0xffffffffL)
        return remote != bits && remote != network && remote != broadcast && remote and mask == network
    }
    companion object {
        private fun unsigned(a: Inet4Address): Long = a.address.fold(0L) { v,b -> (v shl 8) or (b.toLong() and 255L) }
        private fun privateAddress(a: Inet4Address): Boolean {
            val b=a.address.map { it.toInt() and 255 }
            return b[0]==10 || b[0]==172 && b[1] in 16..31 || b[0]==192 && b[1]==168
        }
        // Some older OEMs expose a dedicated Wi-Fi AP interface but not the
        // public tethering API. Never infer AP merely from wlan0/wlan1.
        fun dedicatedApName(name:String):Boolean = name.matches(Regex("(?i)(ap|softap|swlan)[0-9]{1,3}"))
        fun of(name: String, address: InetAddress?, prefix: Int): LanProxyScope? {
            if (address !is Inet4Address || !privateAddress(address) || prefix !in 16..30 ||
                !name.matches(Regex("[A-Za-z0-9_.-]{1,32}"))) return null
            val scope=LanProxyScope(name,address,prefix)
            val host=scope.bits and (scope.mask xor 0xffffffffL)
            if (host==0L || host==(scope.mask xor 0xffffffffL)) return null
            return scope
        }
    }
}

/** Per-session credentials, never saved to preferences, logs, remote profile
 * or sent upstream. Local proxy auth is plaintext on the trusted LAN. */
internal class LanProxyAuth private constructor(val password: String) {
    val username: String get() = "ava"
    override fun toString(): String = "LanProxyAuth(<redacted>)"
    private val expected = "$username:$password".toByteArray(Charsets.US_ASCII)
    fun accepts(user: ByteArray, pass: ByteArray):Boolean =
        user.size==username.length && pass.size==password.length &&
            MessageDigest.isEqual(expected,user+byteArrayOf(58)+pass)
    /** RFC 1929, after the server selected auth method 0x02. Empty/wrong
     * credentials fail; the client may not downgrade to anonymous SOCKS. */
    fun authenticateSocks(input: java.io.DataInputStream, output: java.io.OutputStream):Boolean {
        if(input.readUnsignedByte()!=1)return false
        val user=ByteArray(input.readUnsignedByte()).also(input::readFully)
        val pass=ByteArray(input.readUnsignedByte()).also(input::readFully)
        val valid=try{accepts(user,pass)}finally{user.fill(0);pass.fill(0)}
        output.write(byteArrayOf(1,if(valid)0 else 1));output.flush()
        return valid
    }
    fun acceptsHttp(headers: List<String>):Boolean {
        val auth=headers.filter { it.substringBefore(':').equals("Proxy-Authorization",true) }
        if(auth.size!=1)return false
        val parts=auth.single().substringAfter(':').trim().split(Regex("\\s+"),limit=2)
        if(parts.size!=2||!parts[0].equals("Basic",true)||parts[1].length>256)return false
        val raw=runCatching { Base64.getDecoder().decode(parts[1]) }.getOrNull() ?: return false
        return try { MessageDigest.isEqual(expected,raw) } finally { raw.fill(0) }
    }
    companion object {
        fun create():LanProxyAuth=LanProxyAuth(ByteArray(24).also { SecureRandom().nextBytes(it) }
            .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it).also { _ -> it.fill(0) } })
    }
}
