package com.aiolist.mobile

import android.content.ContentProviderOperation as Operation
import android.content.ContentProviderResult
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.OperationApplicationException
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import android.provider.CalendarContract.Attendees
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.ExtendedProperties as Properties
import android.provider.CalendarContract.Instances
import android.provider.CalendarContract.Reminders as Alerts
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject

private const val EVENT_BATCH_SIZE = 400

internal class CalendarRejected(val code: String) : Exception(code)

internal class SystemCalendarWriter(private val resolver: ContentResolver, private val app: String) {
    private val alarmSupported = supportsAlarm(Build.MANUFACTURER, Build.BRAND)
    private class Book(
        val key: CalendarKey, val owner: String?, val name: String?, val dingtalk: Boolean,
        val writable: Boolean
    )
    private class Event(
        val identity: EventIdentity, val host: String?, val deleted: Boolean, val cancelled: Boolean,
        val original: String?, val rule: String?, val extended: Boolean, val fields: JSONObject,
        val syncId: String?
    )
    private class Property(val id: String, val raw: String?)
    private class Target(val book: Book, val event: Event, val proof: Evidence)

    private fun JSONObject.text(key: String) = get(key) as String
    private fun JSONObject.optional(key: String) = if (isNull(key)) null else text(key)
    private fun JSONObject.id(key: String) = calendarId(text(key)).toString()
    private fun JSONObject.key() = CalendarKey(id(if (has("calendar_id")) "calendar_id" else "id"),
        text("account_type"), text("account_name"), text(if (has("calendar_name")) "calendar_name" else "name"))

    private fun JSONObject.guard(): EventGuard = getJSONObject("guard").run {
        val proof = getJSONObject("proof")
        require(proof.length() == 1)
        val evidence = if (proof.has("marker")) Evidence.Marker(proof.text("marker"))
            else proof.getJSONObject("seen").run {
                Evidence.Seen(text("title"), getLong("begin"), getLong("end"))
            }
        EventGuard(id("event_id"), key(), evidence, guestsConfirmed = opt("guests_confirmed") == true)
    }

    private fun JSONObject.values(update: Boolean): ContentValues {
        val entry = getJSONObject("entry").run {
            EventWrite(text("title"), optional("location"), getLong("begin"),
                if (isNull("end")) null else getLong("end"), optional("duration"),
                get("all_day") as Boolean, text("timezone"), optional("rrule"))
        }
        return entry.columns(update).contentValues()
    }

    private fun Map<String, Any?>.contentValues() = ContentValues().apply {
        for ((key, value) in this@contentValues) when (value) {
            null -> putNull(key)
            is Long -> put(key, value)
            is Int -> put(key, value)
            is String -> put(key, value)
            else -> error("calendar_unavailable")
        }
    }

    private fun rows(n: Int) = JSObject().put("rows", n)
    private fun created(id: String) = JSObject().put("event_id", id)
    private fun inserted(uri: Uri?) = calendarId(checkNotNull(uri?.lastPathSegment)).toString()

    private fun query(uri: Uri, columns: Array<String>, where: String, vararg args: String) =
        checkNotNull(resolver.query(uri, columns, where, args, null))

    private fun book(id: String): Book? {
        val columns = arrayOf(Calendars._ID, Calendars.ACCOUNT_TYPE, Calendars.ACCOUNT_NAME,
            Calendars.CALENDAR_DISPLAY_NAME, Calendars.OWNER_ACCOUNT, Calendars.CALENDAR_ACCESS_LEVEL,
            Calendars.NAME)
        query(Calendars.CONTENT_URI, columns, "${Calendars._ID}=?", id).use { c ->
            if (!c.moveToFirst()) return null
            val key = CalendarKey(c.getString(0), c.getString(1).orEmpty(), c.getString(2).orEmpty(),
                c.getString(3).orEmpty())
            val owner = c.getString(4)
            val name = c.getString(6)
            val dingtalk = isDingtalkCalendar(key.type, key.name, name, owner, key.account)
            return Book(key, owner, name, dingtalk,
                !dingtalk && c.getInt(5) >= Calendars.CAL_ACCESS_CONTRIBUTOR)
        }
    }

    private val eventColumns = arrayOf(Events._ID, Events.CALENDAR_ID, Events.CUSTOM_APP_PACKAGE,
        Events.CUSTOM_APP_URI, Events.TITLE, Events.DTSTART, Events.DTEND, Events.DURATION,
        Events.ORGANIZER, Events.DELETED, Events.STATUS, Events.ORIGINAL_ID, Events.RRULE,
        Events.HAS_EXTENDED_PROPERTIES, Events.EVENT_LOCATION, Events.ALL_DAY, Events.EVENT_TIMEZONE,
        Events.RDATE, Events.EXDATE, Events.EXRULE, Events.ORIGINAL_INSTANCE_TIME, Events._SYNC_ID)

    private fun Cursor.event(): Event {
        val identity = EventIdentity(getString(0), getString(1), getString(2), getString(3),
            getString(4), getLong(5), if (isNull(6)) null else getLong(6), getString(7))
        val fields = JSONObject().put("event_id", identity.id).put("calendar_id", identity.calendarId)
            .put("title", identity.title.orEmpty()).put("begin", identity.begin)
            .put("end", identity.end ?: JSONObject.NULL).put("duration", identity.duration ?: JSONObject.NULL)
            .put("marker", identity.marker(app) ?: JSONObject.NULL)
            .put("location", getString(14)?.ifEmpty { null } ?: JSONObject.NULL)
            .put("all_day", getInt(15) != 0).put("timezone", getString(16).orEmpty())
            .put("rdate", getString(17) ?: JSONObject.NULL).put("exdate", getString(18) ?: JSONObject.NULL)
            .put("exrule", getString(19) ?: JSONObject.NULL)
            .put("original_begin", if (isNull(20)) JSONObject.NULL else getLong(20))
        return Event(identity, getString(8), getInt(9) != 0, getInt(10) == Events.STATUS_CANCELED,
            getString(11), getString(12), getInt(13) != 0, fields, getString(21))
    }

    private fun events(calendar: String, where: String, vararg args: String): List<Event> = buildList {
        query(Events.CONTENT_URI, eventColumns, "${Events.CALENDAR_ID}=? AND ($where)", calendar, *args).use { c ->
            while (c.moveToNext()) add(c.event())
        }
    }

    private fun eventFilter(column: String, ids: List<String>): String {
        require(ids.size in 1..EVENT_BATCH_SIZE)
        return "$column IN (${ids.joinToString(",") { "?" }})"
    }

    private fun guests(book: Book, events: List<Event>): Set<String> = buildSet {
        val byId = events.associateBy { it.identity.id }
        val ids = byId.keys.toList()
        val columns = arrayOf(Attendees.EVENT_ID, Attendees.ATTENDEE_EMAIL, Attendees.ATTENDEE_RELATIONSHIP)
        query(Attendees.CONTENT_URI, columns, eventFilter(Attendees.EVENT_ID, ids), *ids.toTypedArray()).use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                if (isGuest(c.getString(1), c.getInt(2) == Attendees.RELATIONSHIP_ORGANIZER,
                        book.owner, byId.getValue(id).host)) add(id)
            }
        }
    }

    private fun reminders(ids: List<String>): Map<String, JSONArray> = buildMap {
        val columns = arrayOf(Alerts.EVENT_ID, Alerts._ID, Alerts.MINUTES, Alerts.METHOD)
        query(Alerts.CONTENT_URI, columns, eventFilter(Alerts.EVENT_ID, ids), *ids.toTypedArray()).use { c ->
            while (c.moveToNext()) {
                getOrPut(c.getString(0)) { JSONArray() }.put(JSONObject()
                    .put("id", c.getString(1)).put("minutes", c.getLong(2))
                    .put("alert", c.getInt(3) == Alerts.METHOD_ALERT))
            }
        }
    }

    private fun properties(ids: List<String>): Map<String, Property> = buildMap {
        if (ids.isEmpty()) return@buildMap
        val columns = arrayOf(Properties.EVENT_ID, Properties._ID, Properties.VALUE)
        val where = eventFilter(Properties.EVENT_ID, ids) + " AND ${Properties.NAME}=?"
        query(Properties.CONTENT_URI, columns, where, *ids.toTypedArray(), "agenda_info").use { c ->
            while (c.moveToNext()) {
                check(put(c.getString(0), Property(c.getString(1), c.getString(2))) == null)
            }
        }
    }

    private fun property(id: String) = properties(listOf(id))[id]

    private fun alarm(event: Event, lookup: (String) -> Property? = ::property): Boolean? =
        if (!alarmSupported) null else event.extended && lookup(event.identity.id)?.raw?.let(::agendaInfo)?.on == true

    private fun entry(event: Event, guests: Boolean, reminders: JSONArray, alarm: Boolean?) = event.fields
        .put("deleted", event.deleted).put("cancelled", event.cancelled)
        .put("original_id", event.original ?: JSONObject.NULL).put("rrule", event.rule ?: JSONObject.NULL)
        .put("has_guests", guests).put("reminders", reminders)
        .put("alarm", alarm ?: JSONObject.NULL)

    private fun JSONArray.addEntries(book: Book, events: List<Event>) {
        for (chunk in events.chunked(EVENT_BATCH_SIZE)) {
            val guests = guests(book, chunk)
            val reminders = reminders(chunk.map { it.identity.id })
            val alarms = if (alarmSupported) {
                properties(chunk.filter { it.extended }.map { it.identity.id })
            } else emptyMap()
            for (event in chunk) {
                val id = event.identity.id
                put(entry(event, id in guests, reminders[id] ?: JSONArray(), alarm(event, alarms::get)))
            }
        }
    }

    fun entries(args: JSONObject): JSObject {
        val ref = args.optJSONObject("calendar") ?: args
        val id = ref.id(if (ref.has("calendar_id")) "calendar_id" else "id")
        val book = book(id)
        val result = JSONArray()
        val output = JSObject().put("entries", result)
        if (book == null || book.key.id != id ||
            (ref.has("account_type") && book.key.type != ref.text("account_type")) ||
            (ref.has("account_name") && book.key.account != ref.text("account_name")) ||
            (ref.has("calendar_name") && book.key.name != ref.text("calendar_name")) ||
            (ref.has("name") && book.key.name != ref.text("name"))) {
            return output.put("calendar", false).put("live_count", 0)
        }
        val count = query(Events.CONTENT_URI, arrayOf(Events._ID),
            "${Events.CALENDAR_ID}=? AND ${Events.DELETED}=0", id).use { it.count }
        val input = args.getJSONArray("ids")
        val ids = List(input.length()) { calendarId(input.get(it) as String).toString() }
        // 避开旧版提供方绑定参数个数上限，已软删除的行也要返回。
        for (chunk in ids.distinct().chunked(EVENT_BATCH_SIZE)) {
            val where = eventFilter(Events._ID, chunk)
            result.addEntries(book, events(id, where, *chunk.toTypedArray()))
        }
        // 扫描过程中账号可能退出，不能把前后的两本日历拼成一次成功的比对。
        if (book(id)?.key != book.key) return output.put("calendar", false)
            .put("live_count", 0).put("entries", JSONArray())
        return output.put("calendar", true).put("live_count", count)
    }

    fun marked(args: JSONObject): JSObject {
        val id = args.id("calendar_id")
        val result = JSONArray()
        val book = checkNotNull(book(id))
        val marked = events(id, "${Events.CUSTOM_APP_PACKAGE}=? AND ${Events.DELETED}=0", app)
        result.addEntries(book, marked.filter { it.identity.marker(app) != null })
        return JSObject().put("entries", result)
    }

    fun days(args: JSONObject): JSObject {
        val id = args.id("calendar_id")
        val all = args.get("all") as Boolean
        val book = checkNotNull(book(id))
        val where = "${Events.CALENDAR_ID}=? AND ${Events.DELETED}=0 AND ${Events.ALL_DAY}=1 AND " +
            "${Events.ORIGINAL_ID} IS NULL" + if (all) "" else " AND ${Events.RRULE} LIKE ?"
        val params = if (all) arrayOf(id) else arrayOf(id, "%FREQ=YEARLY%")
        val cursor = resolver.query(Events.CONTENT_URI, eventColumns, where, params, "${Events._ID} ASC")
        val days = checkNotNull(cursor).use { c ->
            buildList { while (size < 500 && c.moveToNext()) add(c.event()) }
        }
        val result = JSONArray()
        result.addEntries(book, days)
        check(book(id)?.key == book.key)
        return JSObject().put("entries", result)
    }

    fun create(args: JSONObject): JSObject {
        val key = args.getJSONObject("calendar").key()
        val marker = args.text("marker")
        require(marker.startsWith("aiolist://system/"))
        val book = book(key.id)
        if (book == null || book.key != key) return rows(0)
        if (book.dingtalk) throw CalendarRejected("calendar_dingtalk")
        if (!book.writable) throw CalendarRejected("calendar_readonly")
        // 单次例外也可能继承主条目标记，不能把它认作主条目。
        val where = "${Events.CUSTOM_APP_PACKAGE}=? AND ${Events.CUSTOM_APP_URI}=? AND " +
            "${Events.DELETED}=0 AND ${Events.ORIGINAL_ID} IS NULL"
        events(key.id, where, app, marker).firstOrNull()?.let { return created(it.identity.id) }
        val values = args.values(false).apply {
            put(Events.CALENDAR_ID, key.id.toLong())
            put(Events.CUSTOM_APP_PACKAGE, app)
            put(Events.CUSTOM_APP_URI, marker)
        }
        val insert = Operation.newInsert(Events.CONTENT_URI).withValues(values).build()
        val result = resolver.applyBatch(CalendarContract.AUTHORITY, arrayListOf(book.checkBook(), insert))
        return created(inserted(result.last().uri))
    }

    private fun target(guard: EventGuard): Target? {
        val book = book(guard.calendar.id) ?: return null
        if (book.key != guard.calendar) return null
        if (book.dingtalk) throw CalendarRejected("calendar_dingtalk")
        val event = events(book.key.id, "${Events._ID}=?", guard.id).singleOrNull() ?: return null
        if (event.deleted || !guard.matches(book.key, event.identity, app)) return null
        blockedBy(book.writable, guard.id in guests(book, listOf(event)), guard.confirmed)?.let {
            throw CalendarRejected(it)
        }
        return Target(book, event, guard.proof)
    }

    private class Filter {
        private val terms = mutableListOf<String>()
        private val args = mutableListOf<String>()
        fun same(column: String, value: Any?) {
            if (value == null) terms.add("$column IS NULL") else {
                terms.add("$column=?")
                args.add(value.toString())
            }
        }
        fun applyTo(builder: Operation.Builder): Operation.Builder =
            builder.withSelection(terms.joinToString(" AND "), args.toTypedArray())
    }

    private fun Target.condition() = Filter().apply {
        val row = event.identity
        same(Events._ID, row.id)
        same(Events.CALENDAR_ID, row.calendarId)
        same(Events.DELETED, 0)
        same(Events.CUSTOM_APP_PACKAGE, row.pkg)
        same(Events.CUSTOM_APP_URI, row.uri)
        if (proof is Evidence.Seen) {
            same(Events.TITLE, row.title)
            same(Events.DTSTART, row.begin)
            same(Events.DTEND, row.end)
            same(Events.DURATION, row.duration)
        }
    }

    private fun Target.change(values: ContentValues) =
        condition().applyTo(Operation.newUpdate(Events.CONTENT_URI)).withValues(values).build()

    private fun Book.checkBook() =
        Operation.newAssertQuery(Calendars.CONTENT_URI)
            .withValue(Calendars._ID, key.id)
            .withValue(Calendars.OWNER_ACCOUNT, owner)
            .withValue(Calendars.NAME, name)
            .withSelection("${Calendars._ID}=? AND ${Calendars.ACCOUNT_TYPE}=? AND " +
                "${Calendars.ACCOUNT_NAME}=? AND ${Calendars.CALENDAR_DISPLAY_NAME}=? AND " +
                "${Calendars.CALENDAR_ACCESS_LEVEL}>=?", arrayOf(key.id, key.type, key.account,
                    key.name, Calendars.CAL_ACCESS_CONTRIBUTOR.toString()))
            .withExpectedCount(1).build()

    // 编号 URI 不允许附带筛选条件。先在同一批次中断言身份，再动日程或它的子表。
    private fun Target.batch(
        operations: List<Operation>, children: MutableList<Operation>.(Int) -> Unit = {}
    ): ContentProviderResult? {
        val key = book.key
        val check = condition().applyTo(Operation.newAssertQuery(Events.CONTENT_URI))
            .withValue(Events._ID, event.identity.id).withExpectedCount(1).build()
        val batch = arrayListOf(book.checkBook(), check)
        batch.addAll(operations)
        val index = batch.lastIndex
        batch.children(index)
        return try {
            resolver.applyBatch(CalendarContract.AUTHORITY, batch)[index]
        } catch (_: OperationApplicationException) {
            // 断言失败和提供方故障都可能抛出相同异常，重新核对后才能返回零行。
            val current = book(key.id)
            if (current?.key != key) return null
            val row = events(key.id, "${Events._ID}=?", event.identity.id).singleOrNull()
            if (row == null || row.deleted || row.identity != event.identity) return null
            throw CalendarRejected("calendar_unavailable")
        }
    }

    fun edit(args: JSONObject): JSObject {
        val target = target(args.guard()) ?: return rows(0)
        return rows(target.batch(listOf(target.change(args.values(true))))?.count ?: 0)
    }

    fun remove(args: JSONObject): JSObject {
        val target = target(args.guard()) ?: return rows(0)
        val uri = ContentUris.withAppendedId(Events.CONTENT_URI, target.event.identity.id.toLong())
        return rows(target.batch(listOf(Operation.newDelete(uri).build()))?.count ?: 0)
    }

    fun deleteOnce(args: JSONObject) = exception(args, cancel = true)
    fun occurrence(args: JSONObject) = exception(args, cancel = false)

    private fun exception(args: JSONObject, cancel: Boolean): JSObject {
        val guard = args.guard()
        val target = target(guard) ?: return rows(0)
        if (target.event.rule.isNullOrBlank() || target.event.original != null) return rows(0)
        val begin = args.getLong("original_begin")
        val existing = events(guard.calendar.id, "${Events.ORIGINAL_ID}=? AND " +
            "${Events.ORIGINAL_INSTANCE_TIME}=? AND ${Events.DELETED}=0", guard.id, begin.toString())
        if (existing.isNotEmpty()) {
            val event = existing.singleOrNull() ?: return rows(0)
            if (!cancel) return created(event.identity.id)
            if (event.cancelled) return rows(0)
            // 已有例外可能被用户单独改过，不能用主条目的确认内容覆盖它。
            val child = target(guard.copy(id = event.identity.id)) ?: return rows(0)
            val values = ContentValues().apply { put(Events.STATUS, Events.STATUS_CANCELED) }
            return rows(child.batch(listOf(child.change(values)))?.count ?: 0)
        }
        // 没有同步编号时，提供方无法将例外关联到系列，会让其他各次一起消失。
        if (guard.needsExclusion(target.event.syncId)) {
            return target.exclude(begin, cancel)
        }
        // 提供方根据原实例时刻和主条目时长生成起止时间，同时复制标记和提醒。
        val uri = ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, guard.id.toLong())
        val operation = Operation.newInsert(uri).withValue(Events.ORIGINAL_INSTANCE_TIME, begin)
        if (cancel) operation.withValue(Events.STATUS, Events.STATUS_CANCELED)
        val result = target.batch(listOf(operation.build())) ?: return rows(0)
        val id = inserted(result.uri)
        return if (cancel) rows(1) else created(id)
    }

    private fun instanceEnd(id: String, begin: Long): Long? {
        val range = Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(range, begin)
        ContentUris.appendId(range, Math.addExact(begin, 1L))
        val where = "${Instances.EVENT_ID}=? AND ${Instances.BEGIN}=?"
        query(range.build(), arrayOf(Instances.END), where, id, begin.toString()).use { c ->
            return if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null
        }
    }

    private fun copyRows(uri: Uri, column: String, id: String, columns: Array<String>) = buildList {
        query(uri, columns, "$column=?", id).use { c ->
            while (c.moveToNext()) add(ContentValues().apply {
                for ((i, key) in columns.withIndex()) {
                    if (c.getType(i) == Cursor.FIELD_TYPE_INTEGER) put(key, c.getLong(i))
                    else put(key, c.getString(i))
                }
            })
        }
    }

    private fun Target.exclude(begin: Long, cancel: Boolean): JSObject {
        val row = event.identity
        val end = instanceEnd(row.id, begin) ?: return rows(0)
        val old = event.fields.optional("exdate")
        val values = row.exclusionColumns(checkNotNull(event.rule), old, begin).contentValues()
        // 不能覆盖读取后另一次操作追加的排除日期。
        val update = condition().apply {
            same(Events._SYNC_ID, event.syncId)
            same(Events.RRULE, event.rule)
            same(Events.EXDATE, old)
        }.applyTo(Operation.newUpdate(Events.CONTENT_URI)).withValues(values).withExpectedCount(1).build()
        if (cancel) return rows(batch(listOf(update))?.count ?: 0)

        val single = copyRows(Events.CONTENT_URI, Events._ID, row.id, arrayOf(
            Events.CALENDAR_ID, Events.TITLE, Events.DESCRIPTION, Events.EVENT_LOCATION,
            Events.ALL_DAY, Events.EVENT_TIMEZONE, Events.AVAILABILITY, Events.ACCESS_LEVEL,
            Events.EVENT_COLOR_KEY, Events.EVENT_COLOR
        )).singleOrNull() ?: return rows(0)
        val alerts = copyRows(Alerts.CONTENT_URI, Alerts.EVENT_ID, row.id,
            arrayOf(Alerts.METHOD, Alerts.MINUTES))
        val attendees = copyRows(Attendees.CONTENT_URI, Attendees.EVENT_ID, row.id,
            arrayOf(Attendees.ATTENDEE_NAME, Attendees.ATTENDEE_EMAIL, Attendees.ATTENDEE_RELATIONSHIP,
                Attendees.ATTENDEE_TYPE, Attendees.ATTENDEE_STATUS))
        single.apply {
            if (getAsString(Events.EVENT_COLOR_KEY).isNullOrEmpty()) remove(Events.EVENT_COLOR_KEY)
            else remove(Events.EVENT_COLOR)
            put(Events.DTSTART, begin)
            put(Events.DTEND, end)
            if (alerts.isNotEmpty()) put(Events.HAS_ALARM, 1)
        }
        val insert = Operation.newInsert(Events.CONTENT_URI).withValues(single).build()
        val result = batch(listOf(update, insert)) { index ->
            for (alert in alerts) add(Operation.newInsert(Alerts.CONTENT_URI)
                .withValues(alert).withValueBackReference(Alerts.EVENT_ID, index).build())
            for (person in attendees) add(Operation.newInsert(Attendees.CONTENT_URI)
                .withValues(person).withValueBackReference(Attendees.EVENT_ID, index).build())
        } ?: return rows(0)
        return created(inserted(result.uri))
    }

    fun setReminders(args: JSONObject): JSObject {
        val guard = args.guard()
        val target = target(guard) ?: return rows(0)
        val remove = args.getJSONArray("remove")
        val add = args.getJSONArray("add")
        val ids = List(remove.length()) { calendarId(remove.get(it) as String).toString() }.distinct()
        val operations = mutableListOf<Operation>()
        if (ids.isNotEmpty()) {
            val owned = reminders(listOf(guard.id))[guard.id] ?: return rows(0)
            val actual = List(owned.length()) { owned.getJSONObject(it).text("id") }.toSet()
            if (!actual.containsAll(ids)) return rows(0)
            for (id in ids) {
                operations.add(Operation.newDelete(Alerts.CONTENT_URI)
                    .withSelection("${Alerts._ID}=? AND ${Alerts.EVENT_ID}=?", arrayOf(id, guard.id))
                    .withExpectedCount(1).build())
            }
        }
        for (i in 0 until add.length()) {
            val minutes = reminderMinutes(add.getLong(i))
            operations.add(Operation.newInsert(Alerts.CONTENT_URI)
                .withValue(Alerts.EVENT_ID, guard.id.toLong())
                .withValue(Alerts.METHOD, Alerts.METHOD_ALERT)
                .withValue(Alerts.MINUTES, minutes).build())
        }
        if (operations.isEmpty() || target.batch(operations) == null) return rows(0)
        return rows(operations.size)
    }

    fun setAlarm(args: JSONObject): JSObject {
        if (!alarmSupported) return JSObject().put("alarm", JSONObject.NULL)
        val guard = args.guard()
        val target = target(guard) ?: return rows(0)
        if (guard.proof !is Evidence.Marker) return rows(0)
        val on = args.get("on") as Boolean
        val old = property(guard.id)
        val info = if (old == null) agendaInfo("{}") else old.raw?.let(::agendaInfo)
        if (info == null || (old == null && !on)) return JSObject().put("alarm", alarm(target.event))
        val key = target.book.key
        val uri = Properties.CONTENT_URI.buildUpon()
            .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
            .appendQueryParameter(Calendars.ACCOUNT_NAME, key.account)
            .appendQueryParameter(Calendars.ACCOUNT_TYPE, key.type).build()
        val operations = mutableListOf<Operation>()
        val value = info.changed(on)
        if (old == null) {
            operations.add(Operation.newAssertQuery(Properties.CONTENT_URI)
                .withSelection("${Properties.EVENT_ID}=? AND ${Properties.NAME}=?",
                    arrayOf(guard.id, "agenda_info")).withExpectedCount(0).build())
            operations.add(Operation.newInsert(uri).withValue(Properties.EVENT_ID, guard.id.toLong())
                .withValue(Properties.NAME, "agenda_info").withValue(Properties.VALUE, value).build())
        } else if (value != old.raw) {
            operations.add(Operation.newAssertQuery(Properties.CONTENT_URI)
                .withValue(Properties._ID, old.id)
                .withSelection("${Properties._ID}=? AND ${Properties.EVENT_ID}=? AND " +
                    "${Properties.NAME}=? AND ${Properties.VALUE}=?",
                    arrayOf(old.id, guard.id, "agenda_info", checkNotNull(old.raw)))
                .withExpectedCount(1).build())
            operations.add(Operation.newUpdate(ContentUris.withAppendedId(uri, old.id.toLong()))
                .withValue(Properties.VALUE, value).withExpectedCount(1).build())
        }
        if (!target.event.extended) {
            // 关闭开关后扩展属性仍存在，不能清零而隐藏别的键。
            operations.add(target.change(ContentValues().apply { put(Events.HAS_EXTENDED_PROPERTIES, 1) }))
        }
        if (operations.isNotEmpty() && target.batch(operations) == null) return rows(0)
        val fresh = target(guard) ?: return rows(0)
        return JSObject().put("alarm", alarm(fresh.event))
    }
}
