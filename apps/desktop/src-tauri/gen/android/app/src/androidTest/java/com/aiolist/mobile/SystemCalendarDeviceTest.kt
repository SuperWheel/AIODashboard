package com.aiolist.mobile

import android.Manifest.permission
import android.content.ContentUris
import android.content.ContentValues
import android.content.pm.PackageManager
import android.provider.CalendarContract
import android.provider.CalendarContract.Attendees
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SystemCalendarDeviceTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val resolver = app.contentResolver
    private val writer = SystemCalendarWriter(resolver, app.packageName)
    private val account = "test-${UUID.randomUUID()}@example.invalid"
    private val type = CalendarContract.ACCOUNT_TYPE_LOCAL
    private val name = "AIOlist-${UUID.randomUUID()}"
    private val marker = "aiolist://system/${UUID.randomUUID()}?item=test"
    private val day = 86_400_000L
    private val start = (System.currentTimeMillis() / day + 3) * day + 36_000_000L
    private val end = start + 1_800_000L
    private lateinit var id: String

    private fun calendar() = JSONObject().put("calendar_id", id).put("calendar_name", name)
        .put("account_type", type).put("account_name", account)

    private fun args(event: String, proof: JSONObject = JSONObject().put("marker", marker)) =
        JSONObject().put("guard", calendar().put("event_id", event).put("proof", proof))

    private fun entry(title: String, repeat: Boolean = false) = JSONObject().put("title", title)
        .put("location", "test").put("begin", start).put("all_day", false).put("timezone", "UTC")
        .apply {
            if (repeat) put("rrule", "FREQ=DAILY;COUNT=6").put("duration", "PT1800S")
            else put("end", end)
        }

    private fun read(vararg ids: String) = writer.entries(JSONObject().put("calendar", calendar())
        .put("ids", JSONArray(ids.toList())))

    private fun marked() = writer.marked(JSONObject().put("calendar_id", id)).getJSONArray("entries")

    private fun checkGuests(block: () -> Unit) {
        val failure = assertThrows(CalendarRejected::class.java) { block() }
        assertEquals("calendar_guests", failure.code)
    }

    private fun occurrences(): List<Pair<String, Long>> {
        val rows = SystemCalendar(resolver).instances(JSONObject().put("from_ms", start - 1)
            .put("to_ms", start + 6 * day - 1).put("calendars", JSONArray().put(id))).getJSONArray("instances")
        return (0 until rows.length()).map {
            val row = rows.getJSONObject(it)
            row.getString("event_id") to row.getLong("begin")
        }
    }

    private fun localExceptions() {
        val series = ContentUris.parseId(checkNotNull(resolver.insert(Events.CONTENT_URI, ContentValues().apply {
            put(Events.CALENDAR_ID, id.toLong())
            put(Events.TITLE, "例会")
            put(Events.DTSTART, start)
            put(Events.DURATION, "P1800S")
            put(Events.RRULE, "FREQ=DAILY;COUNT=6")
            put(Events.EVENT_TIMEZONE, "UTC")
        }))).toString()
        fun seen(event: String, offset: Long) = args(event, JSONObject().put("seen",
            JSONObject().put("title", "例会").put("begin", start + offset).put("end", end + offset)))
        fun once(offset: Long) = seen(series, 0).put("original_begin", start + offset).apply {
            getJSONObject("guard").put("guests_confirmed", true)
        }
        assertEquals(2, writer.setReminders(seen(series, 0)
            .put("add", JSONArray(listOf(5, 30))).put("remove", JSONArray())).getInt("rows"))
        checkNotNull(resolver.insert(Attendees.CONTENT_URI, ContentValues().apply {
            put(Attendees.EVENT_ID, series.toLong())
            put(Attendees.ATTENDEE_NAME, "小明")
            put(Attendees.ATTENDEE_EMAIL, "guest@example.invalid")
            put(Attendees.ATTENDEE_RELATIONSHIP, Attendees.RELATIONSHIP_ATTENDEE)
            put(Attendees.ATTENDEE_TYPE, Attendees.TYPE_REQUIRED)
            put(Attendees.ATTENDEE_STATUS, Attendees.ATTENDEE_STATUS_ACCEPTED)
        }))
        fun remaining(vararg days: Int) = days.map { series to start + it * day }
        assertEquals(remaining(0, 1, 2, 3, 4, 5), occurrences())
        checkGuests { writer.occurrence(seen(series, 0).put("original_begin", start + day)) }
        assertEquals(0, writer.occurrence(once(day + 1)).getInt("rows"))
        assertTrue(read(series).getJSONArray("entries").getJSONObject(0).isNull("exdate"))

        val child = writer.occurrence(once(day)).getString("event_id")
        val single = read(child).getJSONArray("entries").getJSONObject(0)
        for (key in listOf("original_id", "original_begin", "marker", "rrule", "rdate", "duration")) {
            assertTrue(key, single.isNull(key))
        }
        assertEquals("例会", single.getString("title"))
        assertEquals(start + day, single.getLong("begin"))
        assertEquals(end + day, single.getLong("end"))
        assertTrue(single.getBoolean("has_guests"))
        val alerts = single.getJSONArray("reminders")
        assertEquals(listOf(5, 30), (0 until alerts.length()).map { alerts.getJSONObject(it).getInt("minutes") }.sorted())
        assertEquals(0, writer.occurrence(once(day)).getInt("rows"))
        assertEquals(remaining(0) + (child to start + day) + remaining(2, 3, 4, 5), occurrences())

        assertEquals(1, writer.deleteOnce(once(2 * day)).getInt("rows"))
        assertEquals(0, writer.deleteOnce(once(2 * day)).getInt("rows"))
        assertEquals(remaining(0) + (child to start + day) + remaining(3, 4, 5), occurrences())
        assertEquals(2, read(series).getInt("live_count"))
        for ((event, offset) in listOf(series to 0L, child to day)) {
            val remove = seen(event, offset)
            remove.getJSONObject("guard").put("guests_confirmed", true)
            assertEquals(1, writer.remove(remove).getInt("rows"))
        }
    }

    @Test fun localCalendarRoundTrip() {
        for (p in listOf(permission.READ_CALENDAR, permission.WRITE_CALENDAR)) {
            assertEquals(PackageManager.PERMISSION_GRANTED, app.checkSelfPermission(p))
        }
        val local = Calendars.CONTENT_URI.buildUpon()
            .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
            .appendQueryParameter(Calendars.ACCOUNT_NAME, account)
            .appendQueryParameter(Calendars.ACCOUNT_TYPE, type).build()
        val created = checkNotNull(resolver.insert(local, ContentValues().apply {
            put(Calendars.ACCOUNT_NAME, account)
            put(Calendars.ACCOUNT_TYPE, type)
            put(Calendars.OWNER_ACCOUNT, account)
            put(Calendars.NAME, name)
            put(Calendars.CALENDAR_DISPLAY_NAME, name)
            put(Calendars.CALENDAR_COLOR, 0xff306090.toInt())
            put(Calendars.CALENDAR_ACCESS_LEVEL, Calendars.CAL_ACCESS_OWNER)
            put(Calendars.CALENDAR_TIME_ZONE, "UTC")
            put(Calendars.VISIBLE, 1)
            put(Calendars.SYNC_EVENTS, 1)
        }))
        id = ContentUris.parseId(created).toString()
        try {
            val insert = JSONObject().put("calendar", calendar()).put("marker", marker)
                .put("entry", entry("single"))
            val event = writer.create(insert).getString("event_id")
            assertEquals(event, writer.create(insert).getString("event_id"))
            val otherAccount = calendar().put("account_name", "other")
            val mismatch = writer.entries(JSONObject().put("calendar", otherAccount)
                .put("ids", JSONArray().put(event)))
            assertFalse(mismatch.getBoolean("calendar"))
            assertEquals(0, mismatch.getJSONArray("entries").length())
            assertEquals(1, read(event).getInt("live_count"))
            val rows = marked()
            assertEquals(1, rows.length())
            assertEquals(marker, rows.getJSONObject(0).getString("marker"))
            assertEquals(event, rows.getJSONObject(0).getString("event_id"))
            val wrong = args(event, JSONObject().put("marker", marker + "x"))
            assertEquals(0, writer.edit(wrong.put("entry", entry("bad"))).getInt("rows"))
            assertEquals(0, writer.remove(wrong).getInt("rows"))
            assertEquals("single", marked().getJSONObject(0).getString("title"))

            fun edit(repeat: Boolean) {
                assertEquals(1, writer.edit(args(event).put("entry", entry("edited", repeat))).getInt("rows"))
                val changed = read(event).getJSONArray("entries").getJSONObject(0)
                assertEquals("edited", changed.getString("title"))
                assertEquals(repeat, changed.isNull("end"))
                assertEquals(!repeat, changed.isNull("duration"))
                assertEquals(!repeat, changed.isNull("rrule"))
            }
            edit(true)
            edit(false)
            edit(true)
            val reminders = args(event).put("add", JSONArray(listOf(-540, 30))).put("remove", JSONArray())
            assertEquals(2, writer.setReminders(reminders).getInt("rows"))
            assertThrows(IllegalArgumentException::class.java) {
                writer.setReminders(args(event).put("add", JSONArray().put(-1)).put("remove", JSONArray()))
            }
            val alarms = marked().getJSONObject(0).getJSONArray("reminders")
            assertEquals(2, alarms.length())
            assertEquals(setOf(-540, 30), (0..1).map {
                assertTrue(alarms.getJSONObject(it).getBoolean("alert"))
                alarms.getJSONObject(it).getInt("minutes")
            }.toSet())

            // 有同步编号的系列仍由提供方维护例外和主条目的关系。
            val synced = Events.CONTENT_URI.buildUpon()
                .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(Calendars.ACCOUNT_NAME, account)
                .appendQueryParameter(Calendars.ACCOUNT_TYPE, type).build()
            assertEquals(1, resolver.update(synced, ContentValues().apply {
                put(Events._SYNC_ID, UUID.randomUUID().toString())
            }, "${Events._ID}=?", arrayOf(event)))
            val once = args(event).put("original_begin", start + day)
            val child = writer.occurrence(once).getString("event_id")
            assertEquals(child, writer.occurrence(once).getString("event_id"))
            val exception = read(child).getJSONArray("entries").getJSONObject(0)
            assertEquals(event, exception.getString("original_id"))
            assertEquals(start + day, exception.getLong("begin"))
            assertEquals(end + day, exception.getLong("end"))
            assertEquals("edited", exception.getString("title"))
            val copies = exception.getJSONArray("reminders")
            assertEquals(2, copies.length())
            fun removeReminder(reminder: String) = writer.setReminders(args(child)
                .put("add", JSONArray()).put("remove", JSONArray().put(reminder))).getInt("rows")
            assertEquals(0, removeReminder(alarms.getJSONObject(0).getString("id")))
            assertEquals(1, removeReminder(copies.getJSONObject(0).getString("id")))
            assertEquals(1, read(child).getJSONArray("entries").getJSONObject(0).getJSONArray("reminders").length())
            assertEquals(2, read(event).getJSONArray("entries").getJSONObject(0).getJSONArray("reminders").length())

            val cancel = args(event).put("original_begin", start + 2 * day)
            assertEquals(1, writer.deleteOnce(cancel).getInt("rows"))
            val all = marked()
            assertEquals(3, all.length())
            val deleted = (0 until all.length()).map { all.getJSONObject(it) }.single { it.getBoolean("cancelled") }
            assertEquals(start + 2 * day, deleted.getLong("original_begin"))
            assertEquals(listOf(event to start, child to start + day, event to start + 3 * day,
                event to start + 4 * day, event to start + 5 * day), occurrences())
            assertEquals(1, writer.remove(args(event)).getInt("rows"))
            assertEquals(0, marked().length())
            localExceptions()

            // 本地未标记的日程用于验证带参与人的不改不删，没有参与人的可以删。
            val uri = checkNotNull(resolver.insert(Events.CONTENT_URI, ContentValues().apply {
                put(Events.CALENDAR_ID, id.toLong())
                put(Events.TITLE, "guest")
                put(Events.DTSTART, start)
                put(Events.DTEND, end)
                put(Events.EVENT_TIMEZONE, "UTC")
            }))
            val original = ContentUris.parseId(uri).toString()
            checkNotNull(resolver.insert(Attendees.CONTENT_URI, ContentValues().apply {
                put(Attendees.EVENT_ID, original.toLong())
                put(Attendees.ATTENDEE_EMAIL, "guest@example.invalid")
                put(Attendees.ATTENDEE_RELATIONSHIP, Attendees.RELATIONSHIP_ATTENDEE)
                put(Attendees.ATTENDEE_TYPE, Attendees.TYPE_REQUIRED)
                put(Attendees.ATTENDEE_STATUS, Attendees.ATTENDEE_STATUS_ACCEPTED)
            }))
            fun seen(title: String) = args(original, JSONObject().put("seen",
                JSONObject().put("title", title).put("begin", start).put("end", end)))
            assertTrue(read(original).getJSONArray("entries").getJSONObject(0).getBoolean("has_guests"))
            checkGuests { writer.edit(seen("guest").put("entry", entry("other"))) }
            checkGuests { writer.setReminders(seen("guest").put("remove", JSONArray()).put("add", JSONArray().put(1))) }
            checkGuests { writer.occurrence(seen("guest").put("original_begin", start)) }
            checkGuests { writer.remove(seen("guest")) }
            assertEquals(1, read(original).getInt("live_count"))
            resolver.delete(Attendees.CONTENT_URI, "${Attendees.EVENT_ID}=?", arrayOf(original))
            assertEquals(0, writer.remove(seen("changed")).getInt("rows"))
            assertEquals(1, writer.remove(seen("guest")).getInt("rows"))
            assertEquals(0, read(original).getInt("live_count"))
        } finally {
            assertEquals(1, resolver.delete(local, "${Calendars._ID}=? AND ${Calendars.NAME}=?",
                arrayOf(id, name)))
        }
    }
}
