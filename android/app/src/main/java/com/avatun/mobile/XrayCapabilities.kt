package com.avatun.mobile

/** Matches the ABIs shipped by the multi-ABI libXray release AAR. */
internal object XrayCapabilities {
    private val packagedAbis = setOf("armeabi-v7a", "arm64-v8a", "x86", "x86_64")
    fun supported(sdk: Int, abis: Array<String>): Boolean = sdk >= 24 && abis.any { it in packagedAbis }
}
