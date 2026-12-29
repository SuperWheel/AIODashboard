package com.aiolist.mobile

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import com.aiodashboard.desktop.MainActivity
import com.aiodashboard.desktop.R
import java.io.File
import java.time.ZoneId
import java.util.UUID
import java.util.concurrent.Executors

internal class Reminders(private val context: Context) {
    companion object {
        // 广播、网页取走结果和冷启动的点击共用队列，不能各自改写同一份清单。
        val worker = Executors.newSingleThreadExecutor()
        private const val CHANNEL = "reminders"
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

    fun exact() = Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()

    fun channelEnabled() =
        notifications.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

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
                    alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pending)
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
        val hadMissed = book.hasMissed
        val cancel = book.collect(now, ZoneId.systemDefault())
        for (key in cancel) alarms.cancel(timer(key))
        val titles = book.takeMissed(now)
        if (cancel.isNotEmpty() || hadMissed) book.save(file)
        return titles
    }

    private fun open(ticket: String): Boolean {
        val book = ReminderBook.read(file)
        if (!book.open(ticket)) return false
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

    fun fire(key: String) {
        val book = ReminderBook.read(file)
        val now = System.currentTimeMillis()
        val zone = ZoneId.systemDefault()
        val item = book.ready(key, now, zone) ?: return
        if (!notifications.areNotificationsEnabled() || !channelEnabled()) return
        notifications.createNotificationChannel(
            NotificationChannel(CHANNEL, "提醒", NotificationManager.IMPORTANCE_HIGH).apply {
                setSound(null, null)
                enableVibration(true)
            }
        )
        fun builder() = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder)
            .setAutoCancel(true)
        val notification = builder().setContentTitle(item.title).setContentText(item.body)
            .setContentIntent(click(book.posted(item)))
            .setOnlyAlertOnce(true)
        if (book.showTitle) {
            notification.setVisibility(Notification.VISIBILITY_PUBLIC)
        } else {
            val public = builder().setContentTitle("有一个提醒")
                .setVisibility(Notification.VISIBILITY_PUBLIC).build()
            notification.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(public)
        }
        notifications.notify(key, 0, notification.build())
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
        runAsync(context) { it.fire(key) }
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
