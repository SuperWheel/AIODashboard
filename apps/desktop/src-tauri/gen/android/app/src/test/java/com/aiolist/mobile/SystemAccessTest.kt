package com.aiolist.mobile

import java.io.File
import org.junit.Assert.*
import org.junit.Test

class SystemAccessTest {
    @Test fun partialCalendarGrantAllowsAnotherRequestEvenWhenBlocked() {
        assertTrue(shouldRequest(listOf("granted", "blocked")))
        assertTrue(shouldRequest(listOf("blocked", "granted")))
        assertTrue(shouldRequest(listOf("blocked"), otherGranted = true))
        assertTrue(shouldRequest(listOf("unasked", "denied")))
        assertFalse(shouldRequest(listOf("blocked", "denied")))
        assertFalse(shouldRequest(listOf("blocked")))
        assertFalse(shouldRequest(listOf("granted", "granted")))
    }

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

    @Test fun onlyRunningCalendarAppsCanRing() {
        val provider = "com.android.providers.calendar"
        assertTrue(canRing("com.android.calendar", provider, false))
        assertFalse(canRing("com.android.calendar", provider, true))
        assertFalse(canRing(provider, provider, false))
    }

    @Test fun calendarIdsArePositiveLongs() {
        assertEquals(123L, calendarId("123"))
        assertEquals(Long.MAX_VALUE, calendarId(Long.MAX_VALUE.toString()))
        for (bad in listOf("", "-1", "0", " 1", "1/2", "+1", "9223372036854775808")) {
            assertThrows(IllegalArgumentException::class.java) { calendarId(bad) }
        }
    }

    private fun writesCalendar(source: String): Boolean {
        val operation = """\b(insert|bulkInsert|update|delete|applyBatch|newInsert|newUpdate|newDelete)\s*\("""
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

    @Test fun onlyWriterMayChangeCalendarAndOnlyAlarmUsesAdapter() {
        val root = File("src/main")
        val manifest = File(root, "AndroidManifest.xml").readText()
        assertTrue(manifest.contains("android.permission.READ_CALENDAR"))
        assertTrue(manifest.contains("android.permission.WRITE_CALENDAR"))
        assertFalse(manifest.contains("SET_ALARM"))
        assertFalse(manifest.contains("USE_EXACT_ALARM"))
        val files = root.walkTopDown().filter { it.extension in setOf("kt", "java") }.toList()
        assertTrue(files.any { it.name == "SystemCalendar.kt" })
        val writer = files.single { it.name == "SystemCalendarWriter.kt" }
        val source = writer.readText()
        val exclusion = source.substringAfter("private fun Target.exclude(").substringBefore("\n    }")
        val copy = Regex("""newInsert\(Attendees\.CONTENT_URI\)\s*\.withValues\(person\)\.withValueBackReference\(Attendees\.EVENT_ID, index\)""")
        assertEquals(1, copy.findAll(exclusion).count())
        for (file in files) {
            val code = if (file == writer) source.replace(copy, "") else file.readText()
            assertEquals(file.name, file == writer, writesCalendar(code))
            if (file != writer) assertFalse(file.name, "CALLER_IS_SYNCADAPTER" in code)
            assertFalse(file.name, "caller_is_syncadapter" in code)
            assertFalse(file.name, Regex("""(?:newInsert|newUpdate|newDelete|insert|update|delete)\s*\(\s*(?:CalendarContract\.)?Attendees\b""")
                .containsMatchIn(code))
        }
        val adapter = Regex("""\bCALLER_IS_SYNCADAPTER\b""").findAll(source).single()
        val alarm = source.substringAfter("fun setAlarm(").substringBefore("\n    }")
        assertTrue(adapter.value in alarm)
        assertEquals(1, Regex("""\bHAS_ALARM\b""").findAll(source).count())
        assertTrue("if (alerts.isNotEmpty()) put(Events.HAS_ALARM, 1)" in exclusion)
        assertEquals(3, Regex("""Attendees\.CONTENT_URI""").findAll(source).count())
        assertTrue("query(Attendees.CONTENT_URI" in source)
        assertTrue("copyRows(Attendees.CONTENT_URI" in exclusion)
    }
}
