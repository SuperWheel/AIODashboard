package com.aiolist.mobile

import java.io.File
import java.io.InputStream
import java.nio.file.Files
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.zip.ZipInputStream

private val serviceId = Regex("svc-[a-f0-9]{12}")
internal fun validSecretId(id: String) = id == "official" || serviceId.matches(id)

private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

internal data class RuntimeArchive(val sha256: String, val files: Int, val bytes: Long) {
    init {
        require(sha256.matches(Regex("[a-f0-9]{64}")) && files > 0 && bytes > 0)
    }
}

internal data class RuntimeManifest(val engine: RuntimeArchive, val lib: RuntimeArchive) {
    // Same canonical order and trailing newline as build-assistant-runtime.sh.
    val digest: String = MessageDigest.getInstance("SHA-256").digest(
        listOf(engine, lib).joinToString("") { "${it.sha256}:${it.files}:${it.bytes}\n" }.toByteArray()
    ).hex()
}

internal object AssistantRuntime {
    // Never follow links when deleting an old, writable engine tree.
    private fun removeTree(file: File) {
        if (!Files.isSymbolicLink(file.toPath())) {
            file.listFiles()?.forEach(::removeTree)
        }
        Files.deleteIfExists(file.toPath())
    }

    @Synchronized
    fun install(parent: File, manifest: RuntimeManifest, open: (String) -> InputStream): File {
        val current = File(parent, "assistant-runtime")
        val staging = File(parent, "assistant-runtime.tmp")
        val previous = File(parent, "assistant-runtime.old")

        // A process death between the two renames leaves only .old and .tmp.
        if (!current.exists() && previous.exists()) check(previous.renameTo(current))
        removeTree(staging)
        removeTree(previous)
        val marker = File(current, "digest")
        if (marker.isFile && marker.readText() == manifest.digest &&
            File(current, "engine/node_modules").isDirectory && File(current, "lib").isDirectory
        ) return current

        check(staging.mkdir())
        try {
            open("engine.zip").use { extract(it, File(staging, "engine"), manifest.engine) }
            open("lib.zip").use { extract(it, File(staging, "lib"), manifest.lib) }
            File(staging, "digest").outputStream().use {
                it.write(manifest.digest.toByteArray())
                it.fd.sync()
            }
            if (current.exists()) check(current.renameTo(previous))
            if (!staging.renameTo(current)) {
                if (previous.exists()) check(previous.renameTo(current))
                error("Runtime switch failed")
            }
        } finally {
            removeTree(staging)
        }
        // The new tree is committed. A failed cleanup can be retried on the next call.
        try {
            removeTree(previous)
        } catch (_: java.io.IOException) {
            // Keep the previous tree until the next install.
        }
        return current
    }

    private fun extract(source: InputStream, dir: File, expected: RuntimeArchive) {
        check(dir.mkdir())
        val sha = MessageDigest.getInstance("SHA-256")
        val input = DigestInputStream(source.buffered(65536), sha)
        val buffer = ByteArray(65536)
        var files = 0
        var bytes = 0L
        ZipInputStream(input).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                // The packer emits regular files only, with POSIX relative names.
                val name = entry.name
                require(!entry.isDirectory && '\\' !in name && ':' !in name && '\u0000' !in name)
                require(name.split('/').none { it.isEmpty() || it == "." || it == ".." })
                if (dir.name == "engine") require(name.startsWith("node_modules/"))
                else require('/' !in name)
                require(++files <= expected.files)
                val dest = File(dir, name)
                val parent = checkNotNull(dest.parentFile)
                check(parent.isDirectory || parent.mkdirs())
                check(dest.createNewFile()) // also reject duplicate entries
                dest.outputStream().use { output ->
                    while (true) {
                        val n = zip.read(buffer)
                        if (n < 0) break
                        bytes += n
                        require(bytes <= expected.bytes)
                        output.write(buffer, 0, n)
                    }
                }
            }
            // ZipInputStream stops at the central directory. Hash the remaining bytes too.
            while (input.read(buffer) != -1) { /* drain */ }
        }
        check(sha.digest().hex() == expected.sha256)
        check(files == expected.files && bytes == expected.bytes)
    }
}
