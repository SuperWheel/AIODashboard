package com.aiolist.mobile

internal fun systemAccess(granted: Boolean, asked: Boolean, rationale: Boolean) = when {
    granted -> "granted"
    !asked -> "unasked"
    rationale -> "denied"
    else -> "blocked"
}

internal fun notificationAccess(permission: String?, enabled: Boolean, channelEnabled: Boolean) = when {
    !channelEnabled -> "blocked"
    permission != null && permission != "granted" -> permission
    !enabled -> "blocked"
    else -> "granted"
}

internal fun calendarId(value: String): Long =
    requireNotNull(value.toLongOrNull()?.takeIf { it > 0 && it.toString() == value })

/** 日历存储自己也登记了这个广播，它不弹；从没打开过或被强行停止的应用收不到广播。 */
internal fun canRing(app: String, provider: String?, stopped: Boolean) = app != provider && !stopped
