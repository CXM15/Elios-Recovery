package com.elios.recovery

import android.content.Context
import java.io.BufferedInputStream
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Minimal loopback-only (127.0.0.1) HTTP static server for assets/dist/.
 * Enables opening the exact same local Elios Recovery UI in Rabby Mobile's DApp browser.
 */
class LocalDistServer(private val context: Context) {

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private var pool: ExecutorService? = null
    @Volatile
    private var port: Int = 8787

    fun isRunning(): Boolean = running.get()

    fun getUrl(): String = "http://127.0.0.1:$port/"

    @Synchronized
    fun start(): Boolean {
        if (running.get()) return true
        val loopback = InetAddress.getByName("127.0.0.1")
        val socket = try {
            ServerSocket(8787, 16, loopback)
        } catch (_: Exception) {
            try {
                ServerSocket(0, 16, loopback)
            } catch (_: Exception) {
                return false
            }
        }
        serverSocket = socket
        port = socket.localPort
        running.set(true)
        pool = Executors.newCachedThreadPool()

        acceptThread = Thread {
            while (running.get()) {
                try {
                    val client = socket.accept()
                    pool?.execute { handleClient(client) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }.apply {
            name = "EliosLoopbackServer"
            isDaemon = true
            start()
        }
        return true
    }

    @Synchronized
    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        pool?.shutdownNow()
        pool = null
        acceptThread = null
    }

    private fun handleClient(socket: Socket) {
        socket.use { client ->
            try {
                client.soTimeout = 5000
                val reader = BufferedReader(InputStreamReader(client.getInputStream()))
                val requestLine = reader.readLine() ?: return
                val parts = requestLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase()
                if (method != "GET" && method != "HEAD") {
                    writeSimple(client.getOutputStream(), 405, "Method Not Allowed")
                    return
                }
                // Drain headers
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                }

                val rawPath = parts[1].substringBefore('?').substringBefore('#')
                val rel = when (rawPath) {
                    "", "/" -> "index.html"
                    else -> rawPath.trimStart('/')
                }

                if (rel.contains("..") || rel.contains('\\') || !ALLOWED_FILES.contains(rel)) {
                    writeSimple(client.getOutputStream(), 404, "Not Found")
                    return
                }

                val bytes = context.assets.open("dist/$rel").use { BufferedInputStream(it).readBytes() }
                val mime = when {
                    rel.endsWith(".mjs") || rel.endsWith(".js") -> "text/javascript; charset=utf-8"
                    rel.endsWith(".html") -> "text/html; charset=utf-8"
                    rel.endsWith(".css") -> "text/css; charset=utf-8"
                    rel.endsWith(".txt") -> "text/plain; charset=utf-8"
                    else -> "application/octet-stream"
                }

                val headers = buildString {
                    append("HTTP/1.1 200 OK\r\n")
                    append("Content-Type: $mime\r\n")
                    append("Content-Length: ${bytes.size}\r\n")
                    append("Cache-Control: no-store\r\n")
                    append("X-Content-Type-Options: nosniff\r\n")
                    append("Connection: close\r\n\r\n")
                }
                val out = client.getOutputStream()
                out.write(headers.toByteArray(Charsets.UTF_8))
                if (method == "GET") {
                    out.write(bytes)
                }
                out.flush()
            } catch (_: Exception) {
            }
        }
    }

    private fun writeSimple(out: OutputStream, code: Int, text: String) {
        val body = text.toByteArray(Charsets.UTF_8)
        val headers = "HTTP/1.1 $code $text\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n"
        out.write(headers.toByteArray(Charsets.UTF_8))
        out.write(body)
        out.flush()
    }

    companion object {
        private val ALLOWED_FILES = setOf(
            "index.html",
            "styles.css",
            "ui.mjs",
            "app.mjs",
            "chain.mjs",
            "simulation-runtime.mjs",
            "entrypoint-simulations-license.txt"
        )
    }
}
