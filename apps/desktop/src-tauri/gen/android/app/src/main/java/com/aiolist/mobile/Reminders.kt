package com.aiolist.mobile

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import com.aiodashboard.desktop.MainActivity
import com.aiodashboard.desktop.R
import java.io.File
import java.time.ZoneId
import java.util.UUID
import java.util.concurrent.Executors

private const val DISMISS = "com.aiolist.mobile.DISMISS_ALARM"
private const val DELETED = "com.aiolist.mobile.ALARM_DELETED"

internal class Reminders(private val context: Context) {
    companion object {
        // 广播、网页取走结果和冷启动的点击共用队列，不能各自改写同一份清单。
        val worker = Executors.newSingleThreadExecutor()
        // 每次广播都会创建新实例，最近一次提示由同一进程的 worker 共享。
        private var lastAlert: ReminderAlert? = null
        private const val CHANNEL = "reminders"
        private const val ALARM_CHANNEL = "todo_alarms"
        private const val OPEN = "com.aiolist.mobile.OPEN_REMINDER"
        private const val TICKET = "reminder_ticket"

        fun handleOpen(context: Context, intent: Intent, onOpened: () -> Unit) {
            if (intent.action != OPEN) return
            val ticket = intent.getStringExtra(TICKET) ?: return
            intent.removeExtra(TICKET)
            val app = context.applicationContext
            worker.execute {
                val accepted = runCatching { Reminders(app).open(ticket) }.getOrDefault(false)
                if (accepted) onOpened()
            }
        }
    }

    private val file = File(context.noBackupFilesDir, "reminders")
    private val alarms = checkNotNull(context.getSystemService(AlarmManager::class.java))
    private val notifications = checkNotNull(context.getSystemService(NotificationManager::class.java))

    fun exact() = try {
        Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
    } catch (_: SecurityException) {
        false
    }

    fun channelEnabled(channel: NotificationChannel? = notifications.getNotificationChannel(CHANNEL)) =
        channel?.importance != NotificationManager.IMPORTANCE_NONE

    private fun timer(key: String): PendingIntent {
        // extras 不参与 PendingIntent 匹配，编号转成哈希又可能冲突。
        val intent = Intent(context, ReminderReceiver::class.java).setIdentifier(key)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE)
    }

    private fun applyChanges(changes: AlarmChanges, precise: Boolean) {
        for (key in changes.cancel) alarms.cancel(timer(key))
        for ((key, time) in changes.schedule) {
            val pending = timer(key)
            if (precise) {
                try {
                    if (key in changes.alarmKeys) {
                        val show = PendingIntent.getActivity(context, 0,
                            Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
                        alarms.setAlarmClock(AlarmManager.AlarmClockInfo(time, show), pending)
                    } else {
                        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pending)
                    }
                    continue
                } catch (_: SecurityException) {
                    // 检查后仍可能被撤销精确权限。
                }
            }
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pending)
        }
    }

    fun sync(items: List<Reminder>, showTitle: Boolean): Int {
        val book = ReminderBook.read(file)
        val precise = exact()
        val changes = book.sync(items, showTitle, System.currentTimeMillis(), ZoneId.systemDefault(), precise)
        applyChanges(changes, precise)
        book.save(file)
        return book.size
    }

    fun rebuild() {
        val book = ReminderBook.read(file)
        val precise = exact()
        applyChanges(book.rebuild(System.currentTimeMillis(), ZoneId.systemDefault(), precise), precise)
        book.save(file)
    }

    fun takeMissed(): List<String> {
        val book = ReminderBook.read(file)
        val now = System.currentTimeMillis()
        val cancel = book.collect(now, ZoneId.systemDefault(), exact())
        for (key in cancel) alarms.cancel(timer(key))
        val titles = book.takeMissed(now)
        book.save(file)
        return titles
    }

    private fun open(ticket: String): Boolean {
        val book = ReminderBook.read(file)
        if (!book.open(ticket, System.currentTimeMillis())) return false
        book.save(file)
        return true
    }

    fun takeOpened(): String? {
        val book = ReminderBook.read(file)
        val link = book.takeOpened() ?: return null
        book.save(file)
        return link
    }

    private fun click(ticket: String): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).setAction(OPEN)
            .setIdentifier(UUID.randomUUID().toString())
            .putExtra(TICKET, ticket)
        return PendingIntent.getActivity(context, 0, intent,
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun action(key: String, action: String): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).setAction(action).setIdentifier(key)
        return PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE)
    }

    private fun ensureAlarmChannel() {
        if (notifications.getNotificationChannel(ALARM_CHANNEL) != null) return
        // 系统设置可能仍指向已删除的铃声。
        val alarm = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        val sound = runCatching {
            RingtoneManager.openDefaultRingtoneUri(context, alarm)?.use { alarm }
        }.getOrNull() ?: runCatching { RingtoneManager.getValidRingtoneUri(context) }.getOrNull()
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        notifications.createNotificationChannel(
            NotificationChannel(ALARM_CHANNEL, "闹钟提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(sound, attributes)
                enableVibration(true)
            })
    }

    private fun post(
        key: String, title: String, body: String, ticket: String, showTitle: Boolean,
        ring: Boolean, quiet: Boolean = false
    ) {
        if (!ring) {
            notifications.createNotificationChannel(
                NotificationChannel(CHANNEL, "提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                    setSound(null, null)
                    enableVibration(true)
                })
        }
        fun builder() = NotificationCompat.Builder(context, if (ring) ALARM_CHANNEL else CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder)
            .setAutoCancel(true)
        val notification = builder().setContentTitle(title).setContentText(body)
            .setContentIntent(click(ticket))
            .setOnlyAlertOnce(!ring)
            .setSilent(quiet)
        if (ring) {
            notification.setCategory(Notification.CATEGORY_ALARM)
                .setTimeoutAfter(RING_DURATION)
                .setDeleteIntent(action(key, DELETED))
                .addAction(R.drawable.ic_reminder, "知道了", action(key, DISMISS))
        }
        if (showTitle) {
            notification.setVisibility(Notification.VISIBILITY_PUBLIC)
        } else {
            val public = builder().setContentTitle("有一个提醒")
                .setVisibility(Notification.VISIBILITY_PUBLIC).build()
            notification.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(public)
        }
        val built = notification.build()
        if (ring) built.flags = built.flags or Notification.FLAG_INSISTENT
        notifications.notify(key, 0, built)
    }

    fun fire(key: String) {
        val book = ReminderBook.read(file)
        val now = System.currentTimeMillis()
        val item = book.ready(key, now, ZoneId.systemDefault()) ?: return
        if (!notifications.areNotificationsEnabled()) return
        if (item.alarm) ensureAlarmChannel()
        val alarmEnabled = item.alarm && notifications.getNotificationChannel(ALARM_CHANNEL)
            ?.importance != NotificationManager.IMPORTANCE_NONE
        val normal = notifications.getNotificationChannel(CHANNEL)
        val channel = reminderChannel(item.alarm, channelEnabled(normal), alarmEnabled) ?: return
        val ring = channel == ReminderChannel.ALARM
        if (ring) {
            val delay = alarmDelayMillis(lastAlert, SystemClock.elapsedRealtime())
            if (delay > 0) SystemClock.sleep(delay)
        }
        val ticket = book.posted(item, now, if (ring) SystemClock.elapsedRealtime() else null)
        post(key, item.title, item.body, ticket, book.showTitle, ring)
        // 首次创建普通渠道默认震动，超时后的安静通知不经过这里。
        if (ring || normal == null || normal.shouldVibrate() || normal.sound != null) {
            lastAlert = ReminderAlert(channel, SystemClock.elapsedRealtime())
        }
        book.save(file)
    }

    fun dismiss(key: String) {
        notifications.cancel(key, 0)
        val book = ReminderBook.read(file)
        book.dismiss(key)
        book.save(file)
    }

    fun deleted(key: String, elapsed: Long) {
        val book = ReminderBook.read(file)
        val quiet = book.deleted(key, elapsed)
        book.save(file)
        if (quiet != null && notifications.areNotificationsEnabled() && channelEnabled()) {
            post(key, quiet.title, "", quiet.ticket, book.showTitle, ring = false, quiet = true)
        }
    }

    fun stopRinging() {
        val book = ReminderBook.read(file)
        val keys = book.stopRinging()
        if (keys.isEmpty()) return
        for (key in keys) notifications.cancel(key, 0)
        book.save(file)
    }
}

private fun BroadcastReceiver.runAsync(context: Context, work: (Reminders) -> Unit) {
    val result = goAsync()
    val app = context.applicationContext
    Reminders.worker.execute {
        try {
            work(Reminders(app))
        } catch (_: Exception) {
            // 不把异常和清单内容交给系统日志，下次同步时可再核对。
        } finally {
            result.finish()
        }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val key = intent.identifier ?: return
        when (intent.action) {
            DISMISS -> runAsync(context) { it.dismiss(key) }
            DELETED -> {
                // 超时和划掉都发 deleteIntent，取收到时刻以免队列等待跨过截止时间。
                val elapsed = SystemClock.elapsedRealtime()
                runAsync(context) { it.deleted(key, elapsed) }
            }
            null -> runAsync(context) { it.fire(key) }
        }
    }
}

class ReminderRestoreReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED ->
                runAsync(context) { it.rebuild() }
        }
    }
}
