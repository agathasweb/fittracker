package expo.modules.fittrackeralarm

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Registra a tomada direto no banco do app (mesmo arquivo do expo-sqlite), pra o "Tomei"
 * funcionar com o celular bloqueado e o app fechado. Horário local, igual ao nowISO() do JS.
 */
object IntakeWriter {
  private const val DB = "fittracker.db"

  fun record(ctx: Context, medicationIds: IntArray): Boolean {
    val file = File(ctx.filesDir, "SQLite" + File.separator + DB)
    val ids = medicationIds.filter { it > 0 }
    if (!file.exists() || ids.isEmpty()) return false
    return try {
      val db = SQLiteDatabase.openDatabase(
        file.path, null,
        SQLiteDatabase.OPEN_READWRITE or SQLiteDatabase.ENABLE_WRITE_AHEAD_LOGGING,
      )
      try {
        val now = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        db.beginTransaction()
        try {
          for (id in ids) {
            db.execSQL(
              "INSERT INTO medication_intakes (medication_id, taken_at) VALUES (?, ?)",
              arrayOf<Any>(id, now),
            )
          }
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
      } finally {
        db.close()
      }
      true
    } catch (e: Exception) {
      Log.w("FittrackerAlarm", "Falha ao registrar tomada", e)
      false
    }
  }
}

/**
 * Quantas tomadas cada suplemento já tem HOJE (dia local), pra o alarme não tocar o que já
 * foi marcado no app. Somente leitura. Erro ou banco ausente → mapa vazio (toca como antes:
 * melhor tocar à toa do que deixar de avisar).
 */
object IntakeReader {
  private const val DB = "fittracker.db"

  fun countToday(ctx: Context, medicationIds: Collection<Int>): Map<Int, Int> {
    val ids = medicationIds.filter { it > 0 }.distinct()
    val file = File(ctx.filesDir, "SQLite" + File.separator + DB)
    if (!file.exists() || ids.isEmpty()) return emptyMap()
    return try {
      val db = SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY)
      try {
        // taken_at é gravado em horário local ("yyyy-MM-dd HH:mm:ss"), então compara com o dia local.
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        val marks = ids.joinToString(",") { "?" }
        val args = (ids.map { it.toString() } + today).toTypedArray()
        val out = HashMap<Int, Int>()
        db.rawQuery(
          "SELECT medication_id, COUNT(*) FROM medication_intakes " +
            "WHERE medication_id IN ($marks) AND date(taken_at) = ? GROUP BY medication_id",
          args,
        ).use { c -> while (c.moveToNext()) out[c.getInt(0)] = c.getInt(1) }
        out
      } finally {
        db.close()
      }
    } catch (e: Exception) {
      Log.w("FittrackerAlarm", "Falha ao ler tomadas de hoje", e)
      emptyMap()
    }
  }
}
