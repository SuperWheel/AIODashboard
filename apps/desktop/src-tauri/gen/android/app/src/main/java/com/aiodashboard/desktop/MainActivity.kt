package com.aiodashboard.desktop

import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Insets
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import com.aiolist.mobile.CameraFiles
import com.aiolist.mobile.Reminders
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowInsets
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : TauriActivity() {
    override val handleBackNavigation = false
    private var page: WebView? = null
    private val handler = Handler(Looper.getMainLooper())
    private var pendingBack: Runnable? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        val light = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = light, navigationBarStyle = light)
        if (savedInstanceState == null) handleReminder(intent)
        super.onCreate(savedInstanceState)
        CameraFiles.sweep(this)
        onBackPressedDispatcher.addCallback(this, backCallback)
    }

    override fun onNewIntent(intent: Intent) {
        handleReminder(intent)
        super.onNewIntent(intent)
    }

    private fun handleReminder(intent: Intent) {
        Reminders.handleOpen(this, intent) {
            handler.post {
                val webView = page ?: return@post
                if (webView.progress == 100 && !webView.url.isNullOrBlank()) {
                    webView.evaluateJavascript("window.dispatchEvent(new Event('aio-reminder-opened'))", null)
                }
            }
        }
    }

    // wry 通过 ActivityResultLauncher 启动相机。只跟踪它交给本应用 FileProvider 的原图。
    private val captures = mutableMapOf<Int, String>()

    @Suppress("DEPRECATION")
    @Deprecated("ActivityResultLauncher still dispatches through this callback")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        if (intent.action == MediaStore.ACTION_IMAGE_CAPTURE) {
            val output = intent.getParcelableExtra<Uri>(MediaStore.EXTRA_OUTPUT)
            if (output?.authority == "$packageName.fileprovider") {
                output.lastPathSegment?.let { captures[requestCode] = it }
            }
        }
        super.startActivityForResult(intent, requestCode, options)
    }

    @Deprecated("ActivityResultLauncher still dispatches through this callback")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        captures.remove(requestCode)?.let {
            CameraFiles.returned(this, it, resultCode == RESULT_OK)
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (pendingBack != null) return
            val webView = page
            if (webView == null || webView.progress < 100 || webView.url.isNullOrBlank()) {
                moveTaskToBack(true)
                return
            }
            val timeout = Runnable {
                pendingBack = null
                moveTaskToBack(true)
            }
            pendingBack = timeout
            handler.postDelayed(timeout, 1000)
            webView.evaluateJavascript("window.__aioBack ? window.__aioBack() : false") { result ->
                // Ignore late results, including those from a previous press.
                if (pendingBack !== timeout) return@evaluateJavascript
                handler.removeCallbacks(timeout)
                pendingBack = null
                if (result != "true") moveTaskToBack(true)
            }
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        page = webView
        // Tauri's AppPlugin registers its own callback during startup. Register
        // ours last so WebView history cannot take precedence over __aioBack.
        backCallback.remove()
        onBackPressedDispatcher.addCallback(this, backCallback)
        webView.setBackgroundColor(Color.rgb(245, 246, 248))
        provideClipboard(webView)
        // wry calls onWebViewCreate before setContentView. Attach to the content
        // container so the WebView receives system bars but never a second IME resize.
        val content = requireViewById<View>(android.R.id.content)
        content.setOnApplyWindowInsetsListener { view, insets ->
            val ime = WindowInsets.Type.ime()
            val visible = insets.isVisible(ime)
            val height = if (visible) insets.getInsets(ime).bottom else 0
            // 改变 WebView 高度会让所有层重新分块，同时缩小瓦片预算。这里只报键盘高度，外壳让不让由网页决定（shell/keyboard.ts）。
            view.setPadding(0, 0, 0, 0)
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            webView.evaluateJavascript("""
                (() => {
                  const root = document.documentElement;
                  if (!root) return;
                  const style = root.style;
                  style.setProperty('--aio-inset-top', ${bars.top} / window.devicePixelRatio + 'px');
                  style.setProperty('--aio-inset-bottom', ${bars.bottom} / window.devicePixelRatio + 'px');
                  const ime = $height / window.devicePixelRatio + 'px';
                  if (style.getPropertyValue('--aio-ime') !== ime) {
                    style.setProperty('--aio-ime', ime);
                    window.dispatchEvent(new Event('aioime'));
                  }
                })()
            """.trimIndent(), null)
            WindowInsets.Builder(insets).setInsets(ime, Insets.NONE).setVisible(ime, false).build()
        }
        content.requestApplyInsets()
    }

    // Android WebView always rejects navigator.clipboard.readText(). Answer it natively,
    // for the app's own top-level page only. The system shows its usual paste notice.
    private fun provideClipboard(webView: WebView) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        val origins = setOf("http://tauri.localhost")
        WebViewCompat.addWebMessageListener(webView, "aioClipboard", origins) { _, _, _, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            reply.postMessage(clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty())
        }
        WebViewCompat.addDocumentStartJavaScript(webView, """
            if (window === top && window.aioClipboard && navigator.clipboard) {
              navigator.clipboard.readText = () => new Promise((resolve) => {
                aioClipboard.onmessage = (event) => resolve(event.data);
                aioClipboard.postMessage('');
              });
            }
        """.trimIndent(), origins)
    }

    // Called by the Android-only Tauri navigation plugin via JNI.
    fun openExternalUrl(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "未找到可打开链接的浏览器", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onDestroy() {
        pendingBack?.let { handler.removeCallbacks(it) }
        pendingBack = null
        page = null
        super.onDestroy()
    }
}
