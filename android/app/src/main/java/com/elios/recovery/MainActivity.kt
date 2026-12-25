package com.elios.recovery

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.IOException

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var currentThemeMode: String = "auto"
    private var pendingStartAfterPermission: Boolean = false
    private var requestedNotifPermissionOnce: Boolean = false

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (pendingStartAfterPermission) {
                pendingStartAfterPermission = false
                LocalServerService.start(this)
                if (!granted) {
                    pushBridgeState(
                        LocalServerService.isRunning,
                        LocalServerService.currentUrl,
                        "未授予通知权限：前台服务仍已启动，但建议允许通知以防止后台被系统清理。"
                    )
                }
            }
        }

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val ENTRY_URL = "https://$ASSET_HOST/assets/dist/index.html"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applySystemBars(isSystemDark())

        val root = FrameLayout(this)
        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(if (isSystemDark()) Color.parseColor("#080809") else Color.parseColor("#F6F5F2"))
        }
        root.addView(webView)
        setContentView(root)

        setupWindowInsets(root)
        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        webView.loadUrl(ENTRY_URL)
    }

    override fun onStart() {
        super.onStart()
        LocalServerService.setStateListener { running, url, message ->
            pushBridgeState(running, url, message)
        }
        pushBridgeState(LocalServerService.isRunning, LocalServerService.currentUrl, "")
    }

    override fun onStop() {
        LocalServerService.setStateListener(null)
        super.onStop()
    }

    private fun setupWindowInsets(root: FrameLayout) {
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val density = resources.displayMetrics.density
            val topDp = (bars.top / density)
            val rightDp = (bars.right / density)
            val bottomDp = (bars.bottom / density)
            val leftDp = (bars.left / density)
            pushSafeInsets(topDp, rightDp, bottomDp, leftDp)
            insets
        }
    }

    private fun pushSafeInsets(top: Float, right: Float, bottom: Float, left: Float) {
        val js = "window.__eliosApplyInsets && window.__eliosApplyInsets($top, $right, $bottom, $left);"
        webView.post { webView.evaluateJavascript(js, null) }
    }

    private fun pushBridgeState(running: Boolean, url: String, message: String) {
        if (!::webView.isInitialized) return
        val quotedUrl = JSONObject.quote(url)
        val quotedMsg = JSONObject.quote(message)
        val js = "window.__eliosOnBridgeStateChanged && window.__eliosOnBridgeStateChanged($running, $quotedUrl, $quotedMsg);"
        webView.post { webView.evaluateJavascript(js, null) }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(ASSET_HOST)
            .addPathHandler("/assets/", StrictMimeAssetsHandler(applicationContext))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        webView.addJavascriptInterface(AndroidBridge(), "EliosAndroid")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url
                if (uri.host == ASSET_HOST) {
                    return false
                }
                if (uri.scheme == "https" || uri.scheme == "http") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    return true
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                ViewCompat.requestApplyInsets(view.rootView)
                pushBridgeState(LocalServerService.isRunning, LocalServerService.currentUrl, "")
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (currentThemeMode == "auto") {
            applySystemBars(isSystemDark(newConfig))
        }
        webView.post { ViewCompat.requestApplyInsets(webView.rootView) }
    }

    private fun isSystemDark(config: Configuration = resources.configuration): Boolean {
        return (config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }

    private fun applySystemBars(dark: Boolean) {
        val style = if (dark) {
            SystemBarStyle.dark(Color.TRANSPARENT)
        } else {
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        }
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        if (::webView.isInitialized) {
            webView.setBackgroundColor(if (dark) Color.parseColor("#080809") else Color.parseColor("#F6F5F2"))
        }
    }

    private fun requestStartForegroundServer() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !requestedNotifPermissionOnce) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                requestedNotifPermissionOnce = true
                pendingStartAfterPermission = true
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                return
            }
        }
        LocalServerService.start(this)
    }

    override fun onDestroy() {
        // Deliberately DO NOT stop LocalServerService here so the loopback server stays alive
        // in the Foreground Service while the user signs in Rabby.
        LocalServerService.setStateListener(null)
        webView.removeJavascriptInterface("EliosAndroid")
        webView.destroy()
        super.onDestroy()
    }

    private inner class AndroidBridge {
        @JavascriptInterface
        fun onThemeChanged(mode: String, isDark: Boolean) {
            currentThemeMode = mode
            runOnUiThread { applySystemBars(isDark) }
        }

        @JavascriptInterface
        fun isLocalServerRunning(): Boolean = LocalServerService.isRunning

        @JavascriptInterface
        fun getLocalServerUrl(): String = LocalServerService.currentUrl

        @JavascriptInterface
        fun toggleLocalServer(): String {
            return if (LocalServerService.isRunning) {
                runOnUiThread { LocalServerService.stop(this@MainActivity) }
                "正在停止前台保活服务…"
            } else {
                runOnUiThread { requestStartForegroundServer() }
                "正在启动前台保活服务…"
            }
        }

        @JavascriptInterface
        fun copyToClipboard(text: String) {
            runOnUiThread {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Elios Recovery URL", text))
            }
        }
    }

    /**
     * Explicit MIME handler guaranteeing .mjs files always resolve to text/javascript
     * across all Android WebView versions.
     */
    private class StrictMimeAssetsHandler(private val context: Context) : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            val clean = path.trimStart('/')
            if (clean.contains("..")) return null
            return try {
                val stream = context.assets.open(clean)
                val mime = guessMime(clean)
                WebResourceResponse(mime, "UTF-8", stream)
            } catch (_: IOException) {
                null
            }
        }

        private fun guessMime(path: String): String = when {
            path.endsWith(".mjs", true) || path.endsWith(".js", true) -> "text/javascript"
            path.endsWith(".html", true) -> "text/html"
            path.endsWith(".css", true) -> "text/css"
            path.endsWith(".txt", true) -> "text/plain"
            path.endsWith(".json", true) -> "application/json"
            path.endsWith(".svg", true) -> "image/svg+xml"
            else -> "application/octet-stream"
        }
    }
}
