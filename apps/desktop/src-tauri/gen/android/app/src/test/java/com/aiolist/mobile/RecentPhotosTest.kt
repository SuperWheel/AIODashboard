package com.aiolist.mobile

import org.junit.Assert.*
import org.junit.Test

class RecentPhotosTest {
    @Test fun onlyIssuedCanonicalImageIds() {
        val ids = PhotoIds()
        assertNull(ids.resolve("17"))
        ids.replace(listOf(17, Long.MAX_VALUE))
        assertEquals(17L, ids.resolve("17"))
        assertEquals(Long.MAX_VALUE, ids.resolve(Long.MAX_VALUE.toString()))
        for (value in listOf("", "0", "1", "017", "+17", "-17", " 17", "17/1", "../17",
            "content://media/external/images/media/17", "9223372036854775808")) {
            assertNull(ids.resolve(value))
        }
        ids.replace(emptyList())
        assertNull(ids.resolve("17"))
    }

    @Test fun decoderBoundsAndAspectRatio() {
        assertEquals(256 to 192, photoSize(8000, 6000, 256))
        assertEquals(1536 to 2048, photoSize(6000, 8000, 2048))
        assertEquals(48 to 64, photoSize(48, 64, 2048))
        assertEquals(1 to 2048, photoSize(1, Int.MAX_VALUE, 2048))
        assertThrows(IllegalArgumentException::class.java) { photoSize(0, 1, 256) }
    }

    @Test fun asksOnceEvenAfterReopeningAndRespectsSettings() {
        var asked = false
        var writes = 0
        fun open() = PhotoPermission({ asked }, { asked = true; writes++ })
        assertFalse(open().shouldAsk(granted = true))
        assertTrue(open().shouldAsk(granted = false))
        assertFalse(open().shouldAsk(granted = false))
        assertFalse(open().shouldAsk(granted = true))
        assertEquals(1, writes)
    }

    @Test fun mergedDatesAreNewestFirstWithStableLimit() {
        val rows = listOf(PhotoDate(3, 12345), PhotoDate(4, 12345), PhotoDate(1, 13000), PhotoDate(9, 1000))
        assertEquals(listOf(1L, 4L, 3L), newestPhotos(rows, 3))
        assertEquals(emptyList<Long>(), newestPhotos(rows, 0))
    }

    @Test fun permissionsForAndroidVersions() {
        val legacy = "android.permission.READ_EXTERNAL_STORAGE"
        val images = "android.permission.READ_MEDIA_IMAGES"
        val selected = "android.permission.READ_MEDIA_VISUAL_USER_SELECTED"
        for (api in 30..32) assertEquals(listOf(legacy), photoPermissions(api))
        assertEquals(listOf(images), photoPermissions(33))
        for (api in 34..36) assertEquals(listOf(images, selected), photoPermissions(api))
    }
}
