import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Button } from '../../components/Button';
import {
  CARDIO_FORM_VAZIO,
  CardioFields,
  CardioForm,
  cardioToForm,
  formToCardio,
} from '../../components/CardioFields';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { MuscleButton } from '../../components/MuscleMap';
import { useAuth } from '../../lib/auth';
import { AiError, estimateWorkoutCalories, hasAIKey, SessionKcal } from '../../lib/ai/estimates';
import { CARDIO_KINDS, cardioKind, cardioResumo } from '../../lib/cardio';
import {
  addExerciseToSession,
  addSessionCardio,
  deleteSessionCardio,
  updateSessionCardio,
  addSetToExercise,
  completeSession,
  deleteSession,
  deleteSessionExercise,
  deleteSet,
  getSessionFull,
  LastPerformance,
  lastPerformances,
  renameSessionExercise,
  saveSessionAsTemplate,
  setSessionDate,
  setSessionKcal,
  TemplateSyncInfo,
  templateSyncInfo,
  updateSet,
} from '../../lib/repos/workoutSessions';
import { forgetOpenWorkout, rememberOpenWorkout } from '../../lib/openWorkout';
import { getTemplateFull } from '../../lib/repos/workoutTemplates';
import { colors, radius, spacing } from '../../lib/theme';
import { useSheetBottomPadding } from '../../lib/safeArea';
import {
  SessionCardio,
  WorkoutSessionFull,
  WorkoutSessionSet,
  WorkoutTemplateFull,
} from '../../lib/types';

/** Dicas do modelo (meta de séries/reps e explicação) ligadas ou não; vale para todos os treinos. */
const DICAS_KEY = '@fittracker/workout_tips_hidden';

/** "3 séries × 8–12 reps" a partir da meta do modelo. */
function metaTexto(sets: number, reps: string | null): string {
  const r = reps?.trim();
  const serie = `${sets} série${sets === 1 ? '' : 's'}`;
  if (!r) return serie;
  // Reps que já trazem unidade ("8 min", "30–45 s", "12 cada perna") não ganham "reps".
  return /^[\d–\-\s]+$/.test(r) ? `${serie} × ${r} reps` : `${serie} × ${r}`;
}

const fmtKg = (n: number) => String(n).replace('.', ',');
const fmtDia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const fmtData = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** "DD/MM/AAAA" (ou DD/MM, ano atual) → "AAAA-MM-DD"; null se inválida. */
function parseData(txt: string): string | null {
  const m = txt.trim().match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return null;
  const d = Number(m[1]);
  const mes = Number(m[2]);
  let a = m[3] ? Number(m[3]) : new Date().getFullYear();
  if (a < 100) a += 2000;
  const dt = new Date(a, mes - 1, d);
  if (dt.getFullYear() !== a || dt.getMonth() !== mes - 1 || dt.getDate() !== d) return null;
  return `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** "Gasto estimado: 520 kcal (musculação 310 + cardio 210)." */
function textoKcal(r: SessionKcal): string {
  const partes = r.musculacao > 0 && r.cardio > 0 ? ` (musculação ${r.musculacao} + cardio ${r.cardio})` : '';
  return `Gasto estimado: ${r.total} kcal${partes}.`;
}

/** Alert com botões que devolve a escolha (índice do botão). */
function perguntar(titulo: string, msg: string, botoes: { text: string; style?: 'cancel' | 'destructive' }[]) {
  return new Promise<number>((resolve) =>
    Alert.alert(
      titulo,
      msg,
      botoes.map((b, i) => ({ ...b, onPress: () => resolve(i) })),
      { cancelable: true, onDismiss: () => resolve(-1) }
    )
  );
}

/** Janela de exercício: incluir um novo ou renomear um existente. */
type ExForm = { mode: 'add' } | { mode: 'rename'; name: string; position: number };

export default function WorkoutSessionScreen() {
  const { id, y } = useLocalSearchParams<{ id: string; y?: string }>();
  const sessionId = Number(id);
  const router = useRouter();
  const navigation = useNavigation();
  const auth = useAuth();
  const [estimando, setEstimando] = useState(false);

  const [session, setSession] = useState<WorkoutSessionFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [exForm, setExForm] = useState<ExForm | null>(null);
  const [last, setLast] = useState<Record<string, LastPerformance>>({});
  const [exName, setExName] = useState('');
  const [exSets, setExSets] = useState('3');
  const [sync, setSync] = useState<TemplateSyncInfo>({ status: 'igual' });
  const [salvandoModelo, setSalvandoModelo] = useState(false);
  const [dataForm, setDataForm] = useState<string | null>(null);
  /** Janela de cardio: null = fechada; id null = novo. */
  const [cardioEdit, setCardioEdit] = useState<{ id: number | null } | null>(null);
  const [cardioForm, setCardioForm] = useState<CardioForm>(CARDIO_FORM_VAZIO);
  const [cardioErr, setCardioErr] = useState<Record<string, string>>({});
  const sheetBottom = useSheetBottomPadding();
  /** Modelo de onde o treino veio: dá a meta e a explicação de cada exercício. */
  const [modelo, setModelo] = useState<WorkoutTemplateFull | null>(null);
  const [dicasOcultas, setDicasOcultas] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(DICAS_KEY)
      .then((v) => setDicasOcultas(v === '1'))
      .catch(() => {});
  }, []);

  function alternarDicas() {
    const novo = !dicasOcultas;
    setDicasOcultas(novo);
    AsyncStorage.setItem(DICAS_KEY, novo ? '1' : '0').catch(() => {});
  }

  const load = useCallback(async () => {
    const s = await getSessionFull(sessionId);
    setSession(s);
    setModelo(s?.template_id ? await getTemplateFull(s.template_id) : null);
    setLast(await lastPerformances(sessionId));
    setSync(await templateSyncInfo(sessionId));
    setLoading(false);
  }, [sessionId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Lembra o treino em andamento e a altura da lista, pra voltar aqui se o Android encerrar o
  // app em segundo plano. Só esquece ao sair da tela de verdade (beforeRemove): limpar no
  // unmount apagaria a marca também quando o sistema derruba a tela.
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(Number(y) || 0);
  const scrollPendente = useRef(Number(y) || 0);
  const emAndamento = session != null && !session.completed_at;

  useEffect(() => {
    if (!emAndamento) return;
    rememberOpenWorkout(sessionId, scrollY.current);
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') rememberOpenWorkout(sessionId, scrollY.current);
    });
    return () => sub.remove();
  }, [emAndamento, sessionId]);

  useEffect(() => navigation.addListener('beforeRemove', () => void forgetOpenWorkout()), [navigation]);

  function restaurarScroll() {
    if (!scrollPendente.current) return;
    scrollRef.current?.scrollTo({ y: scrollPendente.current, animated: false });
    scrollPendente.current = 0;
  }

  /** Carga/reps da última vez para a mesma série (ou a última série anotada). */
  function sugestao(exName: string, setNumber: number) {
    const lp = last[exName];
    if (!lp) return null;
    return lp.sets.find((x) => x.set_number === setNumber) ?? lp.sets[lp.sets.length - 1];
  }

  async function toggle(setDaTela: WorkoutSessionSet, exName: string) {
    // Reps/carga digitadas vão direto pro banco, sem redesenhar a tela: relê antes de sugerir,
    // senão a carga da última vez passava por cima da que acabou de ser digitada.
    const atual = await getSessionFull(sessionId);
    const set =
      atual?.exercises.flatMap((e) => e.sets).find((x) => x.id === setDaTela.id) ?? setDaTela;
    const marcando = !setDaTela.done;
    const sug = marcando ? sugestao(exName, set.set_number) : null;
    // Marcou "feito" sem digitar: vale a carga/reps da última vez (sugerida no campo).
    await updateSet(set.id, {
      done: marcando,
      ...(sug && set.load_kg == null && sug.load_kg != null ? { load_kg: sug.load_kg } : {}),
      ...(sug && set.reps == null && sug.reps != null ? { reps: sug.reps } : {}),
    });
    await load();
  }

  async function alterarReps(set: WorkoutSessionSet, texto: string) {
    const n = texto.trim() === '' ? null : parseInt(texto, 10);
    await updateSet(set.id, { reps: Number.isNaN(n as number) ? null : n });
  }

  async function alterarCarga(set: WorkoutSessionSet, texto: string) {
    const t = texto.replace(',', '.').trim();
    const n = t === '' ? null : parseFloat(t);
    await updateSet(set.id, { load_kg: Number.isNaN(n as number) ? null : n });
  }

  /** Grava no modelo os exercícios/séries desta sessão (valem nos próximos treinos). */
  async function salvarNoModelo() {
    setSalvandoModelo(true);
    try {
      await saveSessionAsTemplate(sessionId);
      await load();
    } finally {
      setSalvandoModelo(false);
    }
  }

  function confirmarSalvarNoModelo() {
    const msg =
      sync.status === 'diferente'
        ? `Os exercícios e séries deste treino passam a valer no modelo "${sync.templateName}" — da próxima vez ele já abre assim. Os treinos já feitos não mudam.`
        : 'Cria um treino novo em "Meus treinos" com os exercícios e séries desta sessão.';
    Alert.alert('Salvar alterações', msg, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Salvar', onPress: salvarNoModelo },
    ]);
  }

  async function salvarData() {
    if (dataForm === null) return;
    const dia = parseData(dataForm);
    if (!dia) {
      Alert.alert('Data inválida', 'Use o formato DD/MM/AAAA.');
      return;
    }
    await setSessionDate(sessionId, dia);
    setDataForm(null);
    await load();
  }

  async function concluir() {
    if (!session || auth.status !== 'authed') {
      router.back();
      return;
    }
    if (session.completed_at) {
      router.back(); // editando um treino do histórico: as mudanças já ficaram gravadas
      return;
    }

    if (sync.status === 'diferente') {
      const r = await perguntar(
        'Salvar alterações no modelo?',
        `Você mudou exercícios ou séries em relação ao "${sync.templateName}". Quer que os próximos treinos já venham assim?`,
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Só neste treino' },
          { text: 'Salvar no modelo' },
        ]
      );
      if (r <= 0) return;
      if (r === 2) await saveSessionAsTemplate(sessionId);
    }

    const algumaFeita =
      session.exercises.some((ex) => ex.sets.some((s) => s.done)) || session.cardio.length > 0;
    if (!algumaFeita) {
      const r = await perguntar(
        'Nenhuma série marcada',
        'Nenhuma série foi marcada como feita. Concluir e mandar pro histórico mesmo assim?',
        [{ text: 'Voltar', style: 'cancel' }, { text: 'Concluir' }]
      );
      if (r !== 1) return;
    }
    await completeSession(sessionId);

    await estimarCalorias(session, true);
  }

  /** Resumo das séries feitas + cardio → IA → grava o total na sessão. */
  async function estimarCalorias(s: WorkoutSessionFull, saindo: boolean) {
    const sair = () => saindo && router.back();
    const exercises = s.exercises
      .map((ex) => {
        const feitas = ex.sets.filter((x) => x.done);
        if (feitas.length === 0) return null;
        return {
          name: ex.name,
          sets: feitas.length,
          reps: Math.max(0, ...feitas.map((x) => x.reps ?? 0)) || null,
          load_kg: Math.max(0, ...feitas.map((x) => x.load_kg ?? 0)) || null,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);

    if (exercises.length === 0 && s.cardio.length === 0) {
      Alert.alert(saindo ? 'Treino concluído' : 'Nada para calcular', saindo ? 'O treino foi para o histórico.' : 'Marque séries feitas ou lance um cardio.', [
        { text: 'OK', onPress: sair },
      ]);
      return;
    }
    if (auth.status !== 'authed') return;

    if (!(await hasAIKey())) {
      Alert.alert(
        'Estimar calorias',
        'Para estimar o gasto calórico com IA, entre na sua conta. O treino foi salvo mesmo assim.',
        [{ text: 'OK', onPress: sair }]
      );
      return;
    }

    setEstimando(true);
    try {
      const r = await estimateWorkoutCalories(auth.user, { name: s.name, exercises }, s.cardio);
      await setSessionKcal(sessionId, r.total);
      if (!saindo) await load();
      Alert.alert(saindo ? 'Treino concluído' : 'Calorias recalculadas', textoKcal(r), [{ text: 'OK', onPress: sair }]);
    } catch (e) {
      const msg = e instanceof AiError ? e.message : 'Não foi possível estimar as calorias agora.';
      Alert.alert('Treino salvo', `${msg} O treino foi salvo mesmo assim.`, [{ text: 'OK', onPress: sair }]);
    } finally {
      setEstimando(false);
    }
  }

  function abrirCardio(c?: SessionCardio) {
    setCardioErr({});
    setCardioForm(c ? cardioToForm(c) : CARDIO_FORM_VAZIO);
    setCardioEdit({ id: c?.id ?? null });
  }

  async function salvarCardio() {
    if (!cardioEdit) return;
    const { data, errors } = formToCardio(CARDIO_KINDS, cardioForm);
    setCardioErr(errors);
    if (!data) return;
    if (cardioEdit.id == null) await addSessionCardio(sessionId, data);
    else await updateSessionCardio(cardioEdit.id, data);
    setCardioEdit(null);
    await load();
  }

  function removerCardio(c: SessionCardio) {
    Alert.alert('Remover cardio', `Tirar "${c.name}" deste treino?`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Remover',
        style: 'destructive',
        onPress: async () => {
          await deleteSessionCardio(c.id);
          await load();
        },
      },
    ]);
  }

  function abrirNovoExercicio() {
    setExName('');
    setExSets('3');
    setExForm({ mode: 'add' });
  }

  function menuExercicio(name: string, position: number) {
    Alert.alert(name, undefined, [
      {
        text: 'Renomear',
        onPress: () => {
          setExName(name);
          setExForm({ mode: 'rename', name, position });
        },
      },
      {
        text: 'Remover exercício',
        style: 'destructive',
        onPress: () =>
          Alert.alert('Remover exercício', `Tirar "${name}" deste treino (com as séries anotadas)?`, [
            { text: 'Cancelar', style: 'cancel' },
            {
              text: 'Remover',
              style: 'destructive',
              onPress: async () => {
                await deleteSessionExercise(sessionId, name, position);
                await load();
              },
            },
          ]),
      },
      { text: 'Cancelar', style: 'cancel' },
    ]);
  }

  async function salvarExercicio() {
    if (!exForm || !exName.trim()) return;
    if (exForm.mode === 'add') {
      await addExerciseToSession(sessionId, exName, Math.min(10, parseInt(exSets, 10) || 3));
    } else {
      await renameSessionExercise(sessionId, exForm.name, exForm.position, exName);
    }
    setExForm(null);
    await load();
  }

  function removerSessao() {
    Alert.alert('Excluir treino', 'Remover esta sessão e todos os registros dela?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Excluir',
        style: 'destructive',
        onPress: async () => {
          await deleteSession(sessionId);
          router.back();
        },
      },
    ]);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!session) {
    return (
      <View style={styles.center}>
        <Text style={{ color: colors.textMuted }}>Sessão não encontrada.</Text>
      </View>
    );
  }

  const feitas = session.exercises.reduce(
    (acc, ex) => acc + ex.sets.filter((s) => s.done).length,
    0
  );
  const total = session.exercises.reduce((acc, ex) => acc + ex.sets.length, 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          title: session.name,
          headerRight: () => (
            <Pressable onPress={removerSessao} hitSlop={8}>
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
            </Pressable>
          ),
        }}
      />
      <ScrollView
        ref={scrollRef}
        onScroll={(e) => {
          scrollY.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={restaurarScroll}
        contentContainerStyle={{ padding: spacing.md, paddingBottom: 60 }}
      >
        <Card>
          <View style={styles.statusRow}>
            <View style={[styles.badge, session.completed_at ? styles.badgeDone : styles.badgeOpen]}>
              <Text style={[styles.badgeTxt, session.completed_at ? styles.badgeTxtDone : null]}>
                {session.completed_at ? 'Concluído' : 'Em andamento'}
              </Text>
            </View>
            <Pressable
              onPress={() => setDataForm(fmtData(session.performed_at))}
              hitSlop={8}
              style={styles.dateBtn}
            >
              <Ionicons name="calendar-outline" size={15} color={colors.textMuted} />
              <Text style={styles.dateTxt}>{fmtData(session.performed_at)}</Text>
              <Ionicons name="pencil" size={12} color={colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.progress}>
            {feitas}/{total} séries concluídas
          </Text>
          {session.estimated_kcal != null && (
            <Text style={styles.kcalLine}>
              ≈ {session.estimated_kcal} kcal gastas{session.cardio.length ? ' com o cardio' : ''} (estimativa IA)
            </Text>
          )}
          {session.completed_at && (
            <Pressable onPress={() => estimarCalorias(session, false)} disabled={estimando} hitSlop={8}>
              <Text style={styles.recalc}>
                {estimando ? 'Calculando…' : session.estimated_kcal != null ? 'Recalcular calorias com IA' : 'Calcular calorias com IA'}
              </Text>
            </Pressable>
          )}
        </Card>

        {modelo && (modelo.notes?.trim() || modelo.exercises.length > 0) && (
          <Card>
            <Pressable onPress={alternarDicas} hitSlop={8} style={styles.dicasHead}>
              <Ionicons name="information-circle-outline" size={16} color={colors.danger} />
              <Text style={styles.dicasTitulo}>Como fazer este treino</Text>
              <Text style={styles.dicasToggle}>{dicasOcultas ? 'Mostrar dicas' : 'Ocultar dicas'}</Text>
            </Pressable>
            {!dicasOcultas && !!modelo.notes?.trim() && (
              <Text style={styles.dicasTexto}>{modelo.notes.trim()}</Text>
            )}
          </Card>
        )}

        {sync.status !== 'igual' && session.exercises.length > 0 && (
          <Card>
            <Text style={styles.syncTxt}>
              {sync.status === 'diferente'
                ? `Este treino está diferente do modelo "${sync.templateName}". Salve para os próximos treinos já virem assim.`
                : 'Treino sem modelo. Salve para reaproveitar estes exercícios nos próximos treinos.'}
            </Text>
            <Button
              title={sync.status === 'diferente' ? 'Salvar alterações no modelo' : 'Salvar como novo treino'}
              variant="secondary"
              onPress={confirmarSalvarNoModelo}
              loading={salvandoModelo}
              style={{ marginTop: spacing.sm }}
            />
          </Card>
        )}

        {session.exercises.map((ex) => {
          const meta = modelo?.exercises.find((m) => m.name === ex.name);
          return (
          <Card key={`${ex.position}-${ex.name}`}>
            <View style={styles.exHeader}>
              <Text style={[styles.exName, { flex: 1, marginBottom: 0 }]}>{ex.name}</Text>
              <MuscleButton exerciseName={ex.name} />
              <Pressable onPress={() => menuExercicio(ex.name, ex.position)} hitSlop={10} style={styles.exMenu}>
                <Ionicons name="ellipsis-vertical" size={18} color={colors.textMuted} />
              </Pressable>
            </View>

            {meta && !dicasOcultas && (
              <Text style={styles.exDica}>
                <Text style={styles.exMeta}>Meta: {metaTexto(meta.target_sets, meta.target_reps)}</Text>
                {meta.notes?.trim() ? `. ${meta.notes.trim()}` : ''}
              </Text>
            )}

            <View style={styles.headerRow}>
              <Text style={[styles.colHead, styles.colSet]}>Série</Text>
              <Text style={[styles.colHead, styles.colInput]}>Reps</Text>
              <Text style={[styles.colHead, styles.colInput]}>Carga (kg)</Text>
              <Text style={[styles.colHead, styles.colCheck]}>Feito</Text>
            </View>

            {last[ex.name] && (
              <Text style={styles.lastLine}>
                Última vez ({fmtDia(last[ex.name].performed_at)}):{' '}
                <Text style={styles.lastVals}>
                  {last[ex.name].sets
                    .map((x) => `${x.load_kg != null ? `${fmtKg(x.load_kg)} kg` : '—'}${x.reps != null ? ` × ${x.reps}` : ''}`)
                    .join('  ·  ')}
                </Text>
              </Text>
            )}

            {ex.sets.map((set) => {
              const sug = sugestao(ex.name, set.set_number);
              return (
              <View key={set.id} style={styles.setRow}>
                <Text style={[styles.setNum, styles.colSet]}>{set.set_number}</Text>
                <TextInput
                  style={[styles.cell, styles.colInput, set.done && styles.cellDone]}
                  keyboardType="number-pad"
                  key={`r-${set.id}-${set.reps}`}
                  placeholder={sug?.reps != null ? String(sug.reps) : '—'}
                  placeholderTextColor={colors.textMuted}
                  defaultValue={set.reps?.toString() ?? ''}
                  onChangeText={(t) => alterarReps(set, t)}
                  onEndEditing={(e) => alterarReps(set, e.nativeEvent.text)}
                />
                <TextInput
                  style={[styles.cell, styles.colInput, set.done && styles.cellDone]}
                  keyboardType="decimal-pad"
                  key={`c-${set.id}-${set.load_kg}`}
                  placeholder={sug?.load_kg != null ? fmtKg(sug.load_kg) : '—'}
                  placeholderTextColor={colors.textMuted}
                  defaultValue={set.load_kg?.toString() ?? ''}
                  onChangeText={(t) => alterarCarga(set, t)}
                  onEndEditing={(e) => alterarCarga(set, e.nativeEvent.text)}
                />
                <Pressable
                  onPress={() => toggle(set, ex.name)}
                  style={[styles.colCheck, styles.checkWrap]}
                  hitSlop={6}
                >
                  <Ionicons
                    name={set.done ? 'checkmark-circle' : 'ellipse-outline'}
                    size={26}
                    color={set.done ? colors.primary : colors.textMuted}
                  />
                </Pressable>
                <Pressable onPress={() => deleteSet(set.id).then(load)} hitSlop={6} style={styles.rmSet}>
                  <Ionicons name="close" size={16} color={colors.textMuted} />
                </Pressable>
              </View>
              );
            })}

            <Pressable
              onPress={() => addSetToExercise(sessionId, ex.name, ex.position).then(load)}
              style={styles.addSet}
            >
              <Ionicons name="add" size={16} color={colors.primary} />
              <Text style={styles.addSetTxt}>Adicionar série</Text>
            </Pressable>
          </Card>
          );
        })}

        {session.exercises.length === 0 && (
          <Card>
            <Text style={{ color: colors.textMuted, textAlign: 'center' }}>
              Nenhum exercício ainda. Inclua abaixo o que você vai fazer.
            </Text>
          </Card>
        )}

        <Pressable style={styles.addEx} onPress={abrirNovoExercicio}>
          <Ionicons name="add" size={18} color={colors.primary} />
          <Text style={styles.addExTxt}>Incluir exercício</Text>
        </Pressable>

        {/* ── Cardio do treino: entra junto no cálculo de calorias da IA ── */}
        <Card>
          <View style={styles.exHeader}>
            <Ionicons name="heart-outline" size={18} color={colors.primary} />
            <Text style={[styles.exName, { flex: 1, marginBottom: 0 }]}>Cardio</Text>
          </View>
          {session.cardio.length === 0 ? (
            <Text style={styles.cardioEmpty}>
              Esteira, escada, bike… lance aqui e a IA soma tudo com a musculação ao concluir.
            </Text>
          ) : (
            session.cardio.map((c) => (
              <View key={c.id} style={styles.cardioRow}>
                <Ionicons
                  name={cardioKind(c.name)?.icon ?? 'pulse-outline'}
                  size={20}
                  color={colors.primary}
                  style={{ marginRight: spacing.sm }}
                />
                <Pressable style={{ flex: 1 }} onPress={() => abrirCardio(c)}>
                  <Text style={styles.cardioName}>{c.name}</Text>
                  <Text style={styles.cardioSub}>{cardioResumo(c)}</Text>
                </Pressable>
                <Pressable onPress={() => abrirCardio(c)} hitSlop={8} style={{ marginLeft: spacing.sm }}>
                  <Ionicons name="create-outline" size={18} color={colors.textMuted} />
                </Pressable>
                <Pressable onPress={() => removerCardio(c)} hitSlop={8} style={{ marginLeft: spacing.sm }}>
                  <Ionicons name="trash-outline" size={18} color={colors.danger} />
                </Pressable>
              </View>
            ))
          )}
          <Pressable onPress={() => abrirCardio()} style={styles.addSet}>
            <Ionicons name="add" size={16} color={colors.primary} />
            <Text style={styles.addSetTxt}>Lançar cardio</Text>
          </Pressable>
        </Card>

        <Pressable style={[styles.done, estimando && styles.doneOff]} onPress={concluir} disabled={estimando}>
          {estimando ? (
            <ActivityIndicator color={colors.bg} />
          ) : (
            <Text style={styles.doneTxt}>
              {session.completed_at ? 'Pronto' : 'Concluir treino'}
            </Text>
          )}
        </Pressable>
        {!session.completed_at && (
          <Text style={styles.hint}>
            O treino só vai para o histórico quando você tocar em Concluir. Pode sair e voltar depois:
            ele fica em andamento na aba Treinos.
          </Text>
        )}
      </ScrollView>

      <Modal visible={cardioEdit != null} animationType="slide" transparent onRequestClose={() => setCardioEdit(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
            <Text style={styles.sheetTitle}>{cardioEdit?.id ? 'Editar cardio' : 'Lançar cardio'}</Text>
            <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled">
              <CardioFields kinds={CARDIO_KINDS} value={cardioForm} onChange={setCardioForm} errors={cardioErr} />
              <Input
                label="Observações (opcional)"
                value={cardioForm.notes}
                onChangeText={(v) => setCardioForm({ ...cardioForm, notes: v })}
                placeholder='"Intervalado: 1 min a 10, 2 min a 6"'
              />
              <Text style={styles.cardioHint}>
                Mudou a velocidade no meio? Lance cada trecho separado (ex.: 10 min a 5 km/h + 10 min a 7 km/h).
              </Text>
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
              <Button title="Cancelar" variant="secondary" onPress={() => setCardioEdit(null)} style={{ flex: 1 }} />
              <Button title="Salvar" onPress={salvarCardio} style={{ flex: 1 }} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={dataForm != null} animationType="slide" transparent onRequestClose={() => setDataForm(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
            <Text style={styles.sheetTitle}>Data do treino</Text>
            <Input
              label="Dia (DD/MM/AAAA)"
              value={dataForm ?? ''}
              onChangeText={setDataForm}
              keyboardType="numbers-and-punctuation"
              placeholder="09/11/2026"
            />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title="Cancelar" variant="secondary" onPress={() => setDataForm(null)} style={{ flex: 1 }} />
              <Button title="Salvar" onPress={salvarData} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={exForm != null} animationType="slide" transparent onRequestClose={() => setExForm(null)}>
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { paddingBottom: sheetBottom }]}>
            <Text style={styles.sheetTitle}>
              {exForm?.mode === 'rename' ? 'Renomear exercício' : 'Incluir exercício'}
            </Text>
            <Input label="Nome" value={exName} onChangeText={setExName} placeholder="Ex.: Remada baixa" />
            {exForm?.mode === 'add' && (
              <Input
                label="Séries"
                value={exSets}
                onChangeText={(v) => setExSets(v.replace(/[^0-9]/g, ''))}
                keyboardType="number-pad"
                placeholder="3"
              />
            )}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title="Cancelar" variant="secondary" onPress={() => setExForm(null)} style={{ flex: 1 }} />
              <Button title="Salvar" onPress={salvarExercicio} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, borderWidth: 1 },
  badgeOpen: { borderColor: colors.textMuted },
  badgeDone: { borderColor: colors.primary, backgroundColor: colors.primary },
  badgeTxt: { color: colors.textMuted, fontSize: 11, fontWeight: '700' },
  badgeTxtDone: { color: colors.bg },
  dateBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dateTxt: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  syncTxt: { color: colors.text, fontSize: 13, lineHeight: 19 },
  hint: { color: colors.textMuted, fontSize: 12, textAlign: 'center', marginTop: spacing.sm, lineHeight: 17 },
  progress: { color: colors.primary, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  kcalLine: { color: colors.textMuted, fontSize: 13, textAlign: 'center', marginTop: 4 },
  recalc: { color: colors.primary, fontSize: 13, fontWeight: '600', textAlign: 'center', marginTop: 6 },
  cardioEmpty: { color: colors.textMuted, fontSize: 13, lineHeight: 18, marginBottom: 4 },
  cardioRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  cardioName: { color: colors.text, fontSize: 15, fontWeight: '700' },
  cardioSub: { color: colors.textMuted, fontSize: 13, marginTop: 2 },
  cardioHint: { color: colors.textMuted, fontSize: 12, lineHeight: 17, marginBottom: spacing.sm },
  lastLine: { color: colors.textMuted, fontSize: 12, marginBottom: spacing.sm },
  lastVals: { color: colors.primary, fontWeight: '700' },
  exHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  exMenu: { paddingLeft: 2 },
  exDica: { color: colors.danger, fontSize: 12, lineHeight: 17, marginBottom: spacing.sm },
  exMeta: { fontWeight: '700' },
  dicasHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dicasTitulo: { flex: 1, color: colors.danger, fontWeight: '700', fontSize: 13 },
  dicasToggle: { color: colors.textMuted, fontSize: 12 },
  dicasTexto: { color: colors.danger, fontSize: 12, lineHeight: 18, marginTop: spacing.sm },
  addEx: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed',
    borderRadius: radius.md, paddingVertical: 12, marginBottom: spacing.md,
  },
  addExTxt: { color: colors.primary, fontSize: 14, fontWeight: '600', marginLeft: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
  },
  sheetTitle: { color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: spacing.md },
  exName: { color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: spacing.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  colHead: { color: colors.textMuted, fontSize: 11, fontWeight: '600' },
  colSet: { width: 44 },
  colInput: { flex: 1, textAlign: 'center' },
  colCheck: { width: 40, alignItems: 'center' },
  setRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  setNum: { color: colors.text, fontSize: 14, fontWeight: '700' },
  cell: {
    backgroundColor: colors.surface, color: colors.text, borderRadius: radius.sm ?? 8,
    borderWidth: 1, borderColor: colors.border, paddingVertical: 8, marginHorizontal: 4, fontSize: 15,
  },
  cellDone: { borderColor: colors.primary },
  checkWrap: { alignItems: 'center' },
  rmSet: { paddingLeft: 4 },
  addSet: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginTop: 4, padding: 4 },
  addSetTxt: { color: colors.primary, fontSize: 13, fontWeight: '600', marginLeft: 2 },
  done: {
    backgroundColor: colors.primary, borderRadius: 999, paddingVertical: 15,
    alignItems: 'center', marginTop: spacing.lg,
  },
  doneOff: { opacity: 0.7 },
  doneTxt: { color: colors.bg, fontWeight: '800', fontSize: 16 },
});
