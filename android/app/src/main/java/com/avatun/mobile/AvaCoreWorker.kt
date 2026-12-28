package com.avatun.mobile

import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

/** Owns the serial native session queue across one Android service lifecycle.
 * All accepted messages are ordered before unbind/destroy cleanup. Late
 * messages from stale Messenger instances are rejected without throwing. */
internal class AvaCoreWorker {
    private val worker = Executors.newSingleThreadExecutor()
    private var accepting = false
    private var destroyed = false

    @Synchronized fun bind() {
        if (!destroyed) accepting = true
    }

    @Synchronized fun submit(task: Runnable): Boolean {
        if (!accepting || destroyed) return false
        return enqueue(task)
    }

    @Synchronized fun unbind(cleanup: Runnable) {
        if (destroyed || !accepting) return
        accepting = false
        enqueue(cleanup)
    }

    @Synchronized fun destroy(cleanup: Runnable) {
        if (destroyed) return
        accepting = false
        destroyed = true
        enqueue(cleanup)
        worker.shutdown()
    }

    private fun enqueue(task: Runnable): Boolean = try {
        worker.execute(task)
        true
    } catch (_: RejectedExecutionException) {
        false
    }
}
