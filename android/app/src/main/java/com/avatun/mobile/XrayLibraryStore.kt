package com.avatun.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import java.security.KeyStore
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * This store is opened only by the app process, never the isolated Xray service.
 * Its synchronous methods must run off the UI thread. Metadata and sources are
 * encrypted together; there is no plaintext index, migration, or key fallback.
 */
internal class XrayLibraryStore(context: Context) {
    data class Entry(val id: String, val kind: String, val label: String, val provider: String? = null)
    private fun entry(id: String, kind: String, label: String, source: String): Entry {
        val provider = if (kind != "subscription") null else {
            val url = source.toHttpUrlOrNull()
            when {
                url != null && !url.isHttps && (avaMmdPath.matches(url.encodedPath) || avaPath.matches(url.encodedPath)) -> "regular"
                url?.encodedQuery != null -> "regular"
                url != null && avaMmdPath.matches(url.encodedPath) -> "ava_mmd"
                url != null && avaPath.matches(url.encodedPath) -> "ava"
                else -> "regular"
            }
        }
        return Entry(id, kind, label, provider)
    }
    private val avaMmdPath = Regex("^/ava/mmd/sub/[A-Za-z0-9_-]{43}$")
    private val avaPath = Regex("^/ava/sub/[A-Za-z0-9_-]{43}$")
    private data class Record(val entry: Entry, val source: String)
    private val file = AtomicFile(File(context.applicationContext.noBackupFilesDir, "xray-library.v1"))

    data class Selection(val entry: Entry, val source: String, val rows: JSONArray?, val selected: Int?, val usage: String? = null)
    private val selectionFile = AtomicFile(File(context.applicationContext.noBackupFilesDir, "xray-selection.v1"))
    private val dnsResolverFile = AtomicFile(File(context.applicationContext.noBackupFilesDir,"xray-dns-resolvers.v1"))

    fun restoreSelection(): Selection? = synchronized(lock) {
        val records = read()
        val fallback = records.lastOrNull { it.entry.kind == "subscription" } ?: records.lastOrNull()
        // Upgrade path: an older installation already has encrypted sources, but no selection file.
        if (!selectionFile.baseFile.exists()) return@synchronized fallback?.let { Selection(it.entry, it.source, null, null) }
        val saved = runCatching { readSelection() }.getOrNull()
            ?: return@synchronized fallback?.let { Selection(it.entry, it.source, null, null) }
        val id = saved.optString("id")
        if (id.isEmpty()) return@synchronized null
        val record = records.firstOrNull { it.entry.id == id } ?: return@synchronized null
        val sameSource = saved.optString("sourceHash") == selectionDigest(record.source)
        val rows = if (sameSource && record.entry.kind == "subscription") saved.optJSONArray("rows")?.let{applyDnsOverrides(record,it)} else null
        val index = saved.optInt("selected", -1)
        val selected = if (rows != null && index in 0 until rows.length() &&
            rows.optJSONObject(index)?.let { row -> !row.isNull("profile") || !row.isNull("nativeConfig") } == true) index else null
        Selection(record.entry, record.source, rows, selected,
            if (sameSource && record.entry.kind == "subscription") XraySubscription.sanitizedUsage(saved.optString("usage")) else null)
    }

    fun rememberSelection(id: String?, expectedSource: String?, rowsJson: String?, selected: Int, usage: String?): Boolean = synchronized(lock) {
        if (id == null) {
            if (existingKeyOrNull() != null) writeSelection(JSONObject())
            return@synchronized true
        }
        checkedId(id)
        val record = read().firstOrNull { it.entry.id == id } ?: return@synchronized false
        if (record.source != expectedSource) return@synchronized false
        val json = JSONObject().put("id", id).put("sourceHash", selectionDigest(record.source))
        if (record.entry.kind == "subscription" && rowsJson != null && rowsJson.length <= MAX_PLAINTEXT_BYTES) {
            val rows = JSONArray(rowsJson)
            validateCachedSubscriptionRows(rows)
            // Large lists do not prevent the selected subscription ID from being retained.
            if (strictEncode(rowsJson).let { bytes -> try { bytes.size < MAX_PLAINTEXT_BYTES - 1024 } finally { bytes.fill(0) } }) {
                json.put("rows", rows)
                if (selected in 0 until rows.length() && rows.getJSONObject(selected).let {
                    !it.isNull("profile") || !it.isNull("nativeConfig")
                }) json.put("selected", selected)
            }
        }
        if (record.entry.kind == "subscription") XraySubscription.sanitizedUsage(usage)?.let { json.put("usage", it) }
        writeSelection(json)
        true
    }

    /** Editing must never silently discard the modified row because a list
     * exceeds the cache size. Refresh intentionally writes the server rows. */
    fun rememberEditedSelection(id: String, expectedSource: String, rowsJson: String, selected: Int, usage: String?): Boolean = synchronized(lock) {
        val bytes = strictEncode(rowsJson)
        try { require(bytes.size < MAX_PLAINTEXT_BYTES - 1024) } finally { bytes.fill(0) }
        rememberSelection(id, expectedSource, rowsJson, selected, usage)
    }

    private fun selectionDigest(source: String): String {
        val input = strictEncode(source)
        return try { MessageDigest.getInstance("SHA-256").digest(input).joinToString("") { "%02x".format(it.toInt() and 255) } }
        finally { input.fill(0) }
    }

    private fun writeSelection(json: JSONObject, target:AtomicFile=selectionFile, magic:ByteArray=SELECTION_MAGIC) {
        val plaintext = strictEncode(json.toString())
        try {
            require(plaintext.size <= MAX_PLAINTEXT_BYTES)
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.ENCRYPT_MODE, existingKey())
            check(cipher.iv.size == NONCE_BYTES)
            cipher.updateAAD(magic)
            val encrypted = cipher.doFinal(plaintext)
            try {
                val stream = target.startWrite()
                try {
                    stream.write(magic)
                    stream.write(cipher.iv)
                    stream.write(encrypted)
                    target.finishWrite(stream)
                } catch (e: Exception) { target.failWrite(stream); throw e }
            } finally { encrypted.fill(0) }
        } finally { plaintext.fill(0) }
    }

    private fun readSelection(target:AtomicFile=selectionFile, magic:ByteArray=SELECTION_MAGIC): JSONObject {
        val bytes = target.openRead().use { boundedRead(it) }
        var plaintext: ByteArray? = null
        try {
            val offset = magic.size + NONCE_BYTES
            check(bytes.size >= offset + TAG_BYTES && magic.indices.all { bytes[it] == magic[it] })
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.DECRYPT_MODE, existingKey(), GCMParameterSpec(TAG_BYTES * 8, bytes, magic.size, NONCE_BYTES))
            cipher.updateAAD(magic)
            val decoded = cipher.doFinal(bytes, offset, bytes.size - offset)
            plaintext = decoded
            check(decoded.size <= MAX_PLAINTEXT_BYTES)
            val tokens = JSONTokener(strictDecode(decoded))
            val value = tokens.nextValue() as JSONObject
            check(tokens.nextClean() == '\u0000')
            return value
        } finally {
            plaintext?.fill(0)
            bytes.fill(0)
        }
    }

    private fun readDnsOverrides():JSONObject =
        if(dnsResolverFile.baseFile.exists())readSelection(dnsResolverFile,DNS_RESOLVER_MAGIC) else JSONObject()
    private fun dnsPrefs(record:Record,root:JSONObject):JSONObject {
        val entry=root.optJSONObject(record.entry.id)
        return if(entry?.optString("sourceHash")==selectionDigest(record.source))entry.optJSONObject("profiles")?:JSONObject() else JSONObject()
    }
    private fun applyDnsOverrides(record:Record,rows:JSONArray):JSONArray {
        val root=readDnsOverrides()
        val overrides=dnsPrefs(record,root)
        val profiles=(0 until rows.length()).map{i->
            val row=rows.getJSONObject(i)
            val p=row.optString("profile").takeIf{it.isNotBlank()}?.let { DnsCarrierProfile.parse(it) }
            val key=p?.let{row.optString("dnsResolverKey").takeIf{k->k.matches(Regex("[a-f0-9]{64}"))}?:DnsCarrierProfile.resolverIdentity(it)}
            Triple(row,p,key)
        }
        val count=profiles.mapNotNull{it.third}.groupingBy{it}.eachCount()
        val legacyCount=profiles.mapNotNull{it.second?.let(DnsCarrierProfile::legacyResolverIdentity)}.groupingBy{it}.eachCount()
        var migrated=false
        val result=JSONArray().apply{profiles.forEach{(original,p,key)->
            val row=JSONObject(original.toString())
            if(p!=null&&key!=null&&count[key]==1){
                row.put("dnsResolverKey",key)
                val oldKey=DnsCarrierProfile.legacyResolverIdentity(p)
                var pref=overrides.optJSONObject(key)
                if(pref==null&&oldKey!=key&&legacyCount[oldKey]==1){
                    overrides.optJSONObject(oldKey)?.let{previous->
                        // Upgrade readable legacy link preferences to the
                        // WhiteDNS stable provider ID without losing choices.
                        pref=JSONObject(previous.toString());overrides.put(key,pref);migrated=true
                    }
                }
                val effective=JSONObject().put("resolvers",p.resolverDefaults?:p.config.getJSONArray("resolvers"))
                pref?.optJSONArray("resolvers")?.takeIf{it.length()>0}?.let{effective.put("resolvers",it)}
                pref?.optString("transport")?.takeIf{it.isNotBlank()}?.let{effective.put("transport",it)}
                val updated=DnsCarrierProfile.withResolverPreference(p,effective)
                row.put("profile",updated.canonicalLink())
            }else row.remove("dnsResolverKey")
            put(row)
        }}
        if(migrated){
            root.put(record.entry.id,JSONObject().put("sourceHash",selectionDigest(record.source)).put("profiles",overrides))
            writeSelection(root,dnsResolverFile,DNS_RESOLVER_MAGIC)
        }
        return result
    }
    fun subscriptionDnsOverrides(id:String,expectedSource:String,rowsJson:String):JSONArray = synchronized(lock) {
        checkedId(id)
        val record=read().firstOrNull{it.entry.id==id&&it.entry.kind=="subscription"&&it.source==expectedSource}?:error("subscription changed")
        val rows=JSONArray(rowsJson);validateCachedSubscriptionRows(rows)
        applyDnsOverrides(record,rows).also(::validateCachedSubscriptionRows)
    }
    fun rememberDnsEditedSelection(id:String,expectedSource:String,rowsJson:String,selected:Int,usage:String?,
        index:Int,originalProfile:String,editedProfile:String,resolverEdited:Boolean,transportEdited:Boolean):Boolean=synchronized(lock){
        val record=read().firstOrNull{it.entry.id==id&&it.entry.kind=="subscription"&&it.source==expectedSource}?:return@synchronized false
        val before=requireNotNull(DnsCarrierProfile.parse(originalProfile))
        val after=requireNotNull(DnsCarrierProfile.parse(editedProfile))
        require(before.kind==after.kind)
        val rows=JSONArray(rowsJson);validateCachedSubscriptionRows(rows)
        val row=rows.getJSONObject(index)
        val key=row.optString("dnsResolverKey").takeIf{it.matches(Regex("[a-f0-9]{64}"))}?:DnsCarrierProfile.resolverIdentity(before)
        val matches=(0 until rows.length()).count{i->
            val item=rows.getJSONObject(i)
            val profile=item.optString("profile").let { DnsCarrierProfile.parse(it) }
            profile!=null && (item.optString("dnsResolverKey").takeIf{it.isNotEmpty()}?:DnsCarrierProfile.resolverIdentity(profile))==key
        }
        require(matches==1)
        val oldPref=DnsCarrierProfile.resolverPreference(before)
        val newPref=DnsCarrierProfile.resolverPreference(after)
        val previousRoot=readDnsOverrides()
        val root=JSONObject(previousRoot.toString())
        val prefs=dnsPrefs(record,root)
        val preference=JSONObject(prefs.optJSONObject(key)?.toString()?:"{}")
        val changedResolver=resolverEdited||oldPref.getJSONArray("resolvers").toString()!=newPref.getJSONArray("resolvers").toString()
        val changedTransport=transportEdited||oldPref.optString("transport")!=newPref.optString("transport")
        val changed=changedResolver||changedTransport
        if(changed){
            if(changedResolver){
                val values=newPref.getJSONArray("resolvers")
                if(values.length()==0)preference.remove("resolvers") else preference.put("resolvers",values)
            }
            if(changedTransport){
                val transport=newPref.optString("transport")
                if(transport.isBlank())preference.remove("transport") else preference.put("transport",transport)
            }
            if(preference.length()==0)prefs.remove(key) else prefs.put(key,preference)
            // Remove legacy alias to make clearing effective after migration.
            if(key!=DnsCarrierProfile.legacyResolverIdentity(before))prefs.remove(DnsCarrierProfile.legacyResolverIdentity(before))
            root.put(id,JSONObject().put("sourceHash",selectionDigest(record.source)).put("profiles",prefs))
            writeSelection(root,dnsResolverFile,DNS_RESOLVER_MAGIC)
        }
        row.put("dnsResolverKey",key)
        try{
            if(!rememberEditedSelection(id,expectedSource,applyDnsOverrides(record,rows).toString(),selected,usage))throw IllegalStateException()
            true
        }catch(e:Exception){
            if(changed)runCatching{writeSelection(previousRoot,dnsResolverFile,DNS_RESOLVER_MAGIC)}
            throw e
        }
    }

    fun list(): List<Entry> = synchronized(lock) { read().map { it.entry } }

    fun getSource(id: String): String? = synchronized(lock) {
        checkedId(id)
        read().firstOrNull { it.entry.id == id }?.source
    }

    /**
     * Without an id: exact kind/source equality is idempotent and keeps the old
     * label. With an id: update that entry in place; unknown ids are rejected.
     */
    fun upsert(kind: String, label: String, source: String, id: String? = null): Entry = synchronized(lock) {
        val safeKind = checkedKind(kind)
        val safeLabel = checkedLabel(label.trim())
        val safeSource = checkedSource(kind, source.trim())
        if (id != null) checkedId(id)
        val records = read()
        if (id == null) {
            records.firstOrNull { it.entry.kind == safeKind && it.source == safeSource }?.let {
                return@synchronized it.entry
            }
        }
        val index = if (id == null) -1 else records.indexOfFirst { it.entry.id == id }
        if (id != null && index < 0) throw IllegalArgumentException("Xray library item was not found.")
        if (index < 0 && records.size >= MAX_RECORDS) throw IllegalArgumentException("Xray library is full.")
        val entry = entry(id ?: UUID.randomUUID().toString(), safeKind, safeLabel, safeSource)
        val record = Record(entry, safeSource)
        val next = records.toMutableList()
        if (index == -1) next.add(record) else next[index] = record
        write(next)
        entry
    }

    fun remove(id: String): Boolean = synchronized(lock) {
        checkedId(id)
        val records = read()
        val next = records.filterNot { it.entry.id == id }
        if (next.size == records.size) return@synchronized false
        write(next)
        runCatching { val root=readDnsOverrides();if(root.remove(id)!=null)writeSelection(root,dnsResolverFile,DNS_RESOLVER_MAGIC) }
        true
    }

    private fun read(): List<Record> {
        val bytes = try {
            file.openRead().use { boundedRead(it) }
        } catch (_: FileNotFoundException) {
            if (!file.baseFile.exists()) return emptyList()
            throw IllegalStateException("Xray library could not be opened.")
        } catch (_: Exception) {
            throw IllegalStateException("Xray library could not be opened.")
        }
        var plaintext: ByteArray? = null
        try {
            val payloadOffset = MAGIC.size + NONCE_BYTES
            check(bytes.size in (payloadOffset + TAG_BYTES)..MAX_ENCRYPTED_BYTES)
            check(MAGIC.indices.all { MAGIC[it] == bytes[it] })
            val cipher = Cipher.getInstance(ALGORITHM)
            cipher.init(Cipher.DECRYPT_MODE, existingKey(), GCMParameterSpec(TAG_BYTES * 8, bytes, MAGIC.size, NONCE_BYTES))
            cipher.updateAAD(MAGIC)
            val decoded = cipher.doFinal(bytes, payloadOffset, bytes.size - payloadOffset)
            plaintext = decoded
            check(decoded.size <= MAX_PLAINTEXT_BYTES)
            val tokener = JSONTokener(strictDecode(decoded))
            val json = tokener.nextValue() as JSONObject
            check(tokener.nextClean() == '\u0000')
            check(json.length() == 2 && json.get("version") == VERSION)
            val items = json.getJSONArray("entries")
            check(items.length() <= MAX_RECORDS)
            val seen = HashSet<String>(items.length())
            return List(items.length()) { index ->
                val row = items.getJSONObject(index)
                check(row.length() == 4)
                val id = checkedId(row.get("id") as String)
                check(seen.add(id))
                val kind = checkedKind(row.get("kind") as String)
                val label = checkedLabel(row.get("label") as String)
                val source = checkedSource(kind, row.get("source") as String)
                Record(entry(id, kind, label, source), source)
            }
        } catch (_: Exception) {
            // Neither parse failures nor Keystore/JCA exceptions may identify a source.
            throw IllegalStateException("Xray library could not be opened.")
        } finally {
            plaintext?.fill(0)
            bytes.fill(0)
        }
    }

    private fun write(records: List<Record>) {
        val rows = JSONArray()
        var approximateBytes = 0L
        records.forEach { record ->
            val entry = record.entry
            val row = JSONObject().put("id", entry.id).put("kind", entry.kind)
                .put("label", entry.label).put("source", record.source)
            // Bound the intermediate array as well as the final encoded record.
            val rowBytes = strictEncode(row.toString())
            try {
                approximateBytes += rowBytes.size + 1L
                if (approximateBytes > MAX_PLAINTEXT_BYTES)
                    throw IllegalArgumentException("Xray library is full.")
                rows.put(row)
            } finally { rowBytes.fill(0) }
        }
        val plaintext = strictEncode(JSONObject().put("version", VERSION).put("entries", rows).toString())
        try {
            if (plaintext.size > MAX_PLAINTEXT_BYTES) throw IllegalArgumentException("Xray library is full.")
            val cipher = Cipher.getInstance(ALGORITHM)
            val key = existingKeyOrNull() ?: run {
                // A missing key with an existing encrypted file cannot be repaired
                // by silently overwriting the user's saved profiles.
                check(!file.baseFile.exists())
                newKey()
            }
            cipher.init(Cipher.ENCRYPT_MODE, key)
            check(cipher.iv.size == NONCE_BYTES)
            cipher.updateAAD(MAGIC)
            val encrypted = cipher.doFinal(plaintext)
            val stream = file.startWrite()
            try {
                stream.write(MAGIC)
                stream.write(cipher.iv)
                stream.write(encrypted)
                file.finishWrite(stream)
            } catch (e: Exception) {
                file.failWrite(stream)
                throw e
            } finally {
                encrypted.fill(0)
            }
        } catch (_: Exception) {
            throw IllegalStateException("Xray library could not be saved.")
        } finally {
            plaintext.fill(0)
        }
    }

    private fun existingKeyOrNull(): SecretKey? {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        val stored = store.getKey(KEY_ALIAS, null) ?: return null
        check(stored is SecretKey)
        return stored
    }

    private fun existingKey(): SecretKey = existingKeyOrNull()
        ?: throw IllegalStateException("Xray library key is unavailable.")

    private fun newKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    private fun boundedRead(input: InputStream): ByteArray {
        val buffer = ByteArray(8192)
        val data = ByteArrayOutputStream(buffer.size)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) return data.toByteArray()
            check(data.size() + count <= MAX_ENCRYPTED_BYTES)
            data.write(buffer, 0, count)
        }
    }

    private fun checkedId(value: String): String {
        if (!UUID_PATTERN.matches(value)) throw IllegalArgumentException("Invalid Xray library id.")
        return value
    }

    private fun checkedKind(value: String): String {
        if (value != "profile" && value != "subscription") throw IllegalArgumentException("Invalid Xray library kind.")
        return value
    }

    private fun checkedLabel(value: String): String {
        if (value.isBlank() || value.length > MAX_LABEL_CHARS || value.any {
                unsafeText(it) && it != '\u200c' && it != '\u200d'
            } || value.contains("://"))
            throw IllegalArgumentException("Invalid Xray library label.")
        try { strictEncode(value).fill(0) } catch (_: Exception) {
            throw IllegalArgumentException("Invalid Xray library label.")
        }
        return value
    }

    private fun checkedSource(kind: String, value: String): String {
        val maxChars = if (kind == "profile") XrayIpc.MAX_CONFIG else MAX_URL_CHARS
        if (value.length !in 10..maxChars || value.any { it.isISOControl() })
            throw IllegalArgumentException("Invalid Xray library source.")
        val accepted = try {
            when {
                kind == "subscription" -> {
                    val raw = URI(value)
                    val url = value.toHttpUrlOrNull()
                    val avaWrapperPath = url != null &&
                        (avaMmdPath.matches(url.encodedPath) || avaPath.matches(url.encodedPath))
                    raw.scheme?.lowercase(java.util.Locale.ROOT) in setOf("http", "https") && raw.rawUserInfo == null &&
                        url != null && url.fragment == null &&
                        (!avaWrapperPath || (url.isHttps && url.query == null)) &&
                        url.username.isEmpty() && url.password.isEmpty() &&
                        value.none { it.isWhitespace() || unsafeText(it) }
                }
                value.startsWith(XrayFullProfile.PREFIX) -> XrayFullProfile.parse(value).protocol.isNotBlank()
                value.startsWith(XraySubscription.JSON_PREFIX) -> {
                    val tokener = JSONTokener(value.removePrefix(XraySubscription.JSON_PREFIX))
                    val json = tokener.nextValue() as JSONObject
                    tokener.nextClean() == '\u0000' && XraySubscription.checkedOutbound(json).length() > 0
                }
                else -> XraySubscription.isShareLink(value) || XraySubscription.standaloneNativeRow(value)?.nativeConfig != null
            }
        } catch (_: Exception) { false }
        if (!accepted) throw IllegalArgumentException("Invalid Xray library source.")
        try {
            val encoded = strictEncode(value)
            try { require(encoded.size <= maxChars * 4) } finally { encoded.fill(0) }
        } catch (_: Exception) { throw IllegalArgumentException("Invalid Xray library source.") }
        return value
    }

    private fun unsafeText(c: Char) = c.isISOControl() || Character.getType(c) == Character.FORMAT.toInt() ||
        c == '\u2028' || c == '\u2029'

    private fun strictEncode(value: String): ByteArray = Charsets.UTF_8.newEncoder()
        .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        .encode(CharBuffer.wrap(value)).let { buffer ->
            val result = ByteArray(buffer.remaining())
            buffer.get(result)
            if (buffer.hasArray()) buffer.array().fill(0)
            result
        }

    private fun strictDecode(value: ByteArray): String = Charsets.UTF_8.newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(value)).let { buffer ->
            val result = buffer.toString()
            if (buffer.hasArray()) buffer.array().fill('\u0000')
            result
        }

    private companion object {
        val lock = Any() // Shared between any module instances in this process.
        const val KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "com.avatun.mobile.xraylibrary.v1"
        const val ALGORITHM = "AES/GCM/NoPadding"
        val MAGIC = "avaTUN-xray-library-v1\u0000".toByteArray(Charsets.US_ASCII)
        val DNS_RESOLVER_MAGIC = "avaTUN-dns-resolve-v1\u0000".toByteArray(Charsets.US_ASCII)
        val SELECTION_MAGIC = "avaTUN-xray-choice-v1\u0000".toByteArray(Charsets.US_ASCII)
        const val VERSION = 1
        const val NONCE_BYTES = 12
        const val TAG_BYTES = 16
        const val MAX_RECORDS = 512
        const val MAX_LABEL_CHARS = 100
        const val MAX_URL_CHARS = 8192
        const val MAX_PLAINTEXT_BYTES = 2 * 1024 * 1024
        val MAX_ENCRYPTED_BYTES = MAX_PLAINTEXT_BYTES + MAGIC.size + NONCE_BYTES + TAG_BYTES
        val UUID_PATTERN = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
    }
}
