package com.facebook.react.bridge
import android.content.Context
interface NativeModule
class ReactApplicationContext : Context()
abstract class ReactContextBaseJavaModule(context: ReactApplicationContext) : NativeModule { abstract fun getName(): String }
annotation class ReactMethod
interface Promise { fun resolve(v: Any?); fun reject(code: String, message: String) }

object Arguments {
    fun createArray()=WritableArray()
    fun createMap()=WritableMap()
}
class WritableArray { fun pushString(value:String) {} }
class WritableMap {
    fun putBoolean(key:String,value:Boolean) {}
    fun putString(key:String,value:String) {}
    fun putInt(key:String,value:Int) {}
    fun putArray(key:String,value:WritableArray) {}
}
