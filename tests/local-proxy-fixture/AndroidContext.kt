package android.content

import android.net.ConnectivityManager

class ApplicationInfo(val uid: Int = 12345)
open class Context(val manager: ConnectivityManager = ConnectivityManager()) {
    companion object { const val MODE_PRIVATE = 0 }
    val applicationContext = this
    val applicationInfo = ApplicationInfo()
    private val prefs = Prefs()
    fun getSharedPreferences(name: String, mode: Int) = prefs
    @Suppress("UNCHECKED_CAST") fun <T> getSystemService(type: Class<T>): T? = manager as? T
}
class Prefs {
    private val data = mutableMapOf<String, Any>()
    fun getBoolean(k: String, fallback: Boolean) = data[k] as? Boolean ?: fallback
    fun getInt(k: String, fallback: Int) = data[k] as? Int ?: fallback
    fun edit() = this
    fun putBoolean(k: String, v: Boolean) = apply { data[k] = v }
    fun putInt(k: String, v: Int) = apply { data[k] = v }
    fun commit() = true
}
