package com.elios.recovery

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Foreground Service keeping the loopback-only (127.0.0.1) static server alive
 * when the user switches to Rabby Mobile's DApp browser.
 */
class LocalServerService : Service() {

    private var server: LocalDistServer? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopServerAndSelf("本地静态服务已停止。")
                return START_NOT_STICKY
            }
            ACTION_START, null -> {
                startServerInForeground()
                return START_NOT_STICKY
            }
            else -> return START_NOT_STICKY
        }
    }

    private fun startServerInForeground() {
        val currentServer = server ?: LocalDistServer(applicationContext).also { server = it }

        // Promote to foreground immediately to comply with Android 12+/14+/15 FGS timing rules.
        val initialNotification = buildNotification(currentServer.getUrl())
        promoteForeground(initialNotification)

        val started = currentServer.isRunning() || currentServer.start()
        if (!started) {
            updateState(
                running = false,
                url = DEFAULT_URL,
                message = "本地服务启动失败，请重试。"
            )
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }

        val boundUrl = currentServer.getUrl()
        // Refresh notification with the final bound loopback URL.
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification(boundUrl))

        updateState(
            running = true,
            url = boundUrl,
            message = "前台保活服务已运行（仅限本机 127.0.0.1），切到 Rabby 不会掉线，可在通知栏随时停止。"
        )
    }

    private fun stopServerAndSelf(message: String) {
        server?.stop()
        server = null
        updateState(running = false, url = DEFAULT_URL, message = message)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun promoteForeground(notification: Notification) {
        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "本地 DApp 静态服务",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "切换至 Rabby 钱包签名时保持 127.0.0.1 本地页面存活"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun buildNotification(url: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            100,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, LocalServerService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            101,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_server)
            .setContentTitle("Elios 本地服务运行中")
            .setContentText("仅限本机访问：$url")
            .setStyle(
                NotificationCompat.BigTextStyle()
                    .bigText("仅限本机访问：$url\n保持此通知运行即可在 Rabby DApp 浏览器中访问，使用完毕可点下方停止。")
            )
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openPending)
            .addAction(0, "停止服务", stopPending)
            .build()
    }

    override fun onDestroy() {
        server?.stop()
        server = null
        if (isRunning) {
            updateState(running = false, url = DEFAULT_URL, message = "本地静态服务已停止。")
        }
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "elios_local_server_channel"
        private const val NOTIFICATION_ID = 9991
        private const val DEFAULT_URL = "http://127.0.0.1:8787/"

        const val ACTION_START = "com.elios.recovery.action.START_LOCAL_SERVER"
        const val ACTION_STOP = "com.elios.recovery.action.STOP_LOCAL_SERVER"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentUrl: String = DEFAULT_URL
            private set

        @Volatile
        private var stateListener: ((Boolean, String, String) -> Unit)? = null

        fun setStateListener(listener: ((Boolean, String, String) -> Unit)?) {
            stateListener = listener
        }

        private fun updateState(running: Boolean, url: String, message: String) {
            isRunning = running
            currentUrl = url
            stateListener?.invoke(running, url, message)
        }

        fun start(context: Context) {
            val intent = Intent(context, LocalServerService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, LocalServerService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }
    }
}
