package android.util

/** Redacted Android diagnostic sink for the isolated JVM harness. */
object Log {
    fun i(tag: String, message: String): Int { println("$tag $message"); return 0 }
    fun w(tag: String, message: String): Int { println("$tag $message"); return 0 }
}
