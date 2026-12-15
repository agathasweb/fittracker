import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDb } from './db';

/**
 * Treino que estava aberto na tela (pedido do Gutto, 15/12/2026).
 *
 * O Android encerra o app em segundo plano quando quer memória (o HyperOS faz isso o tempo
 * todo), e na volta ele abre do zero, na tela inicial. Guardamos qual treino estava aberto e
 * em que altura da lista, pra `app/index.tsx` devolver a pessoa ao mesmo ponto.
 * Quem sai da tela de propósito (voltar, concluir, excluir) apaga a marca.
 */
const KEY = '@fittracker/open_workout';

/** Passou disso, não é mais "voltar ao treino": abre na tela inicial como sempre. */
const VALIDADE_MS = 1000 * 60 * 60 * 6;

type OpenWorkout = { sessionId: number; scrollY: number; savedAt: number };

async function ler(): Promise<OpenWorkout | null> {
  try {
    const bruto = await AsyncStorage.getItem(KEY);
    return bruto ? (JSON.parse(bruto) as OpenWorkout) : null;
  } catch {
    return null;
  }
}

export async function rememberOpenWorkout(sessionId: number, scrollY: number): Promise<void> {
  const v: OpenWorkout = { sessionId, scrollY: Math.max(0, Math.round(scrollY)), savedAt: Date.now() };
  await AsyncStorage.setItem(KEY, JSON.stringify(v)).catch(() => {});
}

export async function forgetOpenWorkout(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => {});
}

/** Treino a reabrir: recente, ainda em andamento e do perfil ativo. Nunca lança erro. */
export async function getWorkoutToResume(
  userId: number
): Promise<{ sessionId: number; scrollY: number } | null> {
  try {
    const v = await ler();
    if (!v) return null;
    if (Date.now() - v.savedAt <= VALIDADE_MS) {
      const db = await getDb();
      const s = await db.getFirstAsync<{ id: number }>(
        'SELECT id FROM workout_sessions WHERE id = ? AND user_id = ? AND completed_at IS NULL',
        v.sessionId,
        userId
      );
      if (s) return { sessionId: s.id, scrollY: v.scrollY };
    }
    await forgetOpenWorkout();
  } catch (e) {
    console.warn('não deu para retomar o treino aberto:', e);
  }
  return null;
}
