package com.avatun.mobile

import okhttp3.HttpUrl
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.SecureRandom
import java.util.Locale
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Happ-compatible device identifier, pseudonymous per subscription server.
 * A random per-install seed is never sent, backed up or derived from hardware.
 * Only the user-supplied subscription's same-origin requests receive headers.
 */
internal object AvaSubscriptionIdentity {
    private data class Config(val directory:File,val version:String?,val model:String?)
    @Volatile private var config:Config?=null
    private var cachedSeed:ByteArray?=null

    @Synchronized fun initialize(directory:File,version:String?,model:String?){
        if(config?.directory!=directory)cachedSeed=null
        config=Config(directory,clean(version),clean(model))
    }

    private fun clean(value:String?):String? = value?.filter{it in ' '..'~'}?.trim()?.take(96)?.takeIf{it.isNotEmpty()}

    /** File lock coordinates the main app and separate native VPN worker processes. */
    @Synchronized private fun seed(root:File):ByteArray {
        cachedSeed?.let{return it}
        check(root.isDirectory)
        val identity=File(root,"ava-subscription-hwid.key")
        val lock=File(root,"ava-subscription-hwid.lock")
        val bytes=RandomAccessFile(lock,"rw").use{file->
            file.channel.lock().use{
                if(identity.exists()){
                    // Do not allocate a new device slot if the existing seed is damaged.
                    check(identity.isFile&&identity.length()==32L)
                    identity.readBytes().also{check(it.size==32)}
                }else{
                    val value=ByteArray(32).also{SecureRandom().nextBytes(it)}
                    val temp=File.createTempFile("ava-hwid-",".tmp",root)
                    try{
                        FileOutputStream(temp).use{out->out.write(value);out.fd.sync()}
                        check(temp.renameTo(identity))
                        value
                    }finally{if(temp.exists())temp.delete()}
                }
            }
        }
        cachedSeed=bytes
        return bytes
    }
    private fun scope(url:HttpUrl):String {
        val host=url.host.lowercase(Locale.ROOT)
        // Default HTTP -> HTTPS upgrade keeps the same identity; custom ports are isolated.
        val port=if((url.scheme=="https"&&url.port==443)||(url.scheme=="http"&&url.port==80))"default" else url.port.toString()
        return "${host.length}:$host|$port"
    }
    private fun allowed(original:HttpUrl,target:HttpUrl):Boolean =
        original.host==target.host && target.username.isEmpty() && target.password.isEmpty() &&
        (target.scheme==original.scheme&&target.port==original.port ||
         original.scheme=="http"&&target.isHttps&&
         (target.port==original.port||original.port==80&&target.port==443))

    fun headers(original:HttpUrl,target:HttpUrl):Map<String,String>{
        val c=config?:return emptyMap() // Offline JVM tests have no Android application unless initialized.
        if(!allowed(original,target))return emptyMap()
        val mac=Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(seed(c.directory),"HmacSHA256"))
        val id=mac.doFinal(("avaroute-hwid-v1|"+scope(original)).toByteArray(Charsets.UTF_8))
            .joinToString(""){String.format(Locale.ROOT,"%02x",it.toInt() and 255)}
        return linkedMapOf("X-HWID" to id,"X-Device-OS" to "Android").apply{
            c.version?.let{put("X-Ver-OS",it)}
            c.model?.let{put("X-Device-Model",it)}
        }
    }
}
