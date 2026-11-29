package dev.growlog

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import java.io.File

/**
 * Small exported entry point for Android "Open with" intents. It copies the
 * selected Markdown file into the app's private files and then brings the main
 * Tauri activity to the front. The web app picks the pending path up through
 * the take_pending_open_note command, avoiding TauriActivity's final
 * onNewIntent lifecycle method.
 */
class MarkdownOpenActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    copyIntent(intent)
    val launch = Intent(this, MainActivity::class.java).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    }
    startActivity(launch)
    finish()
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

  private fun copyIntent(intent: Intent?) {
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
      File(applicationInfo.dataDir, "pending-open-note.txt").writeText(target.absolutePath)
    } catch (_: Exception) {
      target.delete()
    }
  }
}
