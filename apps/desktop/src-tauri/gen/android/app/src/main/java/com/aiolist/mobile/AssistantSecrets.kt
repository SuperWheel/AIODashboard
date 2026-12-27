package com.aiolist.mobile

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** All operations are serialized by the plugin, including key creation and read/delete. */
internal class AssistantSecrets(noBackupDir: File, private val id: String) {
    init {
        require(validSecretId(id))
    }

    private val directory = File(noBackupDir, "assistant-secrets")
    private val record = File(directory, "$id.json")

    private fun existingKey(): SecretKey? = KeyStore.getInstance(STORE).apply {
        load(null)
    }.getKey(ALIAS, null) as? SecretKey

    private fun generateKey(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(
            ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        ).setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE).run {
            init(spec)
            generateKey()
        }
    }

    fun put(value: String, hint: String?) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: generateKey())
        cipher.updateAAD(id.toByteArray())
        val encrypted = cipher.doFinal(value.toByteArray())
        val json = JSONObject()
            .put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
            .put("hint", hint ?: JSONObject.NULL)
        check(directory.isDirectory || directory.mkdirs())
        val temp = File(directory, "$id.tmp")
        try {
            temp.outputStream().use {
                it.write(json.toString().toByteArray())
                it.fd.sync()
            }
            Files.move(temp.toPath(), record.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        } finally {
            temp.delete()
        }
    }

    fun get(): String? {
        if (!record.isFile) return null
        val text = record.readText()
        return try {
            val json = JSONObject(text)
            val iv = Base64.decode(json.getString("iv"), Base64.NO_WRAP)
            val encrypted = Base64.decode(json.getString("ciphertext"), Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, checkNotNull(existingKey()), GCMParameterSpec(128, iv))
            cipher.updateAAD(id.toByteArray())
            String(cipher.doFinal(encrypted), Charsets.UTF_8)
        } catch (_: Exception) {
            delete()
            null
        }
    }

    fun hint(): Pair<Boolean, String?> {
        if (!record.isFile) return false to null
        return true to (JSONObject(record.readText()).opt("hint") as? String)
    }

    fun delete() {
        Files.deleteIfExists(record.toPath())
        Files.deleteIfExists(File(directory, "$id.tmp").toPath())
    }

    private companion object {
        const val STORE = "AndroidKeyStore"
        const val ALIAS = "com.aiolist.mobile.assistant.v1"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
