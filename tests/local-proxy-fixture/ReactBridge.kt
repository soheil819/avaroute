package com.facebook.react.bridge
import android.content.Context
interface NativeModule
class ReactApplicationContext : Context()
abstract class ReactContextBaseJavaModule(context: ReactApplicationContext) : NativeModule { abstract fun getName(): String }
annotation class ReactMethod
interface Promise { fun resolve(v: Any?); fun reject(code: String, message: String) }
