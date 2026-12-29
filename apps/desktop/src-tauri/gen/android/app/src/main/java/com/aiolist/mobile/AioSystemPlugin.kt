package com.aiolist.mobile

import android.Manifest.permission
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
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
        if (name == permission.READ_CALENDAR) {
            observe()
            return JSObject().put("access", access(name))
        }
        val post = if (Build.VERSION.SDK_INT >= 33) access(permission.POST_NOTIFICATIONS) else null
        val enabled = checkNotNull(host.getSystemService(NotificationManager::class.java))
            .areNotificationsEnabled()
        return JSObject().put("notifications", notificationAccess(post, enabled, reminders.channelEnabled()))
            .put("exact", reminders.exact())
    }

    private fun failure(name: String) =
        if (name == permission.READ_CALENDAR) CALENDAR_ERROR else REMINDER_ERROR

    private fun resolveStatus(name: String, calls: List<Invoke>) {
        val result = runCatching { status(name) }.getOrNull()
        for (call in calls) {
            if (result == null) call.reject(failure(name)) else call.resolve(result)
        }
    }

    // 同一种请求共享结果，两种不同的请求也不能争用系统权限框。
    private val waiting = linkedMapOf<String, MutableList<Invoke>>()
    private var launcher: ActivityResultLauncher<String>? = null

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
            if (legacy || access(name) in listOf("granted", "blocked")) {
                finishRequest(name, false)
                return
            }
            launcher = (host as AppCompatActivity).activityResultRegistry.register(
                "aio-system-$name", ActivityResultContracts.RequestPermission()
            ) { finishRequest(name, false) }
            launcher?.launch(name)
            prefs.edit().putBoolean(name, true).apply()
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

    @Command
    fun calendarAccess(invoke: Invoke) {
        host.runOnUiThread { resolveStatus(permission.READ_CALENDAR, listOf(invoke)) }
    }

    @Command
    fun calendarRequest(invoke: Invoke) = request(invoke, permission.READ_CALENDAR)

    private fun read(invoke: Invoke, query: () -> JSObject) {
        calendarWorker.execute {
            try {
                if (!granted(permission.READ_CALENDAR)) throw SecurityException()
                val result = query()
                if (!granted(permission.READ_CALENDAR)) throw SecurityException()
                invoke.resolve(result)
            } catch (_: SecurityException) {
                invoke.reject("calendar_permission")
            } catch (_: Exception) {
                invoke.reject(CALENDAR_ERROR)
            }
        }
    }

    @Command
    fun calendarList(invoke: Invoke) = read(invoke) { calendar.list() }

    @Command
    fun calendarInstances(invoke: Invoke) = read(invoke) { calendar.instances(invoke.getArgs()) }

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
                    stringArg("body"), stringArg("link"))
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
