package com.aiolist.mobile

import org.junit.Assert.*
import org.junit.Test

class CalendarRulesTest {
    @Test fun dingtalkMatchesEachCalendarField() {
        assertTrue(isDingtalkCalendar("com.DingTalk.mobile", null, null, null, null))
        assertTrue(isDingtalkCalendar(null, "公司钉钉", null, null, null))
        assertTrue(isDingtalkCalendar(null, null, "DINGTALK_work", null, null))
        assertTrue(isDingtalkCalendar(null, null, null, "owner@dingtalk.com", null))
        assertTrue(isDingtalkCalendar(null, null, null, null, "钉钉账号"))
        assertFalse(isDingtalkCalendar("local", "工作", "ding", "talk", "个人"))
        assertFalse(isDingtalkCalendar(null, null, null, null, null))
    }

    @Test fun capabilityDoesNotRequireAnExistingEntry() {
        assertTrue(supportsAlarm("XIAOMI", "generic"))
        assertTrue(supportsAlarm("generic", "PoCo"))
        assertFalse(supportsAlarm("generic", "generic"))
    }

    private val app = "app"
    private val marker = "aiolist://system/1?item=2"
    private val calendar = CalendarKey("2", "type", "account", "name")
    private val written = EventIdentity("3", "2", app, marker, "one", 100, 200, null)
    private val guard = EventGuard("3", calendar, Evidence.Marker(marker))
    private val seen = guard.copy(proof = Evidence.Seen("one", 100, 200))
    private val original = written.copy(pkg = null, uri = null)

    @Test fun guardRequiresEveryIdentityFieldForUpdateAndDelete() {
        assertTrue(guard.matches(calendar, written, app))
        for (wrong in listOf(calendar.copy(id = "4"), calendar.copy(type = "other"),
            calendar.copy(account = "other"), calendar.copy(name = "other"))) {
            assertFalse(guard.matches(wrong, written, app))
        }
        for (wrong in listOf(written.copy(id = "4"), written.copy(calendarId = "4"),
            written.copy(uri = null), written.copy(uri = marker + "x"), written.copy(pkg = "other"))) {
            assertFalse(guard.matches(calendar, wrong, app))
        }
    }

    @Test fun seenRequiresOriginalUnmarkedContentIncludingEnd() {
        assertTrue(seen.matches(calendar, original, app))
        for (wrong in listOf(written, original.copy(title = "two"), original.copy(begin = 101),
            original.copy(end = 201), original.copy(end = null))) {
            assertFalse(seen.matches(calendar, wrong, app))
        }
        val series = original.copy(end = null, duration = "PT1800S")
        assertTrue(seen.copy(proof = Evidence.Seen("one", 100, 1_800_100)).matches(calendar, series, app))
        assertFalse(seen.matches(calendar, series.copy(duration = "bad"), app))
    }

    @Test fun participantChecksExcludeOnlySelfAndOrganizer() {
        assertFalse(isGuest("any", true, "self", "host"))
        assertFalse(isGuest("SELF", false, "self", "host"))
        assertFalse(isGuest("host", false, "self", "host"))
        assertTrue(isGuest("another", false, "self", "host"))
        assertTrue(isGuest(null, false, null, null))
    }

    @Test fun confirmationNeverOverridesReadOnlyAccess() {
        for (confirmed in listOf(false, true)) {
            assertEquals("calendar_readonly", blockedBy(false, false, confirmed))
            assertEquals("calendar_readonly", blockedBy(false, true, confirmed))
            assertNull(blockedBy(true, false, confirmed))
        }
        assertEquals("calendar_guests", blockedBy(true, true, false))
        assertNull(blockedBy(true, true, true))
    }

    @Test fun onlySeenEvidenceCanConfirmGuestsIncludingForExceptions() {
        assertFalse(seen.confirmed)
        val confirmed = seen.copy(guestsConfirmed = true)
        assertTrue(confirmed.confirmed)
        assertTrue(confirmed.copy(id = "4").confirmed)
        assertFalse(guard.copy(guestsConfirmed = true).confirmed)
    }

    @Test fun onlyUnmarkedSeriesWithoutSyncIdsNeedExclusions() {
        for (id in listOf(null, "")) {
            assertTrue(seen.needsExclusion(id))
            assertFalse(guard.needsExclusion(id))
        }
        assertFalse(seen.needsExclusion("synced"))
    }

    @Test fun exclusionPreservesExistingSegmentsAndRewritesTheOriginalSeriesTimes() {
        val series = original.copy(begin = 0, end = null, duration = "P3600S")
        val old = "19700102T000000Z,19700103T000000Z\n19700104T000000Z"
        val rule = "FREQ=DAILY;COUNT=10"
        assertEquals(mapOf("dtstart" to 0L, "duration" to "P3600S", "rrule" to rule,
            "exdate" to "$old\n19700105T010203Z"), series.exclusionColumns(rule, old, 349_323_000L))
        val allDay = original.copy(begin = 0, end = 86_400_000L)
        for (empty in listOf(null, "")) {
            assertEquals(mapOf("dtstart" to 0L, "dtend" to 86_400_000L, "rrule" to rule,
                "exdate" to "19700102T000000Z"), allDay.exclusionColumns(rule, empty, 86_400_000L))
        }
    }

    @Test fun birthdayCalendarsUseAllNamesAndOnlyRecognizeContactOwners() {
        val google = "#contacts@group.v.calendar.google.com"
        val addressBook = "addressbook#contacts@local"
        assertTrue(isBirthdayCalendar("BiRthDaySync", null, null, null, null))
        assertTrue(isBirthdayCalendar(null, "家人生日", null, null, null))
        assertTrue(isBirthdayCalendar(null, null, "calendar_displayname_birthday", null, null))
        assertTrue(isBirthdayCalendar(null, null, null, "BIRTHDAYS", null))
        assertTrue(isBirthdayCalendar(null, null, null, null, "生日提醒"))
        assertTrue(isBirthdayCalendar(null, null, null, google.uppercase(), null))
        assertTrue(isBirthdayCalendar(null, null, null, addressBook.uppercase(), null))
        assertFalse(isBirthdayCalendar(null, null, null, null, null))
        assertFalse(isBirthdayCalendar(google, addressBook, google, "x$addressBook", google))
        assertFalse(isBirthdayCalendar("local", "节假日", "holiday", "x$google", "contacts"))
    }

    @Test fun insertAndUpdateOnlyUseApplicableTimeColumns() {
        val single = EventWrite("one", null, 100, 200, null, false, "Asia/Shanghai", null)
        val series = single.copy(allDay = true, end = null, rrule = "FREQ=DAILY", duration = "P1D")
        val insert = single.columns()
        assertEquals(200L, insert["dtend"])
        assertEquals("Asia/Shanghai", insert["eventTimezone"])
        assertFalse("duration" in insert || "rrule" in insert)
        val recurring = series.columns()
        assertEquals("UTC", recurring["eventTimezone"])
        assertEquals("P1D", recurring["duration"])
        assertEquals("FREQ=DAILY", recurring["rrule"])
        assertFalse("dtend" in recurring)
        val one = single.columns(update = true)
        assertEquals(200L, one["dtend"])
        assertTrue(one.containsKey("duration") && one["duration"] == null)
        assertTrue(one.containsKey("rrule") && one["rrule"] == null)
        val many = series.columns(update = true)
        assertEquals("FREQ=DAILY", many["rrule"])
        assertEquals("P1D", many["duration"])
        assertTrue(many.containsKey("dtend") && many["dtend"] == null)
        for (row in listOf(insert, recurring, one, many)) {
            assertFalse("hasAlarm" in row || "description" in row)
        }
    }

    @Test fun negativeRemindersAreValidExceptForTheDefaultSentinel() {
        assertEquals(-540, reminderMinutes(-540))
        assertEquals(3780, reminderMinutes(3780))
        assertEquals(0, reminderMinutes(0))
        for (invalid in listOf(-1L, Long.MAX_VALUE, Long.MIN_VALUE)) {
            assertThrows(IllegalArgumentException::class.java) { reminderMinutes(invalid) }
        }
    }

    @Test fun onlyXiaomiFamiliesSupportAlarm() {
        for (brand in listOf("Xiaomi", "REDMI", "poco")) {
            assertTrue(supportsAlarm(brand, "other"))
            assertTrue(supportsAlarm("other", brand))
        }
        assertFalse(supportsAlarm("generic", "xiaomi-test"))
    }

    @Test fun alarmOnlyChangesTopLevelFlagAndPreservesOtherValues() {
        val start = """{"nested":{"need_alarm":true},"v":[null, 1.23, 123456789123456789123], "s":"\"x"}"""
        val on = checkNotNull(agendaInfo(start)).changed(true)
        assertEquals(start.dropLast(1) + ""","need_alarm":true}""", on)
        assertTrue(checkNotNull(agendaInfo(on)).on)
        val off = checkNotNull(agendaInfo(on)).changed(false)
        assertEquals(start.dropLast(1) + ""","need_alarm":false}""", off)
        assertFalse(checkNotNull(agendaInfo(off)).on)
        assertEquals(on, checkNotNull(agendaInfo(off)).changed(true))
        assertEquals("""{"need_alarm":true}""", checkNotNull(agendaInfo("{}")).changed(true))
        assertTrue(checkNotNull(agendaInfo("""{"need\u005falarm":true}""")).on)
    }

    @Test fun malformedAgendaNeverGetsRewritten() {
        for (bad in listOf("", "{", "[]", "null", "{'a':3}", "{a:1}", "{} extra",
            """{"a":true,}""", """{"a":01}""", """{"a":[1,]}""", """{"a":"\q"}""",
            """{"need_alarm":true,"need_alarm":false}""")) {
            assertNull(agendaInfo(bad))
        }
    }
}
