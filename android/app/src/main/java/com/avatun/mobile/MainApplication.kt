package com.avatun.mobile

import android.app.Application
import android.content.res.Configuration

import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.ReactHost
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.common.assets.ReactFontManager
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint
import com.facebook.react.defaults.DefaultReactNativeHost

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ReactNativeHostWrapper

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost = ReactNativeHostWrapper(
      this,
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              // Packages that cannot be autolinked yet can be added manually here, for example:
              add(Ikev2Package())
              add(WireGuardPackage())
              add(XrayPackage())
              add(AnyConnectPackage())
              add(AndroidSetupPackage())
              add(ExitGpsPackage())
              add(AvaEarthOrbPackage())
              add(AndroidQrPackage())
              add(AvaAppLanguagePackage())
              add(VpnConfigPickerPackage())
              add(AmneziaWireGuardPackage())
              add(OpenVpnPackage())
              add(SstpPackage())
              add(L2tpPackage())
              add(SshVpnPackage())
              add(MmdSshPackage())
              add(AvaLocalProxyPackage())
              add(AvaTrafficHistoryPackage())
              if (BuildConfig.AVA_DIRECT_UPDATES) add(AvaUpdatePackage())
            }

          override fun getJSMainModuleName(): String = ".expo/.virtual-metro-entry"

          override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

          override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
      }
  )

  override val reactHost: ReactHost
    get() = ReactNativeHostWrapper.createReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    AvaSingSupport.initialize(this)
    AvaDnsSupport.initialize(this)
    // All VPN worker processes share the same private installation identity.
    AvaSubscriptionIdentity.initialize(noBackupFilesDir, android.os.Build.VERSION.RELEASE, android.os.Build.MODEL)
    if (inVpnWorkerProcess()) return
    // Expo's runtime registration covers NORMAL only. A custom typeface lets React Native
    // derive every requested Android weight from the same B Yekan family.
    ReactFontManager.getInstance().addCustomFont(this, "BYekan", R.font.avatun_byekan)
    ReactFontManager.getInstance().addCustomFont(this, "NotoSansArabicAva", R.font.avatun_noto_sans_arabic)
    DefaultNewArchitectureEntryPoint.releaseLevel = try {
      ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
    } catch (e: IllegalArgumentException) {
      ReleaseLevel.STABLE
    }
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  private fun inVpnWorkerProcess(): Boolean {
    val name = if (android.os.Build.VERSION.SDK_INT >= 28) Application.getProcessName()
      else runCatching { java.io.File("/proc/self/cmdline").readText().substringBefore(0.toChar()) }.getOrNull()
    return name?.startsWith("$packageName:avadns_") == true || name == "$packageName:avahysteria" || name == "$packageName:avasing" || name == "$packageName:xray" || name == "$packageName:xrayprobe" || name == "$packageName:ssh" || name == "$packageName:mmd_ssh_vpn" || name == "$packageName:mmd_ssh_transport" || name == "$packageName:amnezia"
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (!inVpnWorkerProcess()) ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
