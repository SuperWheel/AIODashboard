package com.aiolist.mobile

import android.app.Activity
import android.content.Intent
import android.net.Uri
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import java.net.URI
import java.util.concurrent.Executors
import org.json.JSONObject

@TauriPlugin
class AioMobilePlugin(private val host: Activity) : Plugin(host) {
    private companion object {
        // Shared across Activity recreation so secret operations cannot race one another.
        val worker = Executors.newSingleThreadExecutor()
    }

    private fun dispatch(invoke: Invoke, failure: String, action: () -> JSObject) {
        worker.execute {
            val result = try {
                action()
            } catch (_: MissingRuntime) {
                invoke.reject("此安装包未包含助手引擎资源")
                return@execute
            } catch (_: Exception) {
                // Tauri logs exceptions passed to reject. Never forward arguments or exceptions.
                invoke.reject(failure)
                return@execute
            }
            invoke.resolve(result)
        }
    }

    private class MissingRuntime : Exception()

    private fun asset(name: String) = try {
        host.assets.open("assistant/$name")
    } catch (_: FileNotFoundException) {
        throw MissingRuntime()
    }

    @Command
    fun engineInfo(invoke: Invoke) = dispatch(invoke, "助手引擎校验或解包失败") {
        val node = File(host.applicationInfo.nativeLibraryDir, "libnode_exec.so")
        if (!node.isFile) throw MissingRuntime()
        check(node.canExecute())
        val json = JSONObject(asset("manifest.json").bufferedReader().use { it.readText() })
        fun archive(key: String) = json.getJSONObject(key).run {
            RuntimeArchive(getString("sha256"), getInt("files"), getLong("bytes"))
        }
        val manifest = RuntimeManifest(archive("engine"), archive("lib"))
        check(manifest.digest == json.getString("digest"))
        val runtime = AssistantRuntime.install(host.filesDir, manifest, ::asset)
        val state = File(host.noBackupFilesDir, "assistant")
        check(state.isDirectory || state.mkdirs())
        JSObject().put("node", node.absolutePath)
            .put("libDir", File(runtime, "lib").absolutePath)
            .put("engineDir", File(runtime, "engine").absolutePath)
            .put("stateDir", state.absolutePath)
    }

    private fun JSONObject.stringArg(key: String) = requireNotNull(opt(key) as? String)

    private fun secrets(args: JSONObject) =
        AssistantSecrets(host.noBackupFilesDir, args.stringArg("id"))

    @Command
    fun secretPut(invoke: Invoke) = dispatch(invoke, "助手密钥保存失败") {
        val args = invoke.getArgs()
        val hint = if (args.isNull("hint")) null else args.stringArg("hint")
        secrets(args).put(args.stringArg("value"), hint)
        JSObject()
    }

    @Command
    fun secretGet(invoke: Invoke) = dispatch(invoke, "助手密钥读取失败") {
        JSObject().put("value", secrets(invoke.getArgs()).get() ?: JSONObject.NULL)
    }

    @Command
    fun secretHint(invoke: Invoke) = dispatch(invoke, "助手密钥提示读取失败") {
        val (saved, hint) = secrets(invoke.getArgs()).hint()
        JSObject().put("saved", saved).put("hint", hint ?: JSONObject.NULL)
    }

    @Command
    fun secretDelete(invoke: Invoke) = dispatch(invoke, "助手密钥删除失败") {
        secrets(invoke.getArgs()).delete()
        JSObject()
    }

    @Command
    fun openExternal(invoke: Invoke) = dispatch(invoke, "无法打开 HTTPS 链接") {
        val url = URI(invoke.getArgs().stringArg("url"))
        require(url.scheme.equals("https", ignoreCase = true) && !url.host.isNullOrEmpty())
        host.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(url.toASCIIString()).normalizeScheme())
                .addCategory(Intent.CATEGORY_BROWSABLE)
        )
        JSObject()
    }
}
