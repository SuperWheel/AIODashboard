package com.aiolist.mobile

import android.Manifest.permission
import android.content.ContentResolver
import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.os.Bundle
import android.provider.MediaStore.Images.Media
import android.util.Base64
import app.tauri.plugin.JSObject
import java.io.ByteArrayOutputStream
import org.json.JSONArray

internal fun photoPermissions(api: Int): List<String> = when {
    api >= 34 -> listOf(permission.READ_MEDIA_IMAGES, permission.READ_MEDIA_VISUAL_USER_SELECTED)
    api >= 33 -> listOf(permission.READ_MEDIA_IMAGES)
    else -> listOf(permission.READ_EXTERNAL_STORAGE)
}

internal class PhotoPermission(private val asked: () -> Boolean, private val remember: () -> Unit) {
    fun shouldAsk(granted: Boolean): Boolean {
        if (granted || asked()) return false
        remember()
        return true
    }
}

// 只接受上次实际给出缩略图的编号。绝不从调用参数解析 URI 或文件路径。
internal class PhotoIds {
    private var issued = emptySet<Long>()
    fun replace(ids: List<Long>) { issued = ids.toSet() }
    fun resolve(raw: String): Long? =
        raw.toLongOrNull()?.takeIf { it > 0 && it.toString() == raw && it in issued }
}

internal fun photoSize(width: Int, height: Int, max: Int): Pair<Int, Int> {
    require(width > 0 && height > 0 && max > 0)
    val edge = maxOf(width, height)
    if (edge <= max) return width to height
    fun scale(n: Int) = ((n.toLong() * max + edge / 2) / edge).toInt().coerceAtLeast(1)
    return scale(width) to scale(height)
}

internal data class PhotoDate(val id: Long, val millis: Long)

internal fun newestPhotos(rows: List<PhotoDate>, limit: Int) =
    rows.sortedWith(compareByDescending<PhotoDate> { it.millis }.thenByDescending { it.id })
        .take(limit).map { it.id }

// 所有访问都在同一个后台执行器中。只在内存中保留最近一页的编号。
internal class RecentPhotos(private val resolver: ContentResolver, private val granted: () -> Boolean) {
    private val ids = PhotoIds()
    private val collection = Media.EXTERNAL_CONTENT_URI

    // 拍摄时间是毫秒，添加时间是秒。分别取有、无拍摄时间的前 N 条，再合并排序。
    private fun query(limit: Int, taken: Boolean): List<PhotoDate> {
        val date = if (taken) Media.DATE_TAKEN else Media.DATE_ADDED
        val where = if (taken) "${Media.DATE_TAKEN} > 0"
            else "(${Media.DATE_TAKEN} IS NULL OR ${Media.DATE_TAKEN} <= 0)"
        val args = Bundle().apply {
            putString(ContentResolver.QUERY_ARG_SQL_SELECTION, where)
            putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "$date DESC, ${Media._ID} DESC")
            putInt(ContentResolver.QUERY_ARG_LIMIT, limit)
        }
        val rows = mutableListOf<PhotoDate>()
        val cursor = checkNotNull(resolver.query(collection, arrayOf(Media._ID, date), args, null))
        cursor.use {
            while (rows.size < limit && it.moveToNext()) {
                val id = it.getLong(0)
                if (id > 0) rows.add(PhotoDate(id, it.getLong(1) * if (taken) 1L else 1000L))
            }
        }
        return rows
    }

    private data class Photo(val width: Int, val height: Int, val jpeg: String)

    // ImageDecoder 按图片方向解码（包括 HEIC），在分配像素前指定目标大小。
    private fun decode(id: Long, edge: Int): Photo {
        val uri = ContentUris.withAppendedId(collection, id)
        val source = ImageDecoder.createSource(resolver, uri)
        var width = 0
        var height = 0
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            width = info.size.width
            height = info.size.height
            val (w, h) = photoSize(width, height, edge)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSize(w, h)
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
        }
        try {
            val output = ByteArrayOutputStream()
            // 只重新编码像素，不拷贝 EXIF。透明像素与网页重画一样填白。
            val opaque = if (!bitmap.hasAlpha()) bitmap else {
                Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888).also {
                    Canvas(it).apply {
                        drawColor(Color.WHITE)
                        drawBitmap(bitmap, 0f, 0f, null)
                    }
                }
            }
            try {
                check(opaque.compress(Bitmap.CompressFormat.JPEG, 85, output))
            } finally {
                if (opaque !== bitmap) opaque.recycle()
            }
            return Photo(width, height, Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP))
        } finally {
            bitmap.recycle()
        }
    }

    private fun denied(): JSObject {
        ids.replace(emptyList())
        return JSObject().put("access", "denied").put("photos", JSONArray())
    }

    fun list(requested: Int): JSObject {
        if (!granted()) return denied()
        val limit = requested.coerceIn(0, 40)
        val photos = JSONArray()
        val issued = mutableListOf<Long>()
        try {
            val rows = if (limit == 0) emptyList() else query(limit, true) + query(limit, false)
            for (id in newestPhotos(rows, limit)) {
                val photo = try {
                    decode(id, 256)
                } catch (_: Exception) {
                    if (!granted()) return denied()
                    continue // 文件损坏、已删除或部分授权范围变化
                }
                photos.put(JSObject().put("photo_id", id.toString())
                    .put("thumbnail", "data:image/jpeg;base64," + photo.jpeg)
                    .put("width", photo.width).put("height", photo.height))
                issued.add(id)
            }
        } catch (e: SecurityException) {
            if (!granted()) return denied()
            throw e
        }
        if (!granted()) return denied()
        ids.replace(issued)
        return JSObject().put("access", "granted").put("photos", photos)
    }

    fun read(photoId: String): JSObject {
        check(granted())
        val photo = decode(requireNotNull(ids.resolve(photoId)), 2048)
        check(granted())
        return JSObject().put("jpeg", photo.jpeg)
    }
}
