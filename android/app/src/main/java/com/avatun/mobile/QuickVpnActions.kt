package com.avatun.mobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.VpnManager
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.widget.Toast
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Callback
import com.facebook.react.bridge.PromiseImpl
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import java.security.MessageDigest
import java.util.concurrent.Executors

/** Toggle only existing app-owned engines. Never opens an activity or requests VPN consent. */
internal object QuickVpnActions {
    private val main=Handler(Looper.getMainLooper())
    private val io=Executors.newSingleThreadExecutor()
    private var inFlight=false

    private class NeedsApp : Exception()
    private fun digest(value:String):String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 255) }

    fun toggle(context: Context) = run(context, false)

    // Called only by the Android always-on service. Never disconnects an active VPN.
    fun connectAlwaysOn(context: Context) = run(context, true)

    private fun run(context:Context, connectOnly:Boolean) {
        if (inFlight) return
        if (L2tpVpnService.busy() && L2tpVpnService.state != "connected") {
            toast(context,AvaAppLanguage.read(context).quickSetup);return
        }
        val plan=QuickVpnTileState.plan(context)
        val connected=QuickVpnTileState.isRunning(context)
        if (connectOnly && (connected || plan == null || plan.engine !in setOf("xray", "openvpn", "anyconnect", "wireguard"))) return
        val engine=(if(connected) QuickVpnTileState.active ?: plan?.engine else plan?.engine)
        if (engine == null) { toast(context,AvaAppLanguage.read(context).quickSetup);return }
        if (!connected && (QuickVpnTileState.vpns(context).isNotEmpty())) {
            toast(context,AvaAppLanguage.read(context).quickOther);return
        }
        inFlight=true
        var finished=false
        val comparisonLease=java.util.concurrent.atomic.AtomicReference<String?>(null)
        lateinit var timeout:Runnable
        fun finish(error:String?=null) {
            if(finished) return
            finished=true
            inFlight=false
            main.removeCallbacks(timeout)
            if(error!=null) comparisonLease.getAndSet(null)?.let{AvaTrafficHistory.cancelComparisonAsync(context,it)}
            if(error==null) QuickVpnTileState.publish(context,if(connected) null else engine)
            else toast(context,error)
            QuickVpnTileState.update(context)
            main.postDelayed({QuickVpnTileState.update(context)},900)
        }
        val text=AvaAppLanguage.read(context)
        timeout=Runnable { finish(text.quickFailed) }
        main.postDelayed(timeout,40_000L)
        val finishFromThread: (String?)->Unit = { value -> main.post {finish(value)} }
        val signal=PromiseImpl(Callback { finishFromThread(null) }, Callback {finishFromThread(text.quickFailed)})
        val submit: ((()->Unit))->Unit = { start ->
            main.post {
                if (!finished) {
                    try {
                        if (QuickVpnTileState.vpns(context).isNotEmpty() || VpnService.prepare(context)!=null)
                            finish(text.quickSetup)
                        else start()
                    } catch (_:Exception) { finish(text.quickFailed) }
                    catch (_:LinkageError) { finish(text.quickFailed) }
                }
            }
        }
        if(connected) {
            try {
                when(engine) {
                    "dns" -> {
                        context.startService(Intent(context,JustDnsVpnService::class.java).setAction(JustDnsVpn.STOP))
                        finish()
                    }
                    "openvpn" -> OpenVpnVpnService.cancel {finish()}
                    "anyconnect" -> AnyConnectVpnService.cancel {finish()}
                    "sstp" -> SstpVpnService.cancel {finish()}
                    "l2tp" -> L2tpVpnService.cancel {finish()}
                    "xray" -> ipc(context,Intent(context,XrayVpnService::class.java).setAction(XrayIpc.ACTION),XrayIpc.STOP) {finish(if(it) null else text.quickFailed)}
                    "ssh" -> ipc(context,Intent(context,SshVpnService::class.java).setAction(SshVpnIpc.ACTION),SshVpnIpc.STOP) {finish(if(it) null else text.quickFailed)}
                    "amneziawg" -> ipc(context,Intent(context,AmneziaWireGuardWorker::class.java),AmneziaIpc.STOP) {finish(if(it) null else text.quickFailed)}
                    "wireguard" -> WireGuardRuntime.worker.execute {
                        val ok=runCatching {
                            WireGuardRuntime.stopHistory(context)
                            WireGuardRuntime.backend(context).setState(WireGuardRuntime.tunnel,Tunnel.State.DOWN,null)
                            WireGuardRuntime.sessionStartMillis=0L
                        }.isSuccess
                        finishFromThread(if(ok) null else text.quickFailed)
                    }
                    "ikev2" -> {
                        if (Build.VERSION.SDK_INT < 30) finish(text.quickFailed)
                        else {
                            val vpn=context.getSystemService(VpnManager::class.java)
                            vpn.stopProvisionedVpnProfile()
                            vpn.deleteProvisionedVpnProfile()
                            finish()
                        }
                    }
                    else -> finish(text.quickSetup)
                }
            } catch (_:Exception) {finish(text.quickFailed)}
            catch (_:LinkageError) {finish(text.quickFailed)}
            return
        }
        if(plan == null || plan.token.isEmpty()) { finish(text.quickSetup);return }
        io.execute {
            try {
                if(engine!="xray")AvaTrafficHistory.prepareComparisonSync(context,engine,"")
                when(engine) {
                    "dns" -> {
                        val resolver=JustDnsVpn.parseResolver(plan.token) ?: throw NeedsApp()
                        submit {
                            if(!JustDnsVpn.supported() || JustDnsVpn.conflict(context) != null) finish(text.quickFailed)
                            else {
                                val intent=Intent(context,JustDnsVpnService::class.java).setAction(JustDnsVpn.START)
                                    .putExtra(JustDnsVpn.RESOLVER,resolver)
                                ContextCompat.startForegroundService(context,intent)
                                finish()
                            }
                        }
                    }
                    "xray" -> {
                        if(!XrayCapabilities.supported(Build.VERSION.SDK_INT, Build.SUPPORTED_ABIS)) throw NeedsApp()
                        val restored=XrayLibraryStore(context).restoreSelection() ?: throw NeedsApp()
                        val profile=if(restored.entry.kind=="subscription") {
                            val index=restored.selected ?: throw NeedsApp()
                            restored.rows?.optJSONObject(index)?.optString("profile")
                        } else restored.source.trim()
                        if(profile.isNullOrEmpty() || digest(profile)!=plan.token) throw NeedsApp()
                        val options=QuickVpnTileState.xrayOptions(context,plan.token) ?: throw NeedsApp()
                        comparisonLease.set(AvaTrafficHistory.prepareComparisonSync(context,"xray",if(restored.entry.kind=="subscription")restored.source else ""))
                        submit {
                            val intent=Intent(context,XrayVpnService::class.java).setAction(XrayIpc.ACTION)
                            ipc(context,intent,XrayIpc.START,Bundle().apply {
                                putString("profile",profile)
                                putString("options",options)
                            },true) {finish(if(it) null else text.quickFailed)}
                        }
                    }
                    "openvpn" -> {
                        val saved=OpenVpnProfileStore(context).restore() ?: throw NeedsApp()
                        val profile=validateOpenVpnProfile(saved.profile) ?: throw NeedsApp()
                        if(digest(profile+"\u0000"+saved.username)!=plan.token ||
                            openVpnRequiresCredentials(profile) && saved.password.isEmpty()) throw NeedsApp()
                        submit {
                            if(!OpenVpnNative.usable()) finish(text.quickFailed)
                            else {
                                val req=OpenVpnRequest(profile.toByteArray(),saved.username.toByteArray(),saved.password.toByteArray(),signal)
                                if(!OpenVpnVpnService.enqueue(req)) {req.wipe();finish(text.quickFailed)}
                                else try {
                                    ContextCompat.startForegroundService(context,Intent(context,OpenVpnVpnService::class.java)
                                        .setAction(OpenVpnVpnService.START))
                                    main.postDelayed({OpenVpnVpnService.expire(req)},8000L)
                                } catch (_:Exception) {OpenVpnVpnService.expire(req)}
                            }
                        }
                    }
                    "anyconnect" -> {
                        val store=AnyConnectCredentialStore(context)
                        val info=store.metadata() ?: throw NeedsApp()
                        if(digest(info.server+"\u0000"+info.username)!=plan.token) throw NeedsApp()
                        val password=store.passwordFor(info.server,info.username) ?: throw NeedsApp()
                        submit {
                            val req=OcRequest(info.server,info.username,password,signal)
                            if(!AnyConnectVpnService.enqueue(req)) req.reject("E_BUSY")
                            else try {
                                ContextCompat.startForegroundService(context,Intent(context,AnyConnectVpnService::class.java)
                                    .setAction(AnyConnectVpnService.START))
                                main.postDelayed({AnyConnectVpnService.expire(req)},8000L)
                            } catch (_:Exception) {AnyConnectVpnService.expire(req)}
                        }
                    }
                    "wireguard" -> {
                        val id=plan.token.substringBefore(':')
                        val hash=plan.token.substringAfter(':',"")
                        if(hash.isEmpty() || id.startsWith("session-")) throw NeedsApp()
                        val uri=WireGuardDocumentLinks(context).uri(id)
                        val value=WireGuardRuntime.readDocument(context,uri)
                        if(digest(value)!=hash) throw NeedsApp()
                        val config=value.reader().buffered().use {Config.parse(it)}
                        require(config.peers.isNotEmpty())
                        submit {
                            WireGuardRuntime.worker.execute {
                                val ok=runCatching {
                                    check(QuickVpnTileState.vpns(context).isEmpty() && VpnService.prepare(context)==null)
                                    WireGuardRuntime.sessionStartMillis=System.currentTimeMillis()
                                    (WireGuardRuntime.backend(context).setState(WireGuardRuntime.tunnel,Tunnel.State.UP,WireGuardAppTrafficPolicy.apply(config, AppTrafficPolicy.snapshot(context)))==Tunnel.State.UP).also { if(it)WireGuardRuntime.startHistory(context) }
                                }.getOrDefault(false)
                                finishFromThread(if(ok) null else text.quickFailed)
                            }
                        }
                    }
                    else -> throw NeedsApp()
                }
            } catch (_:NeedsApp) {finishFromThread(text.quickSetup)}
            catch (_:Exception) {finishFromThread(text.quickFailed)}
            catch (_:LinkageError) {finishFromThread(text.quickFailed)}
        }
    }

    private fun toast(context:Context, message:String) {
        Toast.makeText(context,message,Toast.LENGTH_SHORT).show()
    }

    /** Bounded same-app service request; credentials never pass through an exported component. */
    private fun ipc(context:Context,intent:Intent,operation:Int,bundle:Bundle=Bundle(),start:Boolean=false,done:(Boolean)->Unit) {
        var complete=false
        var bound=false
        lateinit var connection:ServiceConnection
        lateinit var timeout:Runnable
        fun finish(ok:Boolean) {
            if(complete)return
            complete=true
            main.removeCallbacks(timeout)
            if(bound) runCatching {context.unbindService(connection)}
            done(ok)
        }
        val receiver=Messenger(Handler(Looper.getMainLooper()) { reply ->
            if(reply.sendingUid==context.applicationInfo.uid) finish(!reply.data.containsKey("error") || reply.data.getString("error")==null)
            true
        })
        timeout=Runnable {finish(false)}
        connection=object:ServiceConnection {
            override fun onServiceConnected(name:ComponentName,binder:IBinder) {
                if(complete)return
                try {Messenger(binder).send(Message.obtain(null,operation).apply {replyTo=receiver;data=bundle})}
                catch (_:Exception) {finish(false)}
            }
            override fun onServiceDisconnected(name:ComponentName) {finish(false)}
            override fun onNullBinding(name:ComponentName) {finish(false)}
        }
        try {
            if(start) ContextCompat.startForegroundService(context,intent)
            bound=context.bindService(intent,connection,Context.BIND_AUTO_CREATE)
            if(!bound) finish(false)
            else main.postDelayed(timeout,25_000L)
        } catch (_:Exception) {finish(false)}
    }
}
