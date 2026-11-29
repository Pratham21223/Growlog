package dev.growlog

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.enableEdgeToEdge
import java.io.File

class MainActivity : TauriActivity() {
  private var multicastLock: WifiManager.MulticastLock? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Android filters multicast packets unless an app holds a multicast lock.
    // mDNS discovery of the Growlog desktop needs both sending and receiving.
    val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    multicastLock = wifi.createMulticastLock("growlog-mdns").apply {
      setReferenceCounted(false)
      acquire()
    }

    handleOpenIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleOpenIntent(intent)
  }

  override fun onDestroy() {
    multicastLock?.let { lock ->
      if (lock.isHeld) lock.release()
    }
    multicastLock = null
    super.onDestroy()
  }

  private fun displayName(uri: Uri): String? {
    if (uri.scheme == "content") {
      contentResolver.query(
        uri,
        arrayOf(OpenableColumns.DISPLAY_NAME),
        null,
        null,
        null,
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (index >= 0) return cursor.getString(index)
        }
      }
    }
    return uri.lastPathSegment
  }

  private fun handleOpenIntent(intent: Intent?) {
    if (intent?.action != Intent.ACTION_VIEW) return
    val uri = intent.data ?: return
    val mime = intent.type ?: contentResolver.getType(uri) ?: ""
    val name = displayName(uri) ?: ""
    val lowerName = name.lowercase()
    val markdown =
      lowerName.endsWith(".md") ||
        lowerName.endsWith(".markdown") ||
        mime.contains("markdown", ignoreCase = true)
    if (!markdown) return

    val imports = File(filesDir, "imports").apply { mkdirs() }
    val target = File(imports, "opened-${System.currentTimeMillis()}.md")
    try {
      val input = contentResolver.openInputStream(uri)
        ?: File(uri.path ?: return).inputStream()
      input.use { source ->
        target.outputStream().use { destination ->
          source.copyTo(destination, 64 * 1024)
        }
      }
      if (target.length() > 5L * 1024L * 1024L) {
        target.delete()
        return
      }
      File(filesDir, "pending-open-note.txt").writeText(target.absolutePath)
    } catch (_: Exception) {
      target.delete()
    }
  }
}
