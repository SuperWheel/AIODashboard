package com.aiolist.mobile

internal fun systemAccess(granted: Boolean, asked: Boolean, rationale: Boolean) = when {
    granted -> "granted"
    !asked -> "unasked"
    rationale -> "denied"
    else -> "blocked"
}

// 同组已有授权时，系统可以直接补授另一项，即使此前不再弹窗。
internal fun shouldRequest(states: List<String>, otherGranted: Boolean = false) =
    states.any { it != "granted" } &&
        (otherGranted || "granted" in states || "blocked" !in states)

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
