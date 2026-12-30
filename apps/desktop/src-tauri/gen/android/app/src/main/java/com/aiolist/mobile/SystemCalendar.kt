package com.aiolist.mobile

import android.content.ContentResolver
import android.content.ContentUris
import android.content.Intent
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Instances
import app.tauri.plugin.JSObject
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

internal class SystemCalendar(private val resolver: ContentResolver) {
    private fun color(value: Int) = String.format(Locale.ROOT, "#%06x", value and 0xffffff)

    fun list(): JSObject {
        val columns = arrayOf(Calendars._ID, Calendars.ACCOUNT_TYPE, Calendars.ACCOUNT_NAME,
            Calendars.CALENDAR_DISPLAY_NAME, Calendars.CALENDAR_COLOR, Calendars.CALENDAR_ACCESS_LEVEL,
            Calendars.VISIBLE, Calendars.IS_PRIMARY, Calendars.OWNER_ACCOUNT, Calendars.NAME)
        val rows = JSONArray()
        checkNotNull(resolver.query(Calendars.CONTENT_URI, columns, null, null, null)).use { c ->
            while (c.moveToNext()) {
                val type = c.getString(1)
                val account = c.getString(2)
                val displayName = c.getString(3)
                val owner = c.getString(8)
                val dingtalk = isDingtalkCalendar(type, displayName, c.getString(9), owner, account)
                val primary = if (c.isNull(7)) account != null && account == owner
                    else c.getInt(7) != 0
                rows.put(JSObject().put("id", c.getLong(0).toString())
                    .put("account_type", type.orEmpty())
                    .put("account_name", account.orEmpty())
                    .put("name", displayName.orEmpty())
                    .put("birthday", isBirthdayCalendar(type, displayName, c.getString(9), owner, account))
                    .put("color", color(c.getInt(4)))
                    .put("dingtalk", dingtalk)
                    .put("writable", !dingtalk && c.getInt(5) >= Calendars.CAL_ACCESS_CONTRIBUTOR)
                    .put("visible", c.getInt(6) != 0)
                    .put("primary", primary))
            }
        }
        return JSObject().put("calendars", rows)
    }

    fun instances(args: JSONObject): JSObject {
        val rows = JSONArray()
        val result = JSObject().put("instances", rows)
        val calendars = args.getJSONArray("calendars")
        if (calendars.length() == 0) return result
        val ids = Array(calendars.length()) { calendarId(calendars.get(it) as String).toString() }
        val range = Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(range, args.getLong("from_ms"))
        ContentUris.appendId(range, args.getLong("to_ms"))
        val columns = arrayOf(Instances.EVENT_ID, Instances.CALENDAR_ID, Instances.TITLE,
            Instances.EVENT_LOCATION, Instances.ALL_DAY, Instances.BEGIN, Instances.END,
            Instances.DISPLAY_COLOR)
        // 未设状态的日程也要保留。隐藏日历只取提供方实际返回的实例。
        val where = "${Instances.CALENDAR_ID} IN (${ids.joinToString(",") { "?" }}) AND " +
            "(${Instances.STATUS} IS NULL OR ${Instances.STATUS} != ${Events.STATUS_CANCELED})"
        val cursor = resolver.query(range.build(), columns, where, ids, "${Instances.BEGIN} ASC")
        checkNotNull(cursor).use { c ->
            while (c.moveToNext()) {
                rows.put(JSObject().put("event_id", c.getLong(0).toString())
                    .put("calendar_id", c.getLong(1).toString())
                    .put("title", c.getString(2).orEmpty())
                    .put("location", c.getString(3)?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
                    .put("all_day", c.getInt(4) != 0)
                    .put("begin", c.getLong(5))
                    .put("end", c.getLong(6))
                    .put("color", color(c.getInt(7))))
            }
        }
        return result
    }

    fun view(args: JSONObject): Intent {
        val id = calendarId(args.get("event_id") as String)
        return Intent(Intent.ACTION_VIEW, ContentUris.withAppendedId(Events.CONTENT_URI, id))
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, args.getLong("begin"))
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, args.getLong("end"))
    }
}
