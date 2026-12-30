package com.aiolist.mobile

import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

internal data class CalendarKey(val id: String, val type: String, val account: String, val name: String)

internal fun isBirthdayCalendar(
    type: String?, displayName: String?, name: String?, owner: String?, account: String?
): Boolean = listOfNotNull(type, displayName, name, owner, account).any {
    it.contains("birthday", ignoreCase = true) || it.contains("生日")
} || owner.equals("#contacts@group.v.calendar.google.com", ignoreCase = true) ||
    owner?.startsWith("addressbook#contacts@", ignoreCase = true) == true

internal fun isDingtalkCalendar(
    type: String?, displayName: String?, name: String?, owner: String?, account: String?
): Boolean = listOfNotNull(type, displayName, name, owner, account).any {
    it.contains("dingtalk", ignoreCase = true) || it.contains("钉钉")
}

internal sealed class Evidence {
    class Marker(val uri: String) : Evidence()
    class Seen(val title: String, val begin: Long, val end: Long) : Evidence()
}

internal data class EventIdentity(
    val id: String, val calendarId: String, val pkg: String?, val uri: String?,
    val title: String?, val begin: Long, val end: Long?, val duration: String?
) {
    fun marker(app: String) = uri?.takeIf { pkg == app && it.startsWith("aiolist://system/") }

    fun finish(): Long? {
        val duration = duration ?: return end
        if (end != null) return null
        // 重复日程只有时长，旧提供方还会把秒数写成 P1800S。
        return runCatching {
            val text = when {
                duration.matches(Regex("P[0-9]+S")) -> "PT" + duration.drop(1)
                duration.matches(Regex("P[0-9]+W")) ->
                    "P" + Math.multiplyExact(duration.drop(1).dropLast(1).toLong(), 7L) + "D"
                else -> duration
            }
            Math.addExact(begin, Duration.parse(text).toMillis()).takeIf { it > begin }
        }.getOrNull()
    }
}

internal data class EventGuard(
    val id: String, val calendar: CalendarKey, val proof: Evidence, val guestsConfirmed: Boolean = false
) {
    val confirmed get() = proof is Evidence.Seen && guestsConfirmed

    fun needsExclusion(syncId: String?) = proof is Evidence.Seen && syncId.isNullOrEmpty()

    fun matches(actual: CalendarKey, event: EventIdentity, app: String): Boolean {
        if (actual != calendar || event.calendarId != calendar.id || id != event.id) return false
        return when (proof) {
            is Evidence.Marker -> event.marker(app) == proof.uri
            is Evidence.Seen -> event.marker(app) == null && proof.title == event.title.orEmpty() &&
                proof.begin == event.begin && proof.end == event.finish()
        }
    }
}

private val exdateFormat = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'", Locale.ROOT)
    .withZone(ZoneOffset.UTC)

internal fun EventIdentity.exclusionColumns(rule: String, old: String?, at: Long): Map<String, Any> = buildMap {
    val date = exdateFormat.format(Instant.ofEpochMilli(at))
    put("exdate", if (old.isNullOrEmpty()) date else "$old\n$date")
    // 只改排除日期不会触发系统重新展开系列。
    put("dtstart", begin)
    put("rrule", rule)
    duration?.let { put("duration", it) }
    end?.let { put("dtend", it) }
}

internal fun isGuest(email: String?, organizer: Boolean, owner: String?, host: String?) =
    !organizer && (email.isNullOrBlank() ||
        (!email.equals(owner, ignoreCase = true) && !email.equals(host, ignoreCase = true)))

internal fun blockedBy(writable: Boolean, guests: Boolean, confirmed: Boolean): String? =
    when {
        !writable -> "calendar_readonly"
        guests && !confirmed -> "calendar_guests"
        else -> null
    }

internal data class EventWrite(
    val title: String, val location: String?, val begin: Long, val end: Long?,
    val duration: String?, val allDay: Boolean, val timezone: String, val rrule: String?
) {
    fun columns(update: Boolean = false): Map<String, Any?> = buildMap {
        put("title", title)
        put("eventLocation", location)
        put("dtstart", begin)
        put("allDay", if (allDay) 1 else 0)
        put("eventTimezone", if (allDay) "UTC" else timezone)
        if (rrule == null) {
            put("dtend", requireNotNull(end))
            if (update) {
                put("rrule", null)
                put("duration", null)
            }
        } else {
            require(rrule.isNotBlank() && !duration.isNullOrBlank())
            put("rrule", rrule)
            put("duration", duration)
            if (update) put("dtend", null)
        }
    }
}

internal fun reminderMinutes(value: Long): Int {
    require(value != -1L && value in Int.MIN_VALUE..Int.MAX_VALUE)
    return value.toInt()
}

internal fun supportsAlarm(manufacturer: String, brand: String) =
    listOf(manufacturer, brand).any { it.lowercase() in setOf("xiaomi", "redmi", "poco") }
