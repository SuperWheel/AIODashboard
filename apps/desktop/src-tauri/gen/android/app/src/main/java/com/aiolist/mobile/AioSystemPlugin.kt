package com.aiolist.mobile

import android.Manifest.permission
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.CalendarContract
import android.provider.Settings
import android.webkit.WebView
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

@TauriPlugin
class AioSystemPlugin(private val host: Activity) : Plugin(host) {
    private companion object {
        val calendarWorker = Executors.newSingleThreadExecutor()
        const val CALENDAR_ERROR = "calendar_unavailable"
        const val REMINDER_ERROR = "reminder_unavailable"
    }

    private val calendar by lazy { SystemCalendar(host.contentResolver) }
    private val writer by lazy { SystemCalendarWriter(host.contentResolver, host.packageName) }
    private val reminders by lazy { Reminders(host.applicationContext) }
    private val prefs by lazy { host.getSharedPreferences("system-access", Activity.MODE_PRIVATE) }
    private val main = Handler(Looper.getMainLooper())
    private var page: WebView? = null
    private var foreground = false
    private var observing = false
    private var destroyed = false
    private val changed = Runnable {
        if (foreground) {
            page?.evaluateJavascript("window.dispatchEvent(new Event('aio-calendar-changed'))", null)
        }
    }
    private val observer = object : ContentObserver(main) {
        override fun onChange(selfChange: Boolean) {
            if (!observing) return
            main.removeCallbacks(changed)
            main.postDelayed(changed, 500)
        }
    }

    private fun granted(name: String) =
        host.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED

    private fun observe() {
        val active = foreground && page != null && granted(permission.READ_CALENDAR)
        if (active == observing) return
        try {
            if (active) {
                host.contentResolver.registerContentObserver(CalendarContract.CONTENT_URI, true, observer)
            } else {
                host.contentResolver.unregisterContentObserver(observer)
            }
            observing = active
        } catch (_: Exception) {
            // 授权撤回或提供方暂不可用时，仍可在回到前台后重试。
            observing = false
        }
    }

    // 进程的生命周期通知可能迟于 Activity 暂停，按当前页面收放监听。
    private val lifecycle = object : DefaultLifecycleObserver {
        override fun onResume(owner: LifecycleOwner) = this@AioSystemPlugin.onResume()
        override fun onPause(owner: LifecycleOwner) = this@AioSystemPlugin.onPause()
    }

    override fun load(webView: WebView) {
        host.runOnUiThread {
            if (destroyed) return@runOnUiThread
            page = webView
            (host as AppCompatActivity).lifecycle.addObserver(lifecycle)
            observe()
        }
    }

    override fun onResume() {
        if (foreground || destroyed || page == null) return
        foreground = true
        Reminders.worker.execute { runCatching { reminders.stopRinging() } }
        observe()
        main.removeCallbacks(changed)
        changed.run()
    }

    override fun onPause() {
        foreground = false
        main.removeCallbacks(changed)
        observe()
    }

    private fun access(name: String) = systemAccess(granted(name), prefs.getBoolean(name, false),
        host.shouldShowRequestPermissionRationale(name))

    private fun status(name: String): JSObject {
        if (name != permission.POST_NOTIFICATIONS) {
            observe()
            return JSObject().put("access", access(permission.READ_CALENDAR))
                .put("write", access(permission.WRITE_CALENDAR))
                .put("rings", calendarRings())
        }
        val post = if (Build.VERSION.SDK_INT >= 33) access(permission.POST_NOTIFICATIONS) else null
        val enabled = checkNotNull(host.getSystemService(NotificationManager::class.java))
            .areNotificationsEnabled()
        return JSObject().put("notifications", notificationAccess(post, enabled, reminders.channelEnabled()))
            .put("exact", reminders.exact())
    }

    /** 系统日历只发广播，要有日历应用接收才会弹。没登记的（例如自己定时的）看不出来，按不会弹算。 */
    private fun calendarRings(): Boolean = runCatching {
        val manager = host.packageManager
        val provider = manager.resolveContentProvider(CalendarContract.AUTHORITY, 0)?.packageName
        val alert = Intent(CalendarContract.ACTION_EVENT_REMINDER, CalendarContract.CONTENT_URI)
        manager.queryBroadcastReceivers(alert, 0).any {
            val app = it.activityInfo.applicationInfo
            canRing(app.packageName, provider, app.flags and ApplicationInfo.FLAG_STOPPED != 0)
        }
    }.getOrDefault(false)

    private fun failure(name: String) =
        if (name == permission.POST_NOTIFICATIONS) REMINDER_ERROR else CALENDAR_ERROR

    private fun resolveStatus(name: String, calls: List<Invoke>) {
        val result = runCatching { status(name) }.getOrNull()
        for (call in calls) {
            if (result == null) call.reject(failure(name)) else call.resolve(result)
        }
    }

    // 同一种请求共享结果，两种不同的请求也不能争用系统权限框。
    private val waiting = linkedMapOf<String, MutableList<Invoke>>()
    private var launcher: ActivityResultLauncher<Array<String>>? = null

    private fun request(invoke: Invoke, name: String) {
        host.runOnUiThread {
            if (destroyed || host.isFinishing || host.isDestroyed) {
                invoke.reject(failure(name))
                return@runOnUiThread
            }
            waiting.getOrPut(name) { mutableListOf() }.add(invoke)
            if (launcher == null) launchNext()
        }
    }

    private fun launchNext() {
        val name = waiting.keys.firstOrNull() ?: return
        try {
            val legacy = name == permission.POST_NOTIFICATIONS && Build.VERSION.SDK_INT < 33
            val permissions = if (name == permission.WRITE_CALENDAR)
                arrayOf(permission.READ_CALENDAR, permission.WRITE_CALENDAR) else arrayOf(name)
            val otherGranted = name == permission.READ_CALENDAR && granted(permission.WRITE_CALENDAR)
            if (legacy || !shouldRequest(permissions.map(::access), otherGranted)) {
                finishRequest(name, false)
                return
            }
            launcher = (host as AppCompatActivity).activityResultRegistry.register(
                "aio-system-$name", ActivityResultContracts.RequestMultiplePermissions()
            ) { finishRequest(name, false) }
            launcher?.launch(permissions)
            prefs.edit().apply {
                for (item in permissions) putBoolean(item, true)
            }.apply()
        } catch (_: Exception) {
            finishRequest(name, true)
        }
    }

    private fun finishRequest(name: String, failed: Boolean) {
        val calls = waiting.remove(name) ?: return
        launcher?.unregister()
        launcher = null
        if (failed) calls.forEach { it.reject(failure(name)) } else resolveStatus(name, calls)
        if (!destroyed) launchNext()
    }

    override fun onDestroy(activity: AppCompatActivity) {
        destroyed = true
        activity.lifecycle.removeObserver(lifecycle)
        onPause()
        page = null
        for (name in waiting.keys.toList()) finishRequest(name, true)
        super.onDestroy(activity)
    }

    // 仅看机型，不申请权限，也不查询日历。
    @Command
    fun calendarCapabilities(invoke: Invoke) {
        invoke.resolve(JSObject().put("alarm_supported", supportsAlarm(Build.MANUFACTURER, Build.BRAND)))
    }

    @Command
    fun calendarAccess(invoke: Invoke) {
        host.runOnUiThread { resolveStatus(permission.READ_CALENDAR, listOf(invoke)) }
    }

    @Command
    fun calendarRequest(invoke: Invoke) {
        val write = runCatching { invoke.getArgs().opt("write") == true }.getOrDefault(false)
        request(invoke, if (write) permission.WRITE_CALENDAR else permission.READ_CALENDAR)
    }

    private fun calendarCall(invoke: Invoke, write: Boolean = false, query: () -> JSObject) {
        calendarWorker.execute {
            try {
                fun checkPermission() {
                    if (!granted(permission.READ_CALENDAR) || (write && !granted(permission.WRITE_CALENDAR))) {
                        throw SecurityException()
                    }
                }
                checkPermission()
                val result = query()
                checkPermission()
                invoke.resolve(result)
            } catch (error: CalendarRejected) {
                invoke.reject(error.code)
            } catch (_: SecurityException) {
                invoke.reject("calendar_permission")
            } catch (_: Exception) {
                invoke.reject(CALENDAR_ERROR)
            }
        }
    }

    @Command
    fun calendarList(invoke: Invoke) = calendarCall(invoke) { calendar.list() }

    @Command
    fun calendarInstances(invoke: Invoke) = calendarCall(invoke) { calendar.instances(invoke.getArgs()) }

    @Command
    fun calendarEntries(invoke: Invoke) = calendarCall(invoke) {
        writer.entries(invoke.getArgs())
    }

    @Command
    fun calendarMarked(invoke: Invoke) = calendarCall(invoke) {
        writer.marked(invoke.getArgs())
    }

    @Command
    fun calendarDays(invoke: Invoke) = calendarCall(invoke) {
        writer.days(invoke.getArgs())
    }

    @Command
    fun calendarInsert(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.create(invoke.getArgs())
    }

    @Command
    fun calendarUpdate(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.edit(invoke.getArgs())
    }

    @Command
    fun calendarDelete(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.remove(invoke.getArgs())
    }

    @Command
    fun calendarDeleteOnce(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.deleteOnce(invoke.getArgs())
    }

    @Command
    fun calendarSetReminders(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.setReminders(invoke.getArgs())
    }

    @Command
    fun calendarOccurrence(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.occurrence(invoke.getArgs())
    }

    @Command
    fun calendarSetAlarm(invoke: Invoke) = calendarCall(invoke, write = true) {
        writer.setAlarm(invoke.getArgs())
    }

    private fun open(invoke: Invoke, failure: String, intent: () -> Intent) {
        host.runOnUiThread {
            try {
                host.startActivity(intent())
                invoke.resolve()
            } catch (_: Exception) {
                invoke.reject(failure)
            }
        }
    }

    @Command
    fun calendarOpen(invoke: Invoke) = open(invoke, CALENDAR_ERROR) { calendar.view(invoke.getArgs()) }

    @Command
    fun openSettings(invoke: Invoke) = open(invoke, "settings_unavailable") {
        val app = Uri.fromParts("package", host.packageName, null)
        when (invoke.getArgs().getString("kind")) {
            "app" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
            "notification" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, host.packageName)
            "exact_alarm" -> if (Build.VERSION.SDK_INT >= 31) {
                Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app)
            } else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
            else -> throw IllegalArgumentException()
        }
    }

    @Command
    fun reminderAccess(invoke: Invoke) {
        host.runOnUiThread { resolveStatus(permission.POST_NOTIFICATIONS, listOf(invoke)) }
    }

    @Command
    fun reminderRequest(invoke: Invoke) = request(invoke, permission.POST_NOTIFICATIONS)

    private fun reminder(invoke: Invoke, action: () -> JSObject) {
        Reminders.worker.execute {
            try {
                invoke.resolve(action())
            } catch (_: Exception) {
                invoke.reject(REMINDER_ERROR)
            }
        }
    }

    private fun JSONObject.stringArg(key: String) = requireNotNull(opt(key) as? String)

    @Command
    fun reminderSync(invoke: Invoke) = reminder(invoke) {
        val args = invoke.getArgs()
        val input = args.getJSONArray("items")
        val items = List(input.length()) { index ->
            input.getJSONObject(index).run {
                Reminder(stringArg("key"), stringArg("at"), stringArg("title"),
                    stringArg("body"), stringArg("link"), get("alarm") as Boolean)
            }
        }
        JSObject().put("scheduled", reminders.sync(items, args.get("show_title") as Boolean))
    }

    @Command
    fun reminderTakeMissed(invoke: Invoke) = reminder(invoke) {
        val titles = reminders.takeMissed()
        JSObject().put("count", titles.size).put("titles", JSONArray(titles.take(5)))
    }

    @Command
    fun reminderTakeOpened(invoke: Invoke) = reminder(invoke) {
        JSObject().put("link", reminders.takeOpened() ?: JSONObject.NULL)
    }
}
