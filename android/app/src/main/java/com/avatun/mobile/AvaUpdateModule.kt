package com.avatun.mobile

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.common.LifecycleState
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.zip.ZipFile
import javax.net.ssl.HttpsURLConnection

class AvaUpdateFileProvider : FileProvider()

class AvaUpdatePackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(AvaUpdateModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

/** Advances only on explicit user action; the device's system installer still verifies and asks. */
private class AvaUpdateModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
    override fun getName() = "AvaAppUpdates"
    private companion object { const val INSTALL_SOURCE_REQUEST = 6768 }

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val cacheDir = File(context.cacheDir, "ava-update")
    private val platformAbis get() = Build.SUPPORTED_ABIS.toList()
    private var lastAttemptAt: Long? = null
    private var lastAttemptFailed = false
    private var candidate: AvaReleasePolicy.Release? = null
    private var prepared: Prepared? = null
    private class UpdateFailure(val code: String) : Exception()
    private data class Prepared(val file: File, val release: AvaReleasePolicy.Release)

    private data class PendingInstall(
        val apk: Prepared,
        val promise: Promise,
        val requestCode: Int,
        val returnGate: AvaInstallPermissionReturn = AvaInstallPermissionReturn(),
    )
    private var waitingForSourcePermission: PendingInstall? = null // main-thread only
    private var nextRequestCode = INSTALL_SOURCE_REQUEST
    private val installSourceListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            main.post {
                val pending = waitingForSourcePermission ?: return@post
                if (requestCode != pending.requestCode) return@post
                pending.returnGate.onResult()
                completeSourcePermissionReturn()
            }
        }
    }

    init {
        context.addActivityEventListener(installSourceListener)
        context.addLifecycleEventListener(this)
        worker.execute { prune() }
    }

    // OEM Settings screens need not return a useful result or even dispatch it. Resume
    // after leaving for Settings is a fallback; a process death never resumes an install.
    override fun onHostPause() {
        waitingForSourcePermission?.returnGate?.onPause()
    }

    override fun onHostResume() {
        waitingForSourcePermission?.returnGate?.onResume()
        main.post { completeSourcePermissionReturn() }
    }

    override fun onHostDestroy() {
        cancelPendingInstall()
    }

    private fun cancelPendingInstall() {
        val pending = waitingForSourcePermission
        waitingForSourcePermission = null
        pending?.promise?.resolve("permission_denied")
    }

    private fun completeSourcePermissionReturn() {
        val pending = waitingForSourcePermission ?: return
        if (!pending.returnGate.consume(context.lifecycleState == LifecycleState.RESUMED)) return
        waitingForSourcePermission = null
        // The Settings activity does not define a result code. Read the actual grant.
        if (!canInstallFromAvaRoute()) {
            pending.promise.resolve("permission_denied")
            return
        }
        launch(pending.promise) {
            val ready = checkedPrepared(pending.apk)
            openInstaller(ready, pending.promise)
        }
    }

    override fun invalidate() {
        context.removeActivityEventListener(installSourceListener)
        context.removeLifecycleEventListener(this)
        main.post { cancelPendingInstall() }
        super.invalidate()
    }

    @Suppress("DEPRECATION")
    private fun flags(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES
        else PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    private fun installed(): PackageInfo = context.packageManager.getPackageInfo(context.packageName, flags())

    @Suppress("DEPRECATION")
    private fun versionCode(info: PackageInfo): Long =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()

    @Suppress("DEPRECATION")
    private fun signerSet(info: PackageInfo): Set<List<Byte>> =
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else info.signatures)
            ?.map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).toList() }
            ?.toSet() ?: emptySet()

    private fun active(block: (android.app.Activity) -> Unit, promise: Promise) {
        val activity = context.currentActivity
        if (activity == null) { promise.reject("E_INACTIVE", "Open AvaRoute first."); return }
        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed || context.currentActivity !== activity ||
                context.lifecycleState != LifecycleState.RESUMED) {
                promise.reject("E_INACTIVE", "Open AvaRoute first.")
            } else {
                try { block(activity) }
                catch (_: Exception) { promise.reject("E_ACTION", "Android could not open this action.") }
            }
        }
    }

    private fun launch(promise: Promise, block: () -> Unit) {
        worker.execute {
            try { block() }
            catch (e: UpdateFailure) { promise.reject(e.code, "Unable to complete the AvaRoute update.") }
            catch (_: Exception) { promise.reject("E_UPDATE_NETWORK", "AvaRoute update unavailable.") }
        }
    }

    @ReactMethod
    fun check(manual: Boolean, promise: Promise) = launch(promise) {
        val now = SystemClock.elapsedRealtime()
        val previous = lastAttemptAt
        val interval = when {
            manual -> 10_000L
            lastAttemptFailed -> 15 * 60 * 1000L
            else -> 6 * 60 * 60 * 1000L
        }
        if (previous == null || now - previous >= interval) {
            lastAttemptAt = now
            lastAttemptFailed = true
            candidate = fetchRelease(installed().versionName ?: "")
            lastAttemptFailed = false
        } else if (manual && lastAttemptFailed) {
            throw UpdateFailure("E_UPDATE_NETWORK")
        }
        val release = candidate
        if (release == null) { promise.resolve(null); return@launch }
        promise.resolve(Arguments.createMap().apply {
            putString("version", release.version.toString())
            putBoolean("canDownload", release.asset != null)
            putBoolean("prepared", prepared?.let { it.release == release && it.file.isFile } == true)
        })
    }

    @ReactMethod
    fun openReleasePage(promise: Promise) = launch(promise) {
        val suffix = candidate?.let { "/tag/${it.tag}" } ?: ""
        val url = Uri.parse(AvaReleasePolicy.RELEASES + suffix)
        active({ activity ->
            activity.startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
            promise.resolve(true)
        }, promise)
    }

    @ReactMethod
    fun download(promise: Promise) = launch(promise) {
        val release = candidate ?: throw UpdateFailure("E_NO_RELEASE")
        val asset = release.asset ?: throw UpdateFailure("E_NO_ASSET")
        if (release.version <= (AvaReleasePolicy.version(installed().versionName ?: "")
                ?: throw UpdateFailure("E_APK_VERSION"))) throw UpdateFailure("E_APK_VERSION")
        prepared?.takeIf { it.release == release && it.file.isFile }?.let {
            promise.resolve(true); return@launch
        }
        prune()
        if (!cacheDir.isDirectory && !cacheDir.mkdirs()) throw UpdateFailure("E_STORAGE")
        if (cacheDir.usableSpace < asset.size + 16 * 1024 * 1024) throw UpdateFailure("E_STORAGE")
        val partial = File.createTempFile("ava-update-", ".part.apk", cacheDir)
        try {
            downloadChecked(asset, partial)
            verifyPackage(partial, release, asset)
            val apk = File(cacheDir, partial.name.removeSuffix(".part.apk") + ".apk")
            if (!partial.renameTo(apk)) throw UpdateFailure("E_STORAGE")
            // Do not remove an earlier granted file while Android may still be reading it.
            prepared = Prepared(apk, release)
            promise.resolve(true)
        } finally { partial.delete() }
    }

    private fun canInstallFromAvaRoute(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    private fun checkedPrepared(expected: Prepared? = null): Prepared {
        val ready = prepared ?: throw UpdateFailure("E_NO_ASSET")
        val asset = ready.release.asset ?: throw UpdateFailure("E_NO_ASSET")
        if ((expected != null && ready !== expected) || ready.release != candidate || !ready.file.isFile)
            throw UpdateFailure("E_NO_ASSET")
        verifyPackage(ready.file, ready.release, asset)
        return ready
    }

    @ReactMethod
    fun installPrepared(promise: Promise) = launch(promise) {
        val ready = checkedPrepared()
        active({ activity ->
            if (waitingForSourcePermission != null) {
                promise.reject("E_ACTION", "An install request is already in progress.")
            } else if (canInstallFromAvaRoute()) {
                startInstaller(activity, ready, promise)
            } else {
                val requestCode = nextRequestCode
                nextRequestCode = INSTALL_SOURCE_REQUEST + (nextRequestCode - INSTALL_SOURCE_REQUEST + 1) % 256
                waitingForSourcePermission = PendingInstall(ready, promise, requestCode)
                try {
                    @Suppress("DEPRECATION") // ReactActivity forwards the Settings activity result to the module.
                    activity.startActivityForResult(
                        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", context.packageName, null)),
                        requestCode,
                    )
                } catch (e: Exception) {
                    waitingForSourcePermission = null
                    throw e
                }
            }
        }, promise)
    }

    private fun openInstaller(ready: Prepared, promise: Promise) = active({ activity ->
        // Permission might have been revoked since returning from Settings. Do not reopen Settings here.
        if (canInstallFromAvaRoute()) startInstaller(activity, ready, promise)
        else promise.resolve("permission_denied")
    }, promise)

    private fun startInstaller(activity: Activity, ready: Prepared, promise: Promise) {
        val apkUri = FileProvider.getUriForFile(context, "${context.packageName}.updates", ready.file)
        // AOSP supports INSTALL_PACKAGE. Some OEM installers only expose ACTION_VIEW
        // for an APK MIME type. Both must resolve to a system activity, and neither
        // bypasses the platform's normal user-confirmation screen.
        @Suppress("DEPRECATION")
        val launchIntent = listOf(Intent.ACTION_INSTALL_PACKAGE, Intent.ACTION_VIEW).firstNotNullOfOrNull { action ->
            val intent = Intent(action).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                clipData = ClipData.newRawUri("AvaRoute update", apkUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            @Suppress("DEPRECATION")
            val installer = context.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY)
                ?: return@firstNotNullOfOrNull null
            intent.setClassName(installer.activityInfo.packageName, installer.activityInfo.name)
        }
        if (launchIntent == null) {
            promise.reject("E_ACTION", "The Android package installer is unavailable.")
            return
        }
        activity.startActivity(launchIntent)
        promise.resolve("opened")
    }

    @Suppress("DEPRECATION")
    private fun verifyPackage(apk: File, release: AvaReleasePolicy.Release, asset: AvaReleasePolicy.Asset) {
        val current = installed()
        val archive = context.packageManager.getPackageArchiveInfo(apk.absolutePath, flags()) ?: throw UpdateFailure("E_APK_INVALID")
        if (archive.packageName != context.packageName || !archive.splitNames.isNullOrEmpty())
            throw UpdateFailure("E_APK_INVALID")
        if (versionCode(archive) <= versionCode(current) ||
            AvaReleasePolicy.version(archive.versionName ?: "") != release.version)
            throw UpdateFailure("E_APK_VERSION")
        val known = signerSet(current)
        if (known.isEmpty() || signerSet(archive) != known) throw UpdateFailure("E_APK_SIGNER")
        val requiredAbi = asset.abi?.let { listOf(it) } ?: platformAbis
        ZipFile(apk).use { zip ->
            if (requiredAbi.none { it in platformAbis && zip.getEntry("lib/$it/libreactnative.so")?.size?.let { n -> n > 0 } == true })
                throw UpdateFailure("E_APK_INVALID")
        }
    }

    private fun prune() {
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        cacheDir.listFiles()?.forEach { file ->
            if (file != prepared?.file && file.name.startsWith("ava-update-") &&
                (file.name.endsWith(".part.apk") || file.lastModified() < cutoff))
                file.delete()
        }
    }

    private fun open(uri: URI, api: Boolean): HttpsURLConnection {
        if (!AvaReleasePolicy.isPlainHttps(uri)) throw UpdateFailure("E_UPDATE_NETWORK")
        return (uri.toURL().openConnection() as HttpsURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "GET"
            useCaches = false
            connectTimeout = 12_000
            readTimeout = 15_000
            setRequestProperty("Accept-Encoding", "identity")
            setRequestProperty("User-Agent", "AvaRoute-Updates")
            if (api) {
                setRequestProperty("Accept", "application/vnd.github+json")
                setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
            }
        }
    }

    private fun fetchRelease(version: String): AvaReleasePolicy.Release? {
        val deadline = SystemClock.elapsedRealtime() + 30_000L
        val conn = open(URI(AvaReleasePolicy.LATEST), api = true)
        try {
            val result = conn.responseCode
            if (result == 404) return null // A repo without a published, stable release.
            if (result != 200) throw UpdateFailure("E_UPDATE_NETWORK")
            val bytes = ByteArrayOutputStream()
            conn.inputStream.use { input -> readBounded(input, 512L * 1024, deadline) { b, n -> bytes.write(b, 0, n) } }
            return AvaReleasePolicy.parse(bytes.toString("UTF-8"), version, platformAbis)
        } finally { conn.disconnect() }
    }

    private fun downloadChecked(asset: AvaReleasePolicy.Asset, target: File) {
        val deadline = SystemClock.elapsedRealtime() + 10 * 60 * 1000L
        var uri = asset.url
        repeat(5) {
            if (SystemClock.elapsedRealtime() >= deadline) throw UpdateFailure("E_UPDATE_NETWORK")
            val conn = open(uri, api = false)
            try {
                when (conn.responseCode) {
                    301, 302, 303, 307, 308 -> {
                        val loc = conn.getHeaderField("Location") ?: throw UpdateFailure("E_UPDATE_NETWORK")
                        // Never forward to a redirected arbitrary domain or accept embedded credentials.
                        val next = URI(loc)
                        if (!AvaReleasePolicy.allowedAssetRedirect(next)) throw UpdateFailure("E_UPDATE_NETWORK")
                        uri = next
                    }
                    200 -> {
                        val length = conn.getHeaderField("Content-Length")?.toLongOrNull()
                        if (length != null && length != asset.size) throw UpdateFailure("E_APK_DIGEST")
                        val sha = MessageDigest.getInstance("SHA-256")
                        val actual = target.outputStream().buffered().use { out ->
                            conn.inputStream.use { input ->
                                readBounded(input, asset.size, deadline) { b, n -> sha.update(b, 0, n); out.write(b, 0, n) }
                            }
                        }
                        if (actual != asset.size || !MessageDigest.isEqual(sha.digest(), hexToBytes(asset.sha256)))
                            throw UpdateFailure("E_APK_DIGEST")
                        return
                    }
                    else -> throw UpdateFailure("E_UPDATE_NETWORK")
                }
            } finally { conn.disconnect() }
        }
        throw UpdateFailure("E_UPDATE_NETWORK")
    }

    private fun hexToBytes(value: String): ByteArray =
        ByteArray(value.length / 2) { index -> value.substring(index * 2, index * 2 + 2).toInt(16).toByte() }

    private inline fun readBounded(input: InputStream, limit: Long, deadline: Long, consume: (ByteArray, Int) -> Unit): Long {
        val buffer = ByteArray(64 * 1024)
        var size = 0L
        while (true) {
            if (SystemClock.elapsedRealtime() >= deadline) throw UpdateFailure("E_UPDATE_NETWORK")
            val count = input.read(buffer)
            if (count < 0) return size
            size += count
            if (size > limit) throw UpdateFailure("E_APK_DIGEST")
            consume(buffer, count)
        }
    }
}
