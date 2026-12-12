import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  CardioData,
  CardioKind,
  fmtNum,
  INCLINE_OPTIONS,
  parseNum,
  SPEED_OPTIONS,
} from '../lib/cardio';
import { colors, radius, spacing } from '../lib/theme';
import { Input } from './Input';

/** Valores do formulário como texto (o usuário digita com vírgula). */
export type CardioForm = {
  name: string;
  duration: string;
  speed: string;
  incline: string;
  level: string;
  distance: string;
  notes: string;
};

export const CARDIO_FORM_VAZIO: CardioForm = {
  name: '',
  duration: '',
  speed: '',
  incline: '',
  level: '',
  distance: '',
  notes: '',
};

const txt = (n: number | null | undefined) => (n != null && n > 0 ? fmtNum(n) : '');

export function cardioToForm(c: CardioData): CardioForm {
  return {
    name: c.name,
    duration: c.duration_min ? String(c.duration_min) : '',
    speed: txt(c.speed_kmh),
    incline: txt(c.incline_pct),
    level: txt(c.level),
    distance: txt(c.distance_km),
    notes: c.notes ?? '',
  };
}

export function kindOf(kinds: CardioKind[], name: string): CardioKind | null {
  const n = name.trim().toLowerCase();
  return kinds.find((k) => k.name.toLowerCase() === n) ?? null;
}

/** Distância estimada pela velocidade × tempo (esteira), quando não foi digitada. */
export function distanciaEstimada(f: CardioForm): number | null {
  const v = parseNum(f.speed);
  const d = parseNum(f.duration);
  if (!v || !d) return null;
  return Math.round(((v * d) / 60) * 100) / 100;
}

/**
 * Converte o formulário em dados (só os campos que o tipo usa). Tipo livre (nome digitado):
 * guarda o que foi preenchido. Erros por campo em `errors`.
 */
export function formToCardio(
  kinds: CardioKind[],
  f: CardioForm
): { data: CardioData | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const k = kindOf(kinds, f.name);
  if (!f.name.trim()) errors.name = 'Escolha ou digite o tipo';
  const dur = parseNum(f.duration);
  if (!dur) errors.duration = 'Minutos, maior que 0';
  if (Object.keys(errors).length) return { data: null, errors };
  const usa = (campo: 'speed' | 'incline' | 'level' | 'distance') => (k ? !!k[campo] : true);
  const speed = usa('speed') ? parseNum(f.speed) : null;
  const distTyped = usa('distance') ? parseNum(f.distance) : null;
  return {
    errors,
    data: {
      name: f.name.trim(),
      duration_min: dur!,
      speed_kmh: speed,
      incline_pct: usa('incline') ? parseNum(f.incline) : null,
      level: usa('level') ? parseNum(f.level) : null,
      distance_km: distTyped ?? (usa('distance') && speed ? distanciaEstimada(f) : null),
      notes: f.notes.trim() || null,
    },
  };
}

type Props = {
  kinds: CardioKind[];
  value: CardioForm;
  onChange: (f: CardioForm) => void;
  errors?: Record<string, string>;
};

/** Tipo (chips), duração e os campos de intensidade do tipo escolhido. */
export function CardioFields({ kinds, value: f, onChange, errors = {} }: Props) {
  const k = kindOf(kinds, f.name);
  const set = (patch: Partial<CardioForm>) => onChange({ ...f, ...patch });
  const livre = !k;
  const distAuto = !f.distance.trim() ? distanciaEstimada(f) : null;

  return (
    <View>
      <Text style={styles.fieldLabel}>Tipo</Text>
      <View style={styles.presetGrid}>
        {kinds.map((p) => {
          const active = k?.name === p.name;
          return (
            <Pressable
              key={p.name}
              onPress={() => set({ name: p.name })}
              style={[styles.preset, active && styles.presetActive]}
            >
              <Ionicons name={p.icon} size={18} color={active ? colors.bg : colors.text} />
              <Text style={[styles.presetText, active && styles.presetTextActive]}>{p.name}</Text>
            </Pressable>
          );
        })}
      </View>

      <Input
        label="Nome"
        value={f.name}
        onChangeText={(v) => set({ name: v })}
        error={errors.name}
        placeholder='Ou digite: "Remo", "Pular corda"…'
      />

      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <Input
            label="Duração (min)"
            value={f.duration}
            onChangeText={(v) => set({ duration: v })}
            keyboardType="numeric"
            error={errors.duration}
            placeholder="30"
          />
        </View>
        {(livre || k?.distance) && (
          <View style={{ flex: 1 }}>
            <Input
              label="Distância (km)"
              value={f.distance}
              onChangeText={(v) => set({ distance: v })}
              keyboardType="numeric"
              placeholder={distAuto ? `≈ ${fmtNum(distAuto)}` : 'opcional'}
            />
          </View>
        )}
      </View>

      {k?.speed && (
        <NumberChips
          label="Velocidade da esteira (km/h)"
          options={SPEED_OPTIONS}
          value={f.speed}
          onChange={(v) => set({ speed: v })}
          decimal
        />
      )}
      {k?.incline && (
        <NumberChips
          label="Inclinação (%)"
          options={INCLINE_OPTIONS}
          value={f.incline}
          onChange={(v) => set({ incline: v })}
          decimal
        />
      )}
      {k?.level && (
        <NumberChips
          label={k.levelLabel ?? 'Nível'}
          options={k.levelOptions ?? []}
          value={f.level}
          onChange={(v) => set({ level: v })}
        />
      )}
    </View>
  );
}

/** Chips com valores comuns (rolagem lateral) + campo para digitar outro valor. */
export function NumberChips({
  label,
  options,
  value,
  onChange,
  decimal,
}: {
  label: string;
  options: number[];
  value: string;
  onChange: (v: string) => void;
  decimal?: boolean;
}) {
  const atual = parseNum(value);
  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.chipsRow}>
        <TextInput
          style={styles.chipInput}
          value={value}
          onChangeText={onChange}
          keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
          placeholder="—"
          placeholderTextColor={colors.textMuted}
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {options.map((o) => {
            const on = atual === o;
            return (
              <Pressable
                key={o}
                onPress={() => onChange(on ? '' : fmtNum(o))}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipTxt, on && styles.chipTxtOn]}>{fmtNum(o)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fieldLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: spacing.xs,
  },
  presetGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  preset: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  presetActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  presetText: { color: colors.text, fontWeight: '600', fontSize: 13 },
  presetTextActive: { color: colors.bg },
  chipsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  chipInput: {
    width: 64,
    backgroundColor: colors.bg,
    color: colors.text,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
    paddingVertical: 8,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
  },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    marginRight: 6,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { color: colors.text, fontWeight: '600', fontSize: 14 },
  chipTxtOn: { color: colors.bg },
});
