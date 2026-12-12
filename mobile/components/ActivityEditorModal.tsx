import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as ia from '../lib/ai/estimates';
import { CARDIO_KINDS, CardioKind, cardioNomeIA } from '../lib/cardio';
import { createActivity, updateActivity } from '../lib/repos/activities';
import { colors, radius, spacing } from '../lib/theme';
import { useSheetBottomPadding } from '../lib/safeArea';
import { Activity, User } from '../lib/types';
import { Button } from './Button';
import { CARDIO_FORM_VAZIO, CardioFields, CardioForm, cardioToForm, formToCardio } from './CardioFields';
import { Input } from './Input';

type Props = {
  visible: boolean;
  user: User;
  /** Atividade a corrigir; sem ela, o modal cadastra uma nova. */
  activity?: Activity | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

/** Cardio (com esteira/escada) + as atividades que já existiam. */
const KINDS: CardioKind[] = [
  ...CARDIO_KINDS,
  { name: 'Natação', icon: 'water-outline', distance: true },
  { name: 'Musculação', icon: 'barbell-outline' },
  { name: 'Funcional', icon: 'fitness-outline' },
];

export function ActivityEditorModal({ visible, user, activity, onClose, onSaved }: Props) {
  const sheetBottom = useSheetBottomPadding();
  const [form, setForm] = useState<CardioForm>(CARDIO_FORM_VAZIO);
  const [kcal, setKcal] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!visible) return;
    setForm(activity ? cardioToForm(activity) : CARDIO_FORM_VAZIO);
    setKcal(activity ? String(activity.kcal) : '');
    setErrors({});
  }, [visible, activity]);

  async function calcWithAI() {
    const { data, errors: e } = formToCardio(KINDS, form);
    if (!data) {
      setErrors(e);
      Alert.alert('Faltam dados', 'Escolha o tipo e informe a duração para estimar o gasto.');
      return;
    }
    const intensidade = [
      data.speed_kmh ? `velocidade ${data.speed_kmh} km/h` : '',
      data.incline_pct ? `inclinação ${data.incline_pct}%` : '',
      data.level ? `nível ${data.level}` : '',
    ]
      .filter(Boolean)
      .join(', ');

    setAiLoading(true);
    try {
      const estimated = await ia.estimateActivityCalories(
        user,
        cardioNomeIA(data.name) + (data.notes ? ` (${data.notes})` : ''),
        data.duration_min,
        data.distance_km ?? null,
        intensidade || null
      );
      setKcal(String(estimated));
    } catch (e: any) {
      if (e?.code === 'NO_KEY') {
        Alert.alert('Entre na sua conta', 'Entre na sua conta para usar a IA.');
      } else {
        Alert.alert('IA', e?.message ?? 'Erro ao consultar a IA.');
      }
    } finally {
      setAiLoading(false);
    }
  }

  async function save() {
    const { data, errors: e } = formToCardio(KINDS, form);
    const k = Number(kcal.replace(',', '.'));
    if (!kcal.trim() || !Number.isFinite(k) || k < 0) e.kcal = 'Informe ou calcule as calorias';
    setErrors(e);
    if (!data || Object.keys(e).length) return;

    setSaving(true);
    try {
      const dados = {
        name: data.name,
        duration_min: data.duration_min,
        distance_km: data.distance_km ?? null,
        kcal: k,
        notes: data.notes ?? null,
        speed_kmh: data.speed_kmh ?? null,
        incline_pct: data.incline_pct ?? null,
        level: data.level ?? null,
      };
      if (activity) await updateActivity(activity.id, dados);
      else await createActivity({ user_id: user.id, ...dados });
      await onSaved();
    } catch (err: any) {
      Alert.alert('Erro', err?.message ?? 'Falha ao salvar atividade.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={[styles.modal, { paddingBottom: sheetBottom }]}>
          <Text style={styles.title}>{activity ? 'Editar atividade' : 'Nova atividade'}</Text>
          <ScrollView style={{ maxHeight: 560 }} keyboardShouldPersistTaps="handled">
            <CardioFields kinds={KINDS} value={form} onChange={setForm} errors={errors} />

            <Button
              title={aiLoading ? 'Calculando…' : 'Calcular calorias com IA'}
              onPress={calcWithAI}
              loading={aiLoading}
              variant="secondary"
              style={{ marginBottom: spacing.md }}
            />

            <Input
              label="Calorias queimadas (kcal)"
              value={kcal}
              onChangeText={setKcal}
              keyboardType="numeric"
              error={errors.kcal}
              placeholder="180"
            />

            <Input
              label="Observações (opcional)"
              value={form.notes}
              onChangeText={(v) => setForm({ ...form, notes: v })}
              placeholder='"Intervalado 1 min forte / 2 min leve"'
              multiline
              numberOfLines={2}
              textAlignVertical="top"
            />
          </ScrollView>
          <View style={styles.btns}>
            <Button title="Cancelar" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button title="Salvar" onPress={save} loading={saving} style={{ flex: 1 }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modal: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    paddingBottom: spacing.xl,
    borderWidth: 1,
    borderColor: colors.border,
  },
  title: { color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: spacing.md },
  btns: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
});
