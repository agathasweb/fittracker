import { Ionicons } from '@expo/vector-icons';

/**
 * Tipos de cardio e os campos de cada um. Usado no cardio avulso (aba Treinos) e no cardio
 * lançado dentro da sessão de musculação. Esteira: velocidade (km/h) e inclinação (%).
 * Escada da academia, bike e elíptico: nível/velocidade do painel do aparelho.
 */
export type CardioKind = {
  name: string;
  icon: keyof typeof Ionicons.glyphMap;
  speed?: boolean;
  incline?: boolean;
  level?: boolean;
  /** Rótulo do nível no aparelho. */
  levelLabel?: string;
  /** Opções rápidas do nível. */
  levelOptions?: number[];
  distance?: boolean;
  /** Como a IA deve entender o tipo (vai no prompt). */
  hint?: string;
};

export const SPEED_OPTIONS = [3, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 9, 10, 11, 12, 14];
export const INCLINE_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15];
const NIVEIS_1_20 = Array.from({ length: 20 }, (_, i) => i + 1);

export const CARDIO_KINDS: CardioKind[] = [
  { name: 'Caminhada', icon: 'walk-outline', speed: true, incline: true, distance: true, hint: 'caminhada (esteira ou rua)' },
  { name: 'Corrida', icon: 'speedometer-outline', speed: true, incline: true, distance: true, hint: 'corrida (esteira ou rua)' },
  {
    name: 'Escada',
    icon: 'trending-up-outline',
    level: true,
    levelLabel: 'Velocidade / nível da escada',
    levelOptions: NIVEIS_1_20,
    hint: 'simulador de escada (stair climber / escada rolante infinita de academia)',
  },
  { name: 'Bike', icon: 'bicycle-outline', level: true, levelLabel: 'Nível / carga', levelOptions: NIVEIS_1_20, distance: true, hint: 'bicicleta ergométrica' },
  { name: 'Elíptico', icon: 'infinite-outline', level: true, levelLabel: 'Nível / carga', levelOptions: NIVEIS_1_20, hint: 'transport / elíptico' },
];

export function cardioKind(name: string | null | undefined): CardioKind | null {
  if (!name) return null;
  const n = name.trim().toLowerCase();
  return CARDIO_KINDS.find((k) => k.name.toLowerCase() === n) ?? null;
}

export const fmtNum = (n: number) => String(n).replace('.', ',');

/** "5,5" → 5.5; vazio/ inválido → null. */
export function parseNum(txt: string): number | null {
  const t = txt.replace(',', '.').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export type CardioData = {
  name: string;
  duration_min: number;
  speed_kmh?: number | null;
  incline_pct?: number | null;
  level?: number | null;
  distance_km?: number | null;
  notes?: string | null;
};

/** Resumo curto pra lista: "30 min · 6 km/h · incl. 5% · 3 km". */
export function cardioResumo(c: CardioData): string {
  const p = [`${c.duration_min} min`];
  if (c.speed_kmh) p.push(`${fmtNum(c.speed_kmh)} km/h`);
  if (c.incline_pct) p.push(`incl. ${fmtNum(c.incline_pct)}%`);
  if (c.level) p.push(`nível ${c.level}`);
  if (c.distance_km) p.push(`${fmtNum(c.distance_km)} km`);
  return p.join(' · ');
}

/** Nome do tipo com a explicação pra IA: "Escada [simulador de escada…]". */
export function cardioNomeIA(name: string): string {
  const k = cardioKind(name);
  return `${name.trim()}${k?.hint ? ` [${k.hint}]` : ''}`;
}

/** Linha que vai pra IA: tipo, duração e o que tiver de intensidade. */
export function cardioParaIA(c: CardioData): string {
  const k = cardioKind(c.name);
  const p = [`${cardioNomeIA(c.name)}: ${c.duration_min} min`];
  if (c.speed_kmh) p.push(`velocidade ${c.speed_kmh} km/h`);
  if (c.incline_pct) p.push(`inclinação ${c.incline_pct}%`);
  if (c.level) p.push(`nível ${c.level}${k?.levelOptions ? ` (de 1 a ${k.levelOptions.length})` : ''}`);
  if (c.distance_km) p.push(`distância ${c.distance_km} km`);
  if (c.notes?.trim()) p.push(`obs.: ${c.notes.trim()}`);
  return p.join(', ');
}
