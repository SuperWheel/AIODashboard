package com.aiolist.mobile

import java.io.File
import org.junit.Assert.*
import org.junit.Test

class SystemAccessTest {
    @Test fun accessReflectsPromptHistoryAndSettings() {
        assertEquals("granted", systemAccess(true, false, false))
        assertEquals("granted", systemAccess(true, true, false))
        assertEquals("unasked", systemAccess(false, false, false))
        assertEquals("denied", systemAccess(false, true, true))
        assertEquals("blocked", systemAccess(false, true, false))
        assertEquals("blocked", notificationAccess(null, false, true))
        assertEquals("granted", notificationAccess(null, true, true))
        assertEquals("blocked", notificationAccess("granted", true, false))
        assertEquals("blocked", notificationAccess("granted", false, true))
        assertEquals("unasked", notificationAccess("unasked", false, true))
        assertEquals("denied", notificationAccess("denied", false, true))
    }

    @Test fun calendarIdsArePositiveLongs() {
        assertEquals(123L, calendarId("123"))
        assertEquals(Long.MAX_VALUE, calendarId(Long.MAX_VALUE.toString()))
        for (bad in listOf("", "-1", "0", " 1", "1/2", "+1", "9223372036854775808")) {
            assertThrows(IllegalArgumentException::class.java) { calendarId(bad) }
        }
    }

    private fun writesCalendar(source: String): Boolean {
        val operation = """\b(insert|bulkInsert|update|delete|applyBatch)\s*\("""
        if ("CalendarContract" in source || "com.android.calendar" in source) {
            return Regex(operation).containsMatchIn(source)
        }
        return Regex("""(?i)\b\w*resolver\s*\??\.\s*$operation""").containsMatchIn(source)
    }

    @Test fun detectsProviderWritesWithoutFlaggingUnrelatedCleanup() {
        for (method in listOf("insert", "bulkInsert", "update", "delete", "applyBatch")) {
            assertTrue(writesCalendar("contentResolver.$method(uri)"))
            assertTrue(writesCalendar("db.$method(CalendarContract.Events.CONTENT_URI)"))
        }
        assertFalse(writesCalendar("RecentPhotos(host.contentResolver); secrets(args).delete()"))
    }

    @Test fun calendarIsReadOnlyInMainSourcesAndManifest() {
        val root = File("src/main")
        val manifest = File(root, "AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android.permission.READ_CALENDAR"))
        assertFalse(manifest.contains("WRITE_CALENDAR"))
        assertFalse(manifest.contains("SET_ALARM"))
        assertFalse(manifest.contains("USE_EXACT_ALARM"))
        val files = root.walkTopDown().filter { it.extension in setOf("kt", "java") }.toList()
        assertTrue(files.any { it.name == "SystemCalendar.kt" })
        for (file in files) {
            val source = file.readText()
            assertFalse(file.name, source.contains("WRITE_CALENDAR"))
            assertFalse(file.name, writesCalendar(source))
        }
    }
}
