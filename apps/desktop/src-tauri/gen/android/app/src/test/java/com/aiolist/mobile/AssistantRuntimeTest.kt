package com.aiolist.mobile

import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AssistantRuntimeTest {
    @get:Rule val folder = TemporaryFolder()
    private val root get() = folder.root
    private val module = "node_modules/example/index.js"
    private val lib = "libexample.so.1"
    private val opens = AtomicInteger()

    private fun zip(path: String, body: String): ByteArray {
        val buffer = ByteArrayOutputStream()
        ZipOutputStream(buffer).use {
            it.putNextEntry(ZipEntry(path).apply { time = 0L })
            it.write(body.toByteArray())
            it.closeEntry()
        }
        return buffer.toByteArray()
    }

    private fun spec(bytes: ByteArray) = RuntimeArchive(
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) },
        1, 3L
    )

    private fun install(
        path: String = module,
        version: String = "old",
        changeLib: (RuntimeArchive) -> RuntimeArchive = { it }
    ): File {
        val engineZip = zip(path, version)
        val libZip = zip(lib, "lib")
        val manifest = RuntimeManifest(spec(engineZip), changeLib(spec(libZip)))
        return AssistantRuntime.install(root, manifest) { name ->
            opens.incrementAndGet()
            when (name) {
                "engine.zip" -> engineZip.inputStream()
                "lib.zip" -> libZip.inputStream()
                else -> error(name)
            }
        }
    }

    @Test fun rejectsTraversalAndAbsolutePaths() {
        for (path in listOf("../escape", "node_modules/../../escape", "/absolute", "node_modules/..\\escape", "C:/escape")) {
            assertThrows(Exception::class.java) { install(path) }
            assertFalse(File(root, "assistant-runtime").exists())
            assertFalse(File(root, "assistant-runtime.tmp").exists())
        }
        assertFalse(File(root, "escape").exists())
    }

    @Test fun badSecondArchivePreservesOldRuntime() {
        val current = install()
        val digest = File(current, "digest").readText()
        val errors = listOf<(RuntimeArchive) -> RuntimeArchive>(
            { it.copy(sha256 = "0".repeat(64)) },
            { it.copy(files = 2) },
            { it.copy(bytes = 4) },
            { it.copy(bytes = 2) }
        )
        for (change in errors) {
            assertThrows(Exception::class.java) { install(version = "new", changeLib = change) }
            assertEquals("old", File(current, "engine/$module").readText())
            assertEquals(digest, File(current, "digest").readText())
            assertFalse(File(root, "assistant-runtime.tmp").exists())
        }
    }

    @Test fun recoversInterruptedRenameAndCleansPartialFilesEvenOnCacheHit() {
        val current = install()
        assertTrue(current.renameTo(File(root, "assistant-runtime.old")))
        val partial = File(root, "assistant-runtime.tmp")
        assertTrue(partial.mkdir())
        File(partial, "partial").writeText("bad")
        assertEquals(current, install())
        assertEquals("old", File(current, "engine/$module").readText())
        assertFalse(partial.exists())
        assertFalse(File(root, "assistant-runtime.old").exists())
        assertEquals(2, opens.get())
    }

    @Test fun replacesBothTreesWithoutTouchingOtherFiles() {
        val current = install()
        File(current, "engine/stale").writeText("obsolete")
        val state = File(root, "assistant").apply { mkdir() }
        File(state, "session").writeText("preserved")
        install(version = "new")
        assertEquals("new", File(current, "engine/$module").readText())
        assertEquals("lib", File(current, "lib/$lib").readText())
        assertFalse(File(current, "engine/stale").exists())
        assertEquals("preserved", File(state, "session").readText())
    }

    @Test fun repeatedConcurrentCallsExtractOnce() {
        val pool = Executors.newFixedThreadPool(4)
        try {
            val results = List(8) { pool.submit<File> { install() } }.map { it.get() }
            assertEquals(1, results.distinct().size)
            assertEquals(results.first(), install())
            assertEquals(2, opens.get())
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun acceptsOnlyKnownSecretIds() {
        assertTrue(validSecretId("official"))
        assertTrue(validSecretId("svc-123456abcdef"))
        for (id in listOf("", "OFFICIAL", "official\n", "../official", "svc-00000000000", "svc-123456789abcd",
                "svc-123456abcdeF", "svc-123456abcdef/..", "svc-123456abcdef\u0000")) {
            assertFalse(id, validSecretId(id))
        }
    }
}
