package com.aiolist.mobile

import android.content.Context
import android.os.Environment
import android.os.Handler
import android.os.Looper
import java.io.File
import java.util.concurrent.ConcurrentHashMap

internal object CameraFiles {
    private val handler = Handler(Looper.getMainLooper())
    private val cleanup = CaptureCleanup { action -> handler.postDelayed({ action() }, 120_000L) }

    fun returned(context: Context, name: String, ok: Boolean) {
        context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.let { cleanup.returned(it, name, ok) }
    }

    fun processed(name: String) = cleanup.processed(name)

    fun sweep(context: Context) {
        context.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.let { cleanup.sweep(it) }
    }
}

// 仅处理 wry 写入应用专属 Pictures 的 JPEG_日期_时间_随机数.jpg，不读系统相册。
internal class CaptureCleanup(private val later: (() -> Unit) -> Unit) {
    private val cameraName = Regex("""JPEG_\d{8}_\d{6}_-?\d+\.jpg""")
    private val ready = ConcurrentHashMap<String, File>()

    fun returned(dir: File, name: String, ok: Boolean) {
        if (!cameraName.matches(name)) return
        val photo = File(dir, name)
        if (!ok) {
            photo.delete()
            return
        }
        ready[name] = photo
        // 解码失败或处理途中移除不会调用 addImage，留出 WebView 读取时间后兜底。
        later { processed(name) }
    }

    fun processed(name: String) {
        ready.remove(name)?.delete()
    }

    fun sweep(dir: File) {
        val leftovers = dir.listFiles { f -> cameraName.matches(f.name) && f.isFile } ?: return
        // 进程被回收后旧 WebView 不再消费原图。仅清理启动前已存在的文件。
        if (leftovers.isNotEmpty()) later {
            leftovers.forEach { if (!ready.containsKey(it.name)) it.delete() }
        }
    }
}
