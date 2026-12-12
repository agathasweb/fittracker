package expo.modules.fittrackeralarm

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Um alarme de remédios/suplementos, persistido pra sobreviver a reboot. Agrupa tudo que
 * vence no mesmo horário (um alarme só, "Tomei todos"). weekday: 0 = todo dia;
 * 1..7 = Calendar.SUNDAY..SATURDAY (semanal). kind: "alarm" (despertador em tela cheia) ou
 * "notify" (notificação comum, ex.: lembrete de água).
 */
data class Alarm(
  val id: String,
  val hour: Int,
  val minute: Int,
  val weekday: Int,
  val title: String,
  val body: String,
  val medicationIds: IntArray,
  val kind: String = KIND_ALARM,
  /**
   * Um item por suplemento do horário (v0.6+). `slot` = qual dose do dia é esta (1 = primeira):
   * na hora de tocar, o item some se o suplemento já tem `slot` tomadas hoje. Vazio em alarmes
   * gravados por versões antigas do JS: aí toca sempre, como antes.
   */
  val items: List<Item> = emptyList(),
  /** Começo do título ("07:00 · Gutto · "), pra refazer o título só com o que falta. */
  val titlePrefix: String? = null,
) {
  data class Item(val id: Int, val slot: Int, val line: String, val name: String) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("slot", slot).put("line", line).put("name", name)

    companion object {
      fun fromJson(o: JSONObject) = Item(
        id = o.getInt("id"),
        slot = o.optInt("slot", 1).coerceAtLeast(1),
        line = o.optString("line", ""),
        name = o.optString("name", ""),
      )
    }
  }

  fun toJson(): JSONObject = JSONObject()
    .put("id", id)
    .put("hour", hour)
    .put("minute", minute)
    .put("weekday", weekday)
    .put("title", title)
    .put("body", body)
    .put("medicationIds", JSONArray(medicationIds.toList()))
    .put("kind", kind)
    .put("items", JSONArray().also { arr -> items.forEach { arr.put(it.toJson()) } })
    .apply { if (titlePrefix != null) put("titlePrefix", titlePrefix) }

  companion object {
    const val KIND_ALARM = "alarm"
    const val KIND_NOTIFY = "notify"

    fun fromJson(o: JSONObject): Alarm {
      val ids = o.optJSONArray("medicationIds")
      val its = o.optJSONArray("items")
      return Alarm(
        id = o.getString("id"),
        hour = o.getInt("hour"),
        minute = o.getInt("minute"),
        weekday = o.optInt("weekday", 0),
        title = o.optString("title", "Hora dos remédios"),
        body = o.optString("body", ""),
        medicationIds = if (ids != null) IntArray(ids.length()) { ids.getInt(it) } else IntArray(0),
        kind = o.optString("kind", KIND_ALARM),
        items = if (its != null) (0 until its.length()).map { Item.fromJson(its.getJSONObject(it)) } else emptyList(),
        titlePrefix = if (o.has("titlePrefix")) o.optString("titlePrefix") else null,
      )
    }
  }
}

object AlarmStore {
  private const val PREFS = "fittracker_alarms"
  private const val KEY = "alarms"

  fun load(ctx: Context): List<Alarm> {
    val raw = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
      ?: return emptyList()
    return try {
      val arr = JSONArray(raw)
      (0 until arr.length()).map { Alarm.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) {
      emptyList()
    }
  }

  fun save(ctx: Context, alarms: List<Alarm>) {
    val arr = JSONArray()
    alarms.forEach { arr.put(it.toJson()) }
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, arr.toString()).apply()
  }
}
