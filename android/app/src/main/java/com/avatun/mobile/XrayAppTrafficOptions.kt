package com.avatun.mobile

import org.json.JSONArray
import org.json.JSONObject

/** Quick Tile retains the previous Xray profile/options, not its application ACL.
 * Always replace the ACL from the current authoritative shared policy. */
internal object XrayAppTrafficOptions {
    fun apply(savedOptions: String, current: AppTrafficPolicy.Snapshot): String {
        require(current.mode in setOf("all", "include", "exclude"))
        require(current.mode != "include" || current.packages.isNotEmpty())
        return JSONObject(savedOptions)
            .put("appMode", current.mode)
            .put("packages", JSONArray(if (current.mode == "all") emptyList<String>() else current.packages.distinct()))
            .toString()
    }
}
