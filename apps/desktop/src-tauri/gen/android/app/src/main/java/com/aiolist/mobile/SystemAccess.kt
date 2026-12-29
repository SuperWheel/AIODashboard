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
