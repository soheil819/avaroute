package com.avatun.mobile

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import android.util.AtomicFile
import java.io.ByteArrayInputStream
import java.io.File
import java.math.BigInteger
import java.security.KeyFactory
import java.security.spec.PKCS8EncodedKeySpec
import java.security.cert.CertificateFactory
import java.security.KeyPairGenerator
import java.util.Date
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors

internal data class PhoneZone(val id: String, val auto: Boolean) {
    companion object {
        private val known by lazy { TimeZone.getAvailableIDs().toSet() }
        fun valid(id: String) = id in known && Regex("[a-zA-Z0-9_+./-]{1,100}").matches(id)
        fun read(context: Context) = PhoneZone(TimeZone.getDefault().id,
            Settings.Global.getInt(context.contentResolver, Settings.Global.AUTO_TIME_ZONE, 1) == 1)
    }
}

// This adapter never accepts a host or command from React Native, a subscription or a server.
internal object LocalZoneAccess {
    private const val alias = "ava-zone-wrap-v2"
    private const val host = "127.0.0.1"
    private val watchdog = Executors.newSingleThreadScheduledExecutor()
    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun identityFile(c: Context) = AtomicFile(File(c.noBackupFilesDir, "ava-zone-identity"))
    // Bundled Conscrypt needs a portable client key. Protect the private part
    // at rest with a device-bound Android Keystore key, outside Android backups.
    private fun identity(c: Context): KeyStore.PrivateKeyEntry {
        val keys = store()
        val file = identityFile(c)
        val wrapping = (keys.getKey(alias,null) as? SecretKey) ?: run {
            check(!file.baseFile.exists())
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build())
            }.generateKey()
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val certificates = CertificateFactory.getInstance("X.509")
        if (file.baseFile.exists()) {
            val bytes = file.readFully()
            require(bytes.size in 30..16384)
            cipher.init(Cipher.DECRYPT_MODE, wrapping, GCMParameterSpec(128, bytes, 0, 12))
            val payload = cipher.doFinal(bytes,12,bytes.size - 12)
            try {
                val input = ByteArrayInputStream(payload)
                val cert = certificates.generateCertificate(input)
                val encoded = input.readBytes()
                try {
                    val key = KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(encoded))
                    return KeyStore.PrivateKeyEntry(key, arrayOf(cert))
                } finally { encoded.fill(0) }
            } finally { payload.fill(0) }
        }
        val pair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val name = X500Name("CN=AvaRoute Time Zone")
        val now = System.currentTimeMillis()
        val builder = JcaX509v3CertificateBuilder(name, BigInteger.valueOf(now), Date(now-86400000),
            Date(now+TimeUnit.DAYS.toMillis(3650)), name, pair.public)
        val der = builder.build(JcaContentSignerBuilder("SHA256withRSA").build(pair.private)).encoded
        val cert = certificates.generateCertificate(ByteArrayInputStream(der))
        cipher.init(Cipher.ENCRYPT_MODE, wrapping)
        check(cipher.iv.size == 12)
        val privateBytes = pair.private.encoded
        val payload = der + privateBytes
        privateBytes.fill(0)
        val sealed = try { cipher.doFinal(payload) } finally { payload.fill(0) }
        val out = file.startWrite()
        try {
            out.write(cipher.iv)
            out.write(sealed)
            file.finishWrite(out)
        } catch (e: Exception) { file.failWrite(out); throw e }
        return KeyStore.PrivateKeyEntry(pair.private, arrayOf(cert))
    }

    private class Client(c: Context) : AbsAdbConnectionManager() {
        private val identity = identity(c)
        init {
            setApi(Build.VERSION.SDK_INT)
            setHostAddress(host)
            setTimeout(5, TimeUnit.SECONDS)
            setThrowOnUnauthorised(true)
        }
        override fun getPrivateKey(): PrivateKey = identity.privateKey
        override fun getCertificate(): Certificate = identity.certificate
        override fun getDeviceName() = "AvaRoute-TimeZone"

        private fun runFixed(command: String): String {
            // Some adbd/libadb combinations signal a normal shell EOF as IOException.
            // Read a verified completion record instead of waiting for stream closure.
            // Only fixed, allowlisted commands call this method; no external text is accepted.
            val completion = "\nAVA_ZONE_DONE_"
            val shell = command + "; rc=\$?; printf '\\nAVA_ZONE_DONE_%s\\n' \"\$rc\""
            val deadline = watchdog.schedule({ runCatching { disconnect() }; Unit }, 6, TimeUnit.SECONDS)
            var stream: io.github.muntashirakon.adb.AdbStream? = null
            try {
                stream = openStream("shell:" + shell)
                val reader = stream.openInputStream().bufferedReader()
                val result = StringBuilder()
                while (result.length < 512) {
                    val ch = reader.read()
                    if (ch < 0) break
                    result.append(ch.toChar())
                    if (ch == 10) {
                        val mark = result.lastIndexOf(completion)
                        if (mark >= 0 && result.length > mark + completion.length) {
                            val suffix = result.substring(mark + completion.length).trim()
                            if (suffix.matches(Regex("[0-9]{1,3}"))) {
                                check(suffix == "0") { "Fixed command failed" }
                                return result.substring(0, mark).trim()
                            }
                        }
                    }
                }
                error("Fixed command ended without completion")
            } finally {
                runCatching { stream?.close() }
                deadline.cancel(false)
            }
        }

        fun readZone(): PhoneZone {
            val lines = runFixed("getprop persist.sys.timezone; settings get global auto_time_zone").lines()
            check(lines.size == 2 && PhoneZone.valid(lines[0]) && lines[1] in listOf("0","1"))
            return PhoneZone(lines[0], lines[1] == "1")
        }

        fun applyZone(target: PhoneZone) {
            require(PhoneZone.valid(target.id))
            // Always restore the saved ID before re-enabling network time zone detection.
            runFixed("settings put global auto_time_zone 0; cmd alarm set-timezone " + target.id +
                if (target.auto) "; settings put global auto_time_zone 1" else "")
            repeat(8) {
                val actual = readZone()
                if (actual == target || (target.auto && actual.auto)) return
                Thread.sleep(150)
            }
            error("Zone not applied")
        }
    }

    fun pair(c: Context, port: Int, code: String) {
        require(port in 1024..65535 && code.matches(Regex("[0-9]{6}")))
        val client = Client(c)
        try { check(client.pair(host, port, code)) } finally { client.disconnect() }
    }

    fun change(c: Context, port: Int, target: PhoneZone?, before: (PhoneZone) -> Unit = {}) {
        require(port in 1024..65535)
        val client = Client(c)
        try {
            check(client.connect(host, port))
            val current = client.readZone()
            if (target != null && target != current) {
                before(current)
                client.applyZone(target)
            }
        } finally { runCatching { client.disconnect() } }
    }

    fun forget(c: Context) {
        identityFile(c).delete()
        store().deleteEntry(alias)
    }
}
