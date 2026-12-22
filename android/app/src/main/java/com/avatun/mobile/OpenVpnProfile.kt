package com.avatun.mobile

import java.util.Locale

// Transport remains the upstream engine. This gate intentionally rejects unsafe, file-backed,
// platform-specific, or ambiguous directives instead of executing or silently changing them.
internal fun validateOpenVpnProfile(input: String, onReject: ((String) -> Unit)? = null): String? {
    fun reject(reason: String): String? { onReject?.invoke(reason); return null }
    if (input.length !in 1..131_072 || input.any { it.code < 32 && it !in "\r\n\t" || it.code == 127 }) return reject("input")
    val normalized = input.trimStart('\uFEFF').replace("\r\n", "\n")
    if ('\r' in normalized) return reject("cr")
    val insideAllowed = setOf("ca", "cert", "key", "tls-auth", "tls-crypt", "tls-crypt-v2", "extra-certs")
    val engineValues = setOf(
        "proto", "port", "remote", "remote-random", "remote-random-hostname", "nobind",
        "resolv-retry", "connect-retry", "connect-retry-max", "connect-timeout", "server-poll-timeout", "persist-key", "persist-tun",
        "ping", "ping-restart", "ping-exit", "keepalive", "explicit-exit-notify", "auth",
        "cipher", "data-ciphers", "data-ciphers-fallback", "auth-nocache", "auth-retry",
        "tls-cipher", "tls-ciphersuites", "tls-version-min", "tls-version-max",
        "verify-x509-name", "peer-fingerprint", "key-direction", "reneg-sec", "reneg-bytes",
        "tun-mtu", "mssfix", "sndbuf", "rcvbuf", "verb", "mute", "pull", "route",
        "route-ipv6", "route-nopull", "route-delay", "route-metric", "redirect-gateway",
        "redirect-private", "ifconfig", "ifconfig-ipv6", "topology", "dhcp-option",
        "block-ipv6", "allow-compression", "tls-cert-profile", "setenv",
    )
    val opening = Regex("^<([a-z0-9-]+)>$")
    val closing = Regex("^</([a-z0-9-]+)>$")
    val sep = Regex("[ \t]+")
    var inline: String? = null
    val seen = mutableSetOf<String>()
    var dev = false
    var remote = false
    var remoteCert = false
    var fingerprint = false
    for (raw in normalized.lineSequence()) {
        val line = raw.trim()
        if (line.length > 8192) return reject("line_size")
        if (inline != null) {
            if (closing.matchEntire(line)?.groupValues?.get(1) == inline) inline = null
            else if ('<' in line || '>' in line) return reject("inline_markup:$inline")
            continue
        }
        if (line.isEmpty() || line.startsWith("#") || line.startsWith(";")) continue
        val tag = opening.matchEntire(line)?.groupValues?.get(1)
        if (tag != null) {
            if (tag !in insideAllowed || !seen.add(tag)) return reject("inline_tag:$tag")
            inline = tag
            continue
        }
        if ('<' in line || '>' in line || '\\' in line) return reject("directive_markup")
        // Reject quoted directives, comments after arguments, and --option aliases to eliminate ambiguity.
        val keyword = line.substringBefore(' ').substringBefore('\t')
        val args = line.removePrefix(keyword).trim()
        val words = if (args.isEmpty()) emptyList() else args.split(sep)
        if (keyword != keyword.lowercase(Locale.ROOT) || keyword.startsWith("-") || ('#' in args) || (';' in args)) return reject("directive_syntax:$keyword")
        when (keyword) {
            "client", "pull", "tls-client", "auth-user-pass" -> if (words.isNotEmpty()) return reject("args:$keyword")
            "dev" -> { if (words != listOf("tun") || dev) return reject("args:dev"); dev = true }
            "dev-type" -> if (words != listOf("tun")) return reject("args:dev-type")
            "remote" -> {
                if (words.size !in 1..3 || !words[0].matches(Regex("[A-Za-z0-9_.:\\[\\]-]{1,253}")) ||
                    (words.size >= 2 && words[1].toIntOrNull() !in 1..65535) ||
                    (words.size == 3 && !validOpenVpnProto(words[2]))) return reject("args:remote")
                remote = true
            }
            "proto" -> if (!validOpenVpnProto(words.singleOrNull())) return reject("args:proto")
            "remote-cert-tls" -> { if (words != listOf("server") || remoteCert) return reject("args:remote-cert-tls"); remoteCert = true }
            "peer-fingerprint" -> {
                if (words.size != 1 || !words[0].matches(Regex("(?i)([a-f0-9]{2}:){31}[a-f0-9]{2}"))) return reject("args:peer-fingerprint")
                fingerprint = true
            }
            "allow-compression" -> if (words != listOf("no")) return reject("args:allow-compression")
            "connect-timeout", "server-poll-timeout" -> if (words.singleOrNull()?.toIntOrNull()?.let { it in 1..65535 } != true) return reject("args:$keyword")
            "tls-cert-profile" -> if (words != listOf("preferred") && words != listOf("suiteb")) return reject("args:tls-cert-profile")
            "tls-version-min", "tls-version-max" -> if (words.singleOrNull() !in setOf("1.2", "1.3")) return reject("args:$keyword")
            "pull-filter" -> if (args !in setOf("ignore ping", "ignore \"ping\"")) return reject("args:pull-filter")
            "setenv" -> {
                // Some OpenVPN 2 exporters mark the negotiation hint optional for
                // OpenVPN 3. Accept exactly this hint, not arbitrary optional options.
                if (words != listOf("CLIENT_CERT", "0") &&
                    !(words.size == 3 && words.take(2) == listOf("opt", "data-ciphers") &&
                      words[2].length <= 127 && words[2].matches(Regex("[A-Za-z0-9-]+(?::[A-Za-z0-9-]+)*")))) return reject("args:setenv")
            }
            else -> if (keyword !in engineValues) return reject("unknown:$keyword")
        }
    }
    if (inline != null || !dev || !remote || !remoteCert || ("ca" !in seen && !fingerprint)) return reject("required_directive")
    return normalized
}

/** Canonicalize self-contained exported profiles before the existing strict engine gate.
 * Do not interpret credential text as directives or change TLS/authentication policy. */
internal class ImportedOpenVpn(val config: String, val username: String, val password: String,
                               val remotes: List<OpenVpnRemote>) {
    val kind: String get() = if (remotes.all { it.proto.startsWith("tcp") }) "OpenVPN TCP" else "OpenVPN UDP"
}
internal data class OpenVpnRemote(val host: String, val port: Int, val proto: String)

internal fun importOpenVpnProfile(input: String, expectedProtocol: String? = null,
                                 requireServerRoleIfMissing: Boolean = true): ImportedOpenVpn? {
    if (input.length !in 1..131072 || input.any { it.code < 32 && it !in "\r\n\t" || it.code == 127 }) return null
    val text = input.trimStart('\uFEFF').replace("\r\n", "\n")
    if ('\r' in text) return null
    val output = mutableListOf<String>()
    val credentialLines = mutableListOf<String>()
    var block: String? = null
    var inlineAuth = false
    var bareAuth = false
    var inlineReference = false
    var authPosition: Int? = null
    var connectionRemote = false
    var connectionProto: String? = null
    val simples = mutableListOf<String>()
    val inlineTags = mutableSetOf<String>()
    val inlineRefs = mutableSetOf<String>()
    var inlineKeyDirection: String? = null
    var remoteBlockCount = 0
    val connectionExitOptions = mutableListOf<String?>()
    val opening = Regex("^<([a-z0-9-]+)>$")
    val closing = Regex("^</([a-z0-9-]+)>$")
    val cosmetic = Regex("""^setenv[ \t]+FRIENDLY_NAME[ \t]+"(?:[^"\\]|\\["\\])*"$""")
    val separator = Regex("[ \t]+")
    for (raw in text.lineSequence()) {
        val line = raw.trim()
        if (line.length > 8192) return null
        if (block != null) {
            if (closing.matchEntire(line)?.groupValues?.get(1) == block) {
                when (block) {
                    "auth-user-pass" -> if (credentialLines.size != 2) return null
                    "connection" -> {
                        if (!connectionRemote) return null
                        val remote = simples.singleOrNull { it.startsWith("remote ") } ?: return null
                        val words = remote.split(separator)
                        if (connectionProto != null && words.size == 4 && words[3] != connectionProto) return null
                        if (connectionProto != null && words.size != 4) {
                            // Explicit per-remote protocol requires a port in OpenVPN syntax.
                            if (words.size != 3) return null
                            output += "$remote $connectionProto"
                        } else output += remote
                        connectionExitOptions += simples.filter { it.startsWith("explicit-exit-notify") }.let { options ->
                            if (options.size > 1) return null
                            options.singleOrNull()
                        }
                        remoteBlockCount++
                        simples.clear()
                        connectionRemote = false
                        connectionProto = null
                    }
                    else -> output += raw
                }
                block = null
                continue
            }
            // Authentication blocks carry two literal lines; do not strip spaces from secrets.
            if (block == "auth-user-pass") {
                if (credentialLines.size >= 2 || raw.isBlank() || '<' in raw || '>' in raw) return null
                credentialLines += raw
            } else if (block == "connection") {
                if (line.isEmpty() || line.startsWith("#") || line.startsWith(";")) continue
                if ('<' in line || '>' in line) return null
                val words = line.split(separator)
                when (words[0]) {
                    "remote" -> { if (connectionRemote) return null; connectionRemote = true; simples += words.joinToString(" ") }
                    "proto" -> {
                        if (connectionProto != null || words.size != 2 || !validOpenVpnProto(words[1])) return null
                        connectionProto = words[1]
                    }
                    "explicit-exit-notify" -> {
                        if (words.size !in 1..2 || words.size == 2 && words[1].toIntOrNull()?.let { it in 0..10 } != true) return null
                        simples += words.joinToString(" ")
                    }
                    // A connection-local option is not promoted to a global directive.
                    // Only simple per-remote blocks can be flattened without ambiguity.
                    else -> return null
                }
            } else {
                if ('<' in line || '>' in line) return null
                output += raw
            }
            continue
        }
        val tag = opening.matchEntire(line)?.groupValues?.get(1)
        if (tag != null) {
            block = tag
            when (tag) {
                "auth-user-pass" -> { if (inlineAuth) return null; inlineAuth = true; if (authPosition == null) authPosition = output.size }
                "connection" -> { }
                else -> { inlineTags += tag; output += raw }
            }
            continue
        }
        // These two directives have no effect on the Android engine; the display label is not executable.
        if (line in setOf("block-outside-dns", "fast-io", "setenv opt block-outside-dns") || cosmetic.matches(line)) continue
        if (line == "auth-user-pass" || line == "auth-user-pass [inline]") {
            if (bareAuth) return null
            bareAuth = true
            if (line.endsWith("[inline]")) inlineReference = true
            if (authPosition == null) authPosition = output.size
            continue
        }
        val parts = line.split(separator)
        if (parts.size in 2..3 && parts[0] in setOf("ca", "cert", "key", "tls-auth", "tls-crypt", "tls-crypt-v2", "extra-certs") && parts[1] == "[inline]") {
            if (!inlineRefs.add(parts[0])) return null
            if (parts.size == 3) {
                if (parts[0] != "tls-auth" || parts[2] !in setOf("0", "1")) return null
                inlineKeyDirection = parts[2]
            }
            continue
        }
        output += raw
    }
    if (block != null || !inlineTags.containsAll(inlineRefs)) return null
    if (connectionExitOptions.any { it != null }) {
        // Preserve a common connection-local value only when every remote came from
        // a block with the same option and no global override could alter semantics.
        if (connectionExitOptions.distinct().size != 1 ||
            output.count { it.trim().startsWith("remote ") || it.trim().startsWith("remote\t") } != remoteBlockCount ||
            output.any { it.trim().startsWith("explicit-exit-notify") }) return null
        output += connectionExitOptions.first() ?: return null
    }
    inlineKeyDirection?.let { direction ->
        val existing = output.map { it.trim().split(separator) }.filter { it.firstOrNull() == "key-direction" }
        if (existing.isEmpty()) output += "key-direction $direction"
        else if (existing.size != 1 || existing.first() != listOf("key-direction", direction)) return null
    }
    if (inlineReference && !inlineAuth) return null
    authPosition?.let { output.add(it, "auth-user-pass") }
    val username = credentialLines.getOrNull(0).orEmpty()
    val password = credentialLines.getOrNull(1).orEmpty()
    if (inlineAuth && (!validOpenVpnSecret(username,256) || !validOpenVpnSecret(password,1024))) return null
    if (requireServerRoleIfMissing && output.none { it.trim().split(separator).firstOrNull() == "remote-cert-tls" })
        output += "remote-cert-tls server"
    val verified = validateOpenVpnProfile(output.joinToString("\n")) ?: return null
    var globalProto = "udp"
    var globalPort = 1194
    var currentBlock = false
    val remoteLines = mutableListOf<List<String>>()
    for (raw in verified.lineSequence()) {
        val line = raw.trim()
        if (opening.matches(line)) { currentBlock = true; continue }
        if (closing.matches(line)) { currentBlock = false; continue }
        if (currentBlock) continue
        val words = line.split(separator)
        when (words.firstOrNull()) {
            "proto" -> globalProto = words[1]
            "port" -> globalPort = words.getOrNull(1)?.toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
            "remote" -> remoteLines += words
        }
    }
    val remotes = remoteLines.map { words ->
        val host = words[1].removeSurrounding("[", "]").lowercase(Locale.ROOT)
        val port = words.getOrNull(2)?.toIntOrNull() ?: globalPort
        val proto = words.getOrNull(3) ?: globalProto
        OpenVpnRemote(host, port, proto)
    }
    if (remotes.isEmpty() || expectedProtocol != null && remotes.any { !it.proto.startsWith(expectedProtocol) } ||
        connectionExitOptions.any { it != null } && remotes.any { !it.proto.startsWith("udp") }) return null
    return ImportedOpenVpn(verified, username, password, remotes)
}

private fun validOpenVpnProto(value: String?): Boolean = value in setOf("udp", "udp4", "udp6", "tcp", "tcp-client", "tcp4", "tcp6", "tcp4-client", "tcp6-client")

// Called only with a validated, self-contained profile.
internal fun openVpnRequiresCredentials(profile: String): Boolean {
    var inline = false
    for (raw in profile.lineSequence()) {
        val line = raw.trim()
        if (line.startsWith("<")) inline = !line.startsWith("</")
        else if (!inline && line == "auth-user-pass") return true
    }
    return false
}
