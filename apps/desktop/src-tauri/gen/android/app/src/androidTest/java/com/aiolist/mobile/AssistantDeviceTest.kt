package com.aiolist.mobile

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.system.measureTimeMillis
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Runs inside the app process, so exec, flock and Keystore face the same limits as the app. */
@RunWith(AndroidJUnit4::class)
class AssistantDeviceTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val node = File(app.applicationInfo.nativeLibraryDir, "libnode_exec.so")
    // Separate from the app's own runtime and secrets.
    private val root = File(app.cacheDir, "assistant-test")

    @Before
    fun engineIsPackaged() = assumeTrue("安装包不带引擎", node.isFile)

    private fun runtime(): File {
        val json = JSONObject(app.assets.open("assistant/manifest.json").bufferedReader().use { it.readText() })
        fun archive(key: String) = json.getJSONObject(key).run {
            RuntimeArchive(getString("sha256"), getInt("files"), getLong("bytes"))
        }
        root.mkdirs()
        return AssistantRuntime.install(root, RuntimeManifest(archive("engine"), archive("lib"))) {
            app.assets.open("assistant/$it")
        }
    }

    private fun start(dir: File, vararg args: String): Process {
        val home = File(root, "home").apply { mkdirs() }
        return ProcessBuilder(node.path, *args).directory(home).apply {
            environment().keys.retainAll { it == "PATH" || it.startsWith("ANDROID_") }
            environment() += mapOf(
                "LD_LIBRARY_PATH" to File(dir, "lib").path,
                "HOME" to home.path, "TMPDIR" to home.path, "DSH_HOME" to File(home, "dsh").path,
            )
        }.start()
    }

    private fun run(dir: File, vararg args: String): String {
        val process = start(dir, *args)
        process.outputStream.close()
        val out = process.inputStream.bufferedReader().readText()
        val err = process.errorStream.bufferedReader().readText()
        assertTrue(process.waitFor(30, TimeUnit.SECONDS))
        assertEquals(err, 0, process.exitValue())
        return out.trim()
    }

    @Test
    fun unpacksOnceAndStartsDsh() {
        root.deleteRecursively()
        lateinit var dir: File
        val first = measureTimeMillis { dir = runtime() }
        val stamp = File(dir, "digest").lastModified()
        val second = measureTimeMillis { runtime() }
        assertEquals(stamp, File(dir, "digest").lastModified())
        assertTrue("第二次不该重新解包，用了 $second ms", second < first / 2)

        assertEquals("v24.24.0", run(dir, "--version"))
        assertEquals("true", run(dir, "-p", "crypto.createHash('sha256').update('a').digest('hex').startsWith('ca978112')"))

        val modules = File(dir, "engine/node_modules")
        val process = start(dir, "--use-bundled-ca", "--expose-internals",
            File(modules, "@deepseek-ai/dsh/lib/bin.js").path, "--profile", "sdk-minimal")
        val errors = StringBuilder()
        // Reading ends with an exception when the process is destroyed below.
        Thread { runCatching { process.errorStream.bufferedReader().forEachLine { errors.appendLine(it) } } }.start()
        Thread { Thread.sleep(60_000); process.destroyForcibly() }.apply { isDaemon = true }.start()
        var reply: JSONObject? = null
        val ready = measureTimeMillis {
            val params = JSONObject().put("cwd", File(root, "home").path)
                .put("provider", "deepseek-official").put("model", "deepseek-flash").put("maxTokens", 1024)
            process.outputStream.apply {
                write("${JSONObject().put("jsonrpc", "2.0").put("id", 1).put("method", "initialize").put("params", params)}\n".toByteArray())
                flush()
            }
            val lines = process.inputStream.bufferedReader()
            while (reply == null) {
                val line = lines.readLine() ?: break
                reply = runCatching { JSONObject(line) }.getOrNull()?.takeIf { it.opt("id") == 1 }
            }
        }
        val pid = Regex("pid=(\\d+)").find(process.toString())?.groupValues?.get(1)
        val memory = File("/proc/$pid/status").takeIf { it.canRead() }?.readLines()
            ?.filter { it.startsWith("VmRSS") || it.startsWith("VmHWM") }?.joinToString()
        process.destroy()
        assertNotNull("DSH 没有响应 initialize：$errors", reply)
        assertTrue(reply.toString(), reply!!.has("result"))
        Log.i("AioDeviceTest", "解包 $first ms，再次 $second ms，DSH 就绪 $ready ms，$memory")
    }

    @Test
    fun flockIsExclusive() {
        val dir = runtime()
        val flock = File(dir, "engine/node_modules/@deepseek-ai/node-addon-system/lib/flock.js")
        val result = run(dir, "--input-type=module", "-e", """
            import { openSync } from 'node:fs'
            import { tryLockExclusive } from '${flock.path}'
            const file = process.env.HOME + '/lock'
            await tryLockExclusive(openSync(file, 'w'))
            console.log(await tryLockExclusive(openSync(file, 'w')).then(() => 'twice', e => e.code))
        """.trimIndent())
        assertEquals("EAGAIN", result)
    }

    @Test
    fun secretsRoundTripWithoutPlaintext() {
        val store = File(root, "secrets").apply { deleteRecursively(); mkdirs() }
        val id = "svc-0123456789ab"
        val secrets = AssistantSecrets(store, id)
        assertNull(secrets.get())
        assertEquals(false to null, secrets.hint())
        secrets.put("test-only-secret-值", "sk-…abcd")
        assertEquals("test-only-secret-值", AssistantSecrets(store, id).get())
        assertEquals(true to "sk-…abcd", secrets.hint())
        val record = File(store, "assistant-secrets/$id.json")
        assertFalse(record.readText().contains("test-only-secret"))

        // Another id cannot reuse the ciphertext, and an unreadable record is dropped.
        val other = AssistantSecrets(store, "official")
        record.copyTo(File(store, "assistant-secrets/official.json"))
        assertNull(other.get())
        assertEquals(false to null, other.hint())

        secrets.delete()
        secrets.delete()
        assertNull(secrets.get())
    }
}
