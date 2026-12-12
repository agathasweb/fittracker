package expo.modules.fittrackeralarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    val id = intent.getStringExtra(AlarmScheduler.EXTRA_ID) ?: return
    val title = intent.getStringExtra(AlarmScheduler.EXTRA_TITLE) ?: "Hora dos remédios"
    val body = intent.getStringExtra(AlarmScheduler.EXTRA_BODY) ?: ""
    val meds = intent.getIntArrayExtra(AlarmScheduler.EXTRA_MEDS) ?: IntArray(0)

    when (intent.action) {
      AlarmScheduler.ACTION_FIRE -> {
        val notify = intent.getStringExtra(AlarmScheduler.EXTRA_KIND) == Alarm.KIND_NOTIFY
        // Disparo único: agenda a próxima ocorrência (antes de qualquer retorno antecipado).
        if (!id.startsWith("snooze:")) AlarmScheduler.rescheduleAll(ctx)
        // O que já foi marcado como tomado hoje sai do alarme; se não sobrar nada, não toca.
        val f = if (notify) null else pendente(ctx, id, meds)
        if (f != null && f.meds.isEmpty()) return
        val t = f?.title ?: title
        val b = f?.body ?: body
        if (notify) {
          AlarmNotifier.showSimple(ctx, id, t, b)
        } else {
          AlarmNotifier.show(ctx, id, t, b, f?.meds ?: meds)
        }
        WatchPush.send(ctx, goAsync(), t, b)
        if (!notify) WatchPush.scheduleRepeat(ctx, id, t, b)
      }
      WatchPush.ACTION_REPEAT -> {
        // Para sozinho quando o alarme some (Tomei, Adiar, dispensado ou os 10 min de timeout).
        if (AlarmNotifier.isActive(ctx, id)) {
          WatchPush.send(ctx, goAsync(), title, body)
          WatchPush.scheduleRepeat(ctx, id, title, body)
        }
      }
      AlarmNotifier.ACTION_TAKEN -> {
        AlarmNotifier.dismiss(ctx, id)
        val ok = IntakeWriter.record(ctx, meds)
        if (meds.isNotEmpty()) {
          Toast.makeText(ctx, if (ok) "Tomada registrada" else "Abra o app para registrar", Toast.LENGTH_SHORT).show()
        }
      }
      AlarmNotifier.ACTION_SNOOZE -> {
        AlarmNotifier.dismiss(ctx, id)
        AlarmScheduler.snooze(ctx, baseId(id), title, body, meds)
      }
      AlarmNotifier.ACTION_DISMISS -> AlarmNotifier.dismiss(ctx, id)
    }
  }

  private class Filtrado(val title: String, val body: String, val meds: IntArray)

  /**
   * Tira do alarme os suplementos que já têm, hoje, tantas tomadas quanto a dose deste horário
   * (ex.: o de 20:00 de quem toma 2x ao dia só some com 2 tomadas). Vale também pro adiado.
   * null = sem como filtrar (alarme gravado pelo JS antigo, teste): toca como veio.
   */
  private fun pendente(ctx: Context, id: String, meds: IntArray): Filtrado? {
    if (meds.isEmpty()) return null
    val base = AlarmStore.load(ctx).find { it.id == baseId(id) } ?: return null
    val itens = base.items.filter { it.id in meds }
    if (itens.isEmpty()) return null
    val tomadas = IntakeReader.countToday(ctx, itens.map { it.id })
    val faltam = itens.filter { (tomadas[it.id] ?: 0) < it.slot }
    if (faltam.size == itens.size) return null // nada tomado: mantém o texto original
    if (faltam.isEmpty()) return Filtrado("", "", IntArray(0))
    val pre = base.titlePrefix ?: ""
    return Filtrado(
      title = if (faltam.size > 1) "${pre}Hora dos lembretes" else pre + faltam[0].name,
      body = faltam.joinToString("\n") { it.line.ifBlank { it.name } },
      meds = faltam.map { it.id }.toIntArray(),
    )
  }

  companion object {
    /** Adiar de novo um alarme já adiado não deve virar "snooze:snooze:...". */
    fun baseId(id: String) = id.removePrefix("snooze:")
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    AlarmScheduler.rescheduleAll(ctx)
  }
}
