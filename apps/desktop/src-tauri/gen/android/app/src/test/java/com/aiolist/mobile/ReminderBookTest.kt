package com.aiolist.mobile

import java.io.File
import java.time.Instant
import java.time.ZoneId
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ReminderBookTest {
    @get:Rule val folder = TemporaryFolder()
    private val utc = ZoneId.of("UTC")
    private val time = Instant.parse("2026-12-30T08:00:00Z").toEpochMilli()
    private val before = time - 3_600_000
    private val item = Reminder("x:1", "2026-12-30T08:00", "标题", "内容", "aiolist://todo/1")
    private val book = ReminderBook()

    @Test fun alarmWaitsOnlyForTheRemainingIntervalAfterNormalVibration() {
        val normal = ReminderAlert(ReminderChannel.NORMAL, 5_000L)
        assertEquals(1_200L, alarmDelayMillis(normal, 5_000L))
        assertEquals(900L, alarmDelayMillis(normal, 5_300L))
        assertEquals(200L, alarmDelayMillis(normal, 6_000L))
        assertEquals(1L, alarmDelayMillis(normal, 6_199L))
        assertEquals(0L, alarmDelayMillis(normal, 6_200L))
        assertEquals(0L, alarmDelayMillis(normal, 8_000L))
    }

    @Test fun firstAlarmAndConsecutiveAlarmsDoNotWait() {
        assertEquals(0L, alarmDelayMillis(null, 5_000L))
        assertEquals(0L, alarmDelayMillis(ReminderAlert(ReminderChannel.ALARM, 5_000L), 5_001L))
    }

    @Test fun versionTwoMigratesAndAlarmChangesRearmEvenAtTheSameTime() {
        val file = File(folder.root, "book")
        val bytes = java.io.ByteArrayOutputStream()
        java.io.DataOutputStream(bytes).use { out ->
            out.writeInt(2)
            out.writeBoolean(true)
            out.writeBoolean(true)
            out.writeInt(1)
            listOf(item.key, item.at, item.title, item.body, item.link).forEach(out::writeUTF)
            out.writeInt(0)
            out.writeInt(1)
            out.writeUTF("ticket")
            out.writeUTF(item.link)
            out.writeLong(before)
            out.writeInt(0)
            out.writeUTF("")
        }
        file.outputStream().use {
            java.io.DataOutputStream(it).writeLong(java.util.zip.CRC32().apply { update(bytes.toByteArray()) }.value)
            bytes.writeTo(it)
        }
        val old = ReminderBook.read(file)
        assertTrue(old.showTitle)
        assertEquals(item, old.ready(item.key, time, utc))
        assertTrue(old.open("ticket", before))
        val alarm = item.copy(alarm = true)
        val changes = old.sync(listOf(alarm), true, before, utc, precise = true)
        assertEquals(setOf(item.key), changes.cancel)
        assertEquals(mapOf(item.key to time), changes.schedule)
        assertEquals(setOf(item.key), changes.alarmKeys)
        old.save(file)
        val restored = ReminderBook.read(file)
        assertEquals(alarm, restored.ready(item.key, time, utc))
        assertEquals(changes.schedule, restored.rebuild(before, utc, true).schedule)
        assertEquals(changes.alarmKeys, restored.rebuild(before, utc, true).alarmKeys)
        assertTrue(restored.sync(listOf(alarm), true, before, utc, true).schedule.isEmpty())
        assertEquals(changes.alarmKeys, restored.sync(listOf(alarm), true, before, utc, false).alarmKeys)
        assertEquals(changes.alarmKeys, restored.sync(listOf(alarm), true, before, utc, true).alarmKeys)
        val off = restored.sync(listOf(item), true, before, utc, true)
        assertEquals(changes.cancel, off.cancel)
        assertEquals(changes.schedule, off.schedule)
        assertTrue(off.alarmKeys.isEmpty())
    }

    @Test fun onlyAnUnattendedTimeoutLeavesOneClickableSilentReminder() {
        val alarm = item.copy(alarm = true)
        book.sync(listOf(alarm), false, before, utc)
        val ticket = book.posted(alarm, time, ringingSince = 1000L)
        book.sync(emptyList(), false, time, utc)
        val file = File(folder.root, "book")
        book.save(file)
        val swipe = ReminderBook.read(file)
        assertNull(swipe.deleted(item.key, 300_999))
        assertNull(swipe.deleted(item.key, 301_000))
        val ack = ReminderBook.read(file)
        ack.dismiss(item.key)
        assertNull(ack.deleted(item.key, 301_000))
        val opened = ReminderBook.read(file)
        assertTrue(opened.open(ticket, time))
        assertNull(opened.deleted(item.key, 301_000))
        val resumed = ReminderBook.read(file)
        assertEquals(setOf(item.key), resumed.stopRinging())
        assertNull(resumed.deleted(item.key, 301_000))
        assertTrue(resumed.open(ticket, time))
        val timeout = ReminderBook.read(file)
        val quiet = requireNotNull(timeout.deleted(item.key, 301_000))
        assertEquals(item.title, quiet.title)
        assertNull(timeout.deleted(item.key, 301_001))
        assertTrue(timeout.open(quiet.ticket, time + 300_000))
        assertFalse(timeout.open(quiet.ticket, time + 300_000))
        assertEquals(item.link, timeout.takeOpened())
    }

    @Test fun resumeCancelsOnlyRingingAlarmsAndKeepsNormalClicks() {
        val first = item.copy(key = "first", alarm = true)
        val second = item.copy(key = "second", alarm = true)
        val fallback = item.copy(key = "fallback", alarm = true)
        book.sync(listOf(first, second, fallback, item), true, before, utc)
        book.posted(first, time, ringingSince = 1000L)
        book.posted(second, time, ringingSince = 2000L)
        val ordinary = book.posted(item, time)
        val blocked = book.posted(fallback, time)
        assertEquals(setOf(first.key, second.key), book.stopRinging())
        assertTrue(book.stopRinging().isEmpty())
        assertTrue(book.open(ordinary, time))
        assertTrue(book.open(blocked, time))
    }

    @Test fun alarmChannelFallsBackToOrdinaryWhenBlocked() {
        assertEquals(ReminderChannel.ALARM, reminderChannel(true, true, true))
        assertEquals(ReminderChannel.ALARM, reminderChannel(true, false, true))
        assertEquals(ReminderChannel.NORMAL, reminderChannel(true, true, false))
        assertEquals(ReminderChannel.NORMAL, reminderChannel(false, true, true))
        assertNull(reminderChannel(false, false, true))
        assertNull(reminderChannel(true, false, false))
    }

    @Test fun replaceDiffersByKeyAndTime() {
        val old = item.copy(key = "old")
        val new = item.copy(key = "new")
        val first = book.sync(listOf(item, old), false, before, utc)
        assertEquals(mapOf(item.key to time, old.key to time), first.schedule)
        assertTrue(first.cancel.isEmpty())
        val edit = item.copy(title = "修改", body = "新内容", link = "aiolist://todo/2")
        val next = book.sync(listOf(edit, new), true, before, utc)
        assertEquals(setOf(old.key), next.cancel)
        assertEquals(mapOf(new.key to time), next.schedule)
        assertEquals(edit, book.ready(item.key, time, utc))
        assertTrue(book.showTitle)
        val moved = book.sync(listOf(edit.copy(at = "2026-12-30T08:01"), new), true, before, utc)
        assertEquals(setOf(item.key), moved.cancel)
        assertEquals(mapOf(item.key to time + 60_000), moved.schedule)
        assertNull(book.ready(item.key, time, utc))
        assertNull(book.ready(old.key, time, utc))
    }

    @Test fun restartAndTimeZoneChangeRearmLocalTimes() {
        book.sync(listOf(item), false, before, utc)
        assertEquals(mapOf(item.key to time), book.rebuild(before, utc).schedule)
        val west = ZoneId.of("America/New_York")
        assertEquals(mapOf(item.key to time + 5 * 3_600_000), book.rebuild(before, west).schedule)
        assertTrue(book.rebuild(time + 61_000, utc, precise = true).schedule.isEmpty())
        assertEquals(listOf(item.title), book.takeMissed(time + 61_000))
    }

    @Test fun deliverySurvivesRestartClockRollbackAndPlanReplacement() {
        book.sync(listOf(item), false, before, utc)
        assertEquals(item, book.ready(item.key, time, utc))
        val ticket = book.posted(item, time)
        val file = File(folder.root, "book")
        book.save(file)
        val restored = ReminderBook.read(file)
        assertNull(restored.ready(item.key, time, utc))
        assertTrue(restored.rebuild(before, utc).schedule.isEmpty())
        assertTrue(restored.sync(listOf(item), false, before, utc).schedule.isEmpty())
        assertTrue(restored.collect(time + 61_000, utc, precise = true).isEmpty())
        assertTrue(restored.takeMissed(time + 61_000).isEmpty())
        assertTrue(restored.open(ticket, time))
        assertEquals(item.link, restored.takeOpened())
    }

    @Test fun onlySingleUseLocalTicketsResolveAfterSync() {
        book.sync(listOf(item), false, before, utc)
        assertFalse(book.open(item.key, time))
        val ticket = book.posted(item, time)
        book.sync(emptyList(), false, time, utc)
        for (bad in listOf("", item.key, item.link, "forged", ticket + "1")) {
            assertFalse(book.open(bad, time))
        }
        assertNull(book.takeOpened())
        assertTrue(book.open(ticket, time))
        assertFalse(book.open(ticket, time))
        assertEquals(item.link, book.takeOpened())
        assertNull(book.takeOpened())
    }

    @Test fun invalidKeysLinksAndDuplicatesDoNotReplacePlan() {
        book.sync(listOf(item), false, before, utc)
        for (bad in listOf(item.copy(key = ""), item.copy(key = " "), item.copy(key = "x\n"),
            item.copy(link = "https://example.com"), item.copy(link = "aiolist:evil"),
            item.copy(link = "aiolist://"), item.copy(link = "aiolist://todo/1\n"))) {
            assertThrows(IllegalArgumentException::class.java) { book.sync(listOf(bad), true, before, utc) }
        }
        assertThrows(IllegalArgumentException::class.java) { book.sync(listOf(item, item), true, before, utc) }
        assertEquals(item, book.ready(item.key, time, utc))
    }

    @Test fun graceSurvivesSyncEvenWhenCoreOmitsTheJustDueItem() {
        book.sync(listOf(item), false, before, utc)
        assertTrue(book.sync(emptyList(), false, time + 60_000, utc, precise = true).cancel.isEmpty())
        assertEquals(item, book.ready(item.key, time + 60_000, utc))
        assertTrue(book.takeMissed(time + 60_000).isEmpty())
        assertEquals(setOf(item.key), book.collect(time + 60_001, utc))
        assertNull(book.ready(item.key, time + 60_001, utc))
        assertEquals(listOf(item.title), book.takeMissed(time + 60_001))
        assertTrue(book.takeMissed(time + 60_001).isEmpty())
    }

    @Test fun replacementCollectsBeforeDroppingAndExpiresAtOneDay() {
        for (age in listOf(60_001L, 86_400_000L, 86_400_001L)) {
            val plan = ReminderBook()
            plan.sync(listOf(item), false, before, utc)
            assertEquals(setOf(item.key), plan.sync(emptyList(), false, time + age, utc, precise = true).cancel)
            val missed = plan.takeMissed(time + age)
            assertEquals(if (age <= 86_400_000) listOf(item.title) else emptyList(), missed)
            assertTrue(plan.takeMissed(time + age).isEmpty())
        }
        book.sync(listOf(item), false, before, utc)
        book.collect(time + 61_000, utc, precise = true)
        assertTrue(book.takeMissed(time + 86_400_001).isEmpty())
    }

    @Test fun atomicRoundTripAndCorruption() {
        val file = File(folder.root, "book")
        assertEquals(0, ReminderBook.read(file).size)
        book.sync(listOf(item), true, before, utc)
        book.save(file)
        val read = ReminderBook.read(file)
        assertTrue(read.showTitle)
        assertEquals(item, read.ready(item.key, time, utc))
        read.collect(time + 61_000, utc, precise = true)
        read.save(file)
        assertEquals(listOf(item.title), ReminderBook.read(file).takeMissed(time + 61_000))
        val bytes = file.readBytes()
        for (bad in listOf(byteArrayOf(), bytes.copyOf(bytes.size - 1), "garbage".toByteArray())) {
            file.writeBytes(bad)
            val empty = ReminderBook.read(file)
            assertEquals(0, empty.size)
            assertTrue(empty.takeMissed(time).isEmpty())
            assertNull(empty.takeOpened())
        }
    }

    @Test fun revokingExactAlarmsRearmsUnchangedTimersOnce() {
        book.sync(listOf(item), false, before, utc, precise = true)
        val file = File(folder.root, "book")
        book.save(file)
        val restored = ReminderBook.read(file)
        val changes = restored.sync(listOf(item), false, before, utc, precise = false)
        assertEquals(mapOf(item.key to time), changes.schedule)
        assertTrue(restored.sync(listOf(item), false, before, utc, precise = false).schedule.isEmpty())
    }

    @Test fun lateBroadcastCannotResurrectAMissedOrExpiredItem() {
        book.sync(listOf(item), false, before, utc)
        assertNull(book.ready(item.key, time - 1, utc))
        assertEquals(item, book.ready(item.key, time + 86_400_000, utc))
        assertNull(book.ready(item.key, time + 86_400_001, utc))
        book.collect(time + 60_001, utc, precise = true)
        assertNull(book.ready(item.key, time + 60_001, utc))
        assertEquals(listOf(item.title), book.takeMissed(time + 60_001))
    }

    @Test fun permissionChangesDoNotReplaceAnAlreadyDueTimerDuringSync() {
        book.sync(listOf(item), false, before, utc, precise = true)
        val changes = book.sync(emptyList(), false, time + 300_000, utc, precise = false)
        assertTrue(changes.cancel.isEmpty() && changes.schedule.isEmpty())
        assertEquals(item, book.ready(item.key, time + 300_000, utc))
        assertTrue(book.collect(time + 300_000, utc, precise = false).isEmpty())
        assertEquals(setOf(item.key), book.collect(time + 300_000, utc, precise = true))
    }

    @Test fun versionOneIsIgnoredEvenWithAValidChecksum() {
        val file = File(folder.root, "book")
        book.sync(listOf(item), true, before, utc)
        book.save(file)
        val bytes = file.readBytes()
        val buffer = java.nio.ByteBuffer.wrap(bytes)
        assertEquals(3, buffer.getInt(8))
        buffer.putInt(8, 1)
        buffer.putLong(0, java.util.zip.CRC32().apply { update(bytes, 8, bytes.size - 8) }.value)
        file.writeBytes(bytes)
        assertEquals(0, ReminderBook.read(file).size)
    }

    @Test fun finishedAndTicketsExpireOnlyAfterSevenDays() {
        val file = File(folder.root, "book")
        book.sync(listOf(item), false, before, utc)
        val ticket = book.posted(item, time)
        book.save(file)
        val limit = time + 7 * 86_400_000L
        val future = item.copy(at = "2027-01-07T08:00")
        assertTrue(ReminderBook.read(file).open(ticket, limit))
        val restored = ReminderBook.read(file)
        assertTrue(restored.sync(listOf(future), false, limit, utc).schedule.isEmpty())
        assertTrue(item.key in restored.sync(listOf(future), false, limit + 1, utc).schedule)
        assertFalse(restored.open(ticket, limit + 1))
        assertFalse(ReminderBook.read(file).open(ticket, limit + 1))
    }

    @Test fun inexactBroadcastFiveMinutesLateStillFires() {
        book.sync(listOf(item), false, before, utc, precise = false)
        assertEquals(item, book.ready(item.key, time + 300_000, utc))
    }

    @Test fun openingAppBeforeInexactBroadcastLeavesItPending() {
        book.sync(listOf(item), false, before, utc, precise = false)
        for (now in listOf(time + 300_000, time + 900_000)) {
            assertTrue(book.collect(now, utc).isEmpty())
            assertTrue(book.takeMissed(now).isEmpty())
            val changes = book.sync(emptyList(), false, now, utc, precise = false)
            assertTrue(changes.cancel.isEmpty() && changes.schedule.isEmpty())
            assertEquals(item, book.ready(item.key, now, utc))
        }
        assertEquals(setOf(item.key), book.collect(time + 900_001, utc))
        assertEquals(listOf(item.title), book.takeMissed(time + 900_001))
    }

    @Test fun strictLocalMinutesAndDstGap() {
        val ny = ZoneId.of("America/New_York")
        assertEquals(Instant.parse("2026-03-08T07:30:00Z").toEpochMilli(),
            reminderMillis("2026-03-08T02:30", ny))
        for (bad in listOf("2026-02-29T08:00", "2026-12-30T24:00", "2026-12-30T08:00:00",
            "2026-12-30T08:00Z", "2026-12-30 08:00")) {
            assertThrows(Exception::class.java) { reminderMillis(bad, utc) }
        }
    }
}
