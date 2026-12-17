import * as SQLite from 'expo-sqlite';

const DB_NAME = 'fittracker.db';

let _db: SQLite.SQLiteDatabase | null = null;
let _initPromise: Promise<SQLite.SQLiteDatabase> | null = null;

const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        sex TEXT NOT NULL CHECK(sex IN ('M','F','O')),
        birth_date TEXT NOT NULL,
        height_cm REAL NOT NULL,
        current_weight_kg REAL NOT NULL,
        goal_weight_kg REAL NOT NULL,
        activity_level TEXT NOT NULL CHECK(activity_level IN ('sedentary','light','moderate','active','very_active')),
        daily_water_goal_ml INTEGER NOT NULL DEFAULT 2500,
        daily_calorie_goal INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE foods (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        kcal_per_100g REAL NOT NULL,
        protein_g REAL NOT NULL DEFAULT 0,
        carbs_g REAL NOT NULL DEFAULT 0,
        fat_g REAL NOT NULL DEFAULT 0,
        fiber_g REAL,
        source TEXT NOT NULL DEFAULT 'custom',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_foods_name ON foods(name);

      CREATE TABLE bottles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        capacity_ml INTEGER NOT NULL,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE hydration_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bottle_id INTEGER REFERENCES bottles(id) ON DELETE SET NULL,
        ml INTEGER NOT NULL,
        consumed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_hydration_user_day ON hydration_entries(user_id, consumed_at);

      CREATE TABLE meal_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        meal_type TEXT NOT NULL DEFAULT 'snack' CHECK(meal_type IN ('breakfast','lunch','snack','dinner')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE meal_template_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meal_template_id INTEGER NOT NULL REFERENCES meal_templates(id) ON DELETE CASCADE,
        food_id INTEGER NOT NULL REFERENCES foods(id),
        quantity_g REAL NOT NULL
      );

      CREATE TABLE meals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        meal_template_id INTEGER REFERENCES meal_templates(id) ON DELETE SET NULL,
        meal_type TEXT NOT NULL CHECK(meal_type IN ('breakfast','lunch','snack','dinner')),
        consumed_at TEXT NOT NULL DEFAULT (datetime('now')),
        notes TEXT
      );

      CREATE INDEX idx_meals_user_day ON meals(user_id, consumed_at);

      CREATE TABLE meal_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
        food_id INTEGER NOT NULL REFERENCES foods(id),
        quantity_g REAL NOT NULL
      );

      CREATE TABLE weight_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        weight_kg REAL NOT NULL,
        logged_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_weight_user_day ON weight_logs(user_id, logged_at);
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE users ADD COLUMN avatar_uri TEXT;
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE meal_templates ADD COLUMN description TEXT;
      ALTER TABLE meal_templates ADD COLUMN manual_kcal REAL;
      ALTER TABLE meal_templates ADD COLUMN manual_protein_g REAL;
      ALTER TABLE meal_templates ADD COLUMN manual_carbs_g REAL;
      ALTER TABLE meal_templates ADD COLUMN manual_fat_g REAL;
      ALTER TABLE meal_templates ADD COLUMN manual_fiber_g REAL;
    `,
  },
  {
    version: 4,
    sql: `
      CREATE TABLE medications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        dosage TEXT,
        notes TEXT,
        color TEXT,
        reminder_times TEXT,
        notification_ids TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_medications_user ON medications(user_id, active);

      CREATE TABLE medication_intakes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        medication_id INTEGER NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
        taken_at TEXT NOT NULL
      );

      CREATE INDEX idx_intakes_med_day ON medication_intakes(medication_id, taken_at);
    `,
  },
  {
    // Líquidos (unidade ml em foods) + tabela de atividades físicas
    version: 5,
    sql: `
      ALTER TABLE foods ADD COLUMN unit TEXT NOT NULL DEFAULT 'g';

      CREATE TABLE activities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        duration_min INTEGER NOT NULL,
        distance_km REAL,
        kcal INTEGER NOT NULL,
        notes TEXT,
        performed_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_activities_user_day ON activities(user_id, performed_at);
    `,
  },
  {
    // Treino de força: modelos (A/B/C), exercícios do modelo, sessões e séries.
    version: 6,
    sql: `
      CREATE TABLE workout_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        notes TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_wtemplates_user ON workout_templates(user_id, position);

      CREATE TABLE workout_template_exercises (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_id INTEGER NOT NULL REFERENCES workout_templates(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        target_sets INTEGER NOT NULL DEFAULT 3,
        target_reps TEXT,
        notes TEXT,
        position INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX idx_wtexercises_template ON workout_template_exercises(template_id, position);

      CREATE TABLE workout_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_id INTEGER REFERENCES workout_templates(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        notes TEXT,
        performed_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_wsessions_user_day ON workout_sessions(user_id, performed_at);

      -- Snapshot: guarda o nome do exercício na sessão, então editar o modelo
      -- depois não reescreve o histórico já registrado.
      CREATE TABLE workout_session_sets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
        exercise_name TEXT NOT NULL,
        exercise_position INTEGER NOT NULL DEFAULT 0,
        set_number INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        reps INTEGER,
        load_kg REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX idx_wsets_session ON workout_session_sets(session_id, exercise_position, set_number);
      CREATE INDEX idx_wsets_exercise ON workout_session_sets(exercise_name);
    `,
  },
  {
    // Gasto calórico estimado (IA) da sessão de musculação.
    version: 7,
    sql: `ALTER TABLE workout_sessions ADD COLUMN estimated_kcal INTEGER;`,
  },
  {
    // Meta Proteica: substitui o balanço calórico. Fontes = atalhos de 1 toque
    // (ovo, whey...) com gramas de proteína editáveis; entries = o que foi comido.
    // consumed_at sem DEFAULT de propósito — o repo passa nowISO() (local).
    version: 8,
    sql: `
      ALTER TABLE users ADD COLUMN daily_protein_goal_g INTEGER NOT NULL DEFAULT 180;

      CREATE TABLE protein_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        portion TEXT NOT NULL,
        protein_g REAL NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE protein_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source_id INTEGER REFERENCES protein_sources(id) ON DELETE SET NULL,
        label TEXT NOT NULL,
        protein_g REAL NOT NULL,
        consumed_at TEXT NOT NULL
      );
      CREATE INDEX idx_protein_entries_user_day ON protein_entries(user_id, consumed_at);
    `,
  },
  {
    // Pressão arterial estilo MAPA. source='watch' vem do relógio (gravado pelo módulo
    // nativo, inclusive com o app fechado); 'manual' é lançamento à mão. O índice único
    // deixa a sync reenviar o mesmo horário sem duplicar (INSERT OR IGNORE).
    version: 9,
    sql: `
      CREATE TABLE blood_pressure_readings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        measured_at TEXT NOT NULL,
        systolic INTEGER NOT NULL,
        diastolic INTEGER NOT NULL,
        heart_rate INTEGER,
        source TEXT NOT NULL DEFAULT 'manual'
      );
      CREATE UNIQUE INDEX idx_bp_unique ON blood_pressure_readings(user_id, measured_at, source);
    `,
  },
  {
    // Lembrete semanal (ex.: injeção toda quarta). 0=domingo..6=sábado (Date.getDay());
    // NULL = todo dia, como antes.
    version: 10,
    sql: `ALTER TABLE medications ADD COLUMN reminder_weekday INTEGER;`,
  },
  {
    // Exames e documentos médicos: cabeçalho, valores (marcadores) e anexos (foto/PDF
    // copiados pra documentDirectory/exams). Marcador por nome livre — a evolução
    // agrupa pelo nome normalizado.
    version: 11,
    sql: `
      CREATE TABLE exams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        exam_date TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'laboratorio',
        place TEXT,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_exams_user_date ON exams(user_id, exam_date);

      CREATE TABLE exam_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
        marker TEXT NOT NULL,
        value REAL,
        value_text TEXT,
        unit TEXT,
        reference TEXT,
        flag TEXT,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX idx_exam_results_exam ON exam_results(exam_id, position);
      CREATE INDEX idx_exam_results_marker ON exam_results(marker);

      CREATE TABLE exam_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
        uri TEXT NOT NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    // Lembrete em vários dias da semana (ex.: seg/qua/sex). JSON array de 0..6
    // (Date.getDay()); NULL = todo dia. Substitui reminder_weekday (um dia só), que
    // fica no banco sem uso.
    version: 12,
    sql: `
      ALTER TABLE medications ADD COLUMN reminder_days TEXT;
      UPDATE medications SET reminder_days = '[' || reminder_weekday || ']'
       WHERE reminder_weekday IS NOT NULL;
    `,
  },
  {
    // Registro horário do relógio (gravado pelo módulo nativo): passos/kcal da hora,
    // FC e SpO2. hour_at = "yyyy-MM-dd HH:00:00" local; a última leitura da hora vence.
    version: 13,
    sql: `
      CREATE TABLE watch_hourly (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        hour_at TEXT NOT NULL,
        steps INTEGER NOT NULL DEFAULT 0,
        kcal INTEGER NOT NULL DEFAULT 0,
        heart_rate INTEGER,
        spo2 INTEGER,
        PRIMARY KEY (user_id, hour_at)
      );
    `,
  },
  {
    // Treino: a sessão só vai pro histórico ao concluir (completed_at); modelos
    // podem ser arquivados (archived_at) em vez de apagados. Sessões antigas
    // contam como concluídas.
    version: 14,
    sql: `
      ALTER TABLE workout_sessions ADD COLUMN completed_at TEXT;
      UPDATE workout_sessions SET completed_at = performed_at;
      ALTER TABLE workout_templates ADD COLUMN archived_at TEXT;
    `,
  },
  {
    // Proteína (pedido do Gutto, 17/11/2026): carne lançada em gramas por tipo (bovina, suína,
    // frango, peixe), cada um com a sua concentração, e whey lançado em dosadores.
    // mode: 'porcao' = 1 toque registra a porção; 'gramas' = protein_g é por 100 g e o app
    // pergunta o peso; 'unidades' = protein_g é por unidade e o app pergunta quantas.
    // A fonte "Carne" de quem já usa vira "Carne bovina" e ganha as outras três logo abaixo.
    // Whey do rótulo: 30 g (2 dosadores) = 21 g de proteína → 10,5 g por dosador.
    version: 15,
    sql: `
      ALTER TABLE protein_sources ADD COLUMN mode TEXT NOT NULL DEFAULT 'porcao';

      UPDATE protein_sources SET mode = 'unidades', portion = '1 dosador (15 g)', protein_g = 10.5
       WHERE lower(name) LIKE 'whey%';

      UPDATE protein_sources SET sort_order = sort_order + 3
       WHERE EXISTS (SELECT 1 FROM protein_sources c
                      WHERE c.user_id = protein_sources.user_id
                        AND lower(c.name) = 'carne'
                        AND c.sort_order < protein_sources.sort_order);
      INSERT INTO protein_sources (user_id, name, portion, protein_g, sort_order, mode)
        SELECT user_id, 'Carne suína', '100 g (pronta)', 30, sort_order + 1, 'gramas'
          FROM protein_sources WHERE lower(name) = 'carne';
      INSERT INTO protein_sources (user_id, name, portion, protein_g, sort_order, mode)
        SELECT user_id, 'Frango', '100 g (pronto)', 31, sort_order + 2, 'gramas'
          FROM protein_sources WHERE lower(name) = 'carne';
      INSERT INTO protein_sources (user_id, name, portion, protein_g, sort_order, mode)
        SELECT user_id, 'Peixe', '100 g (pronto)', 26, sort_order + 3, 'gramas'
          FROM protein_sources WHERE lower(name) = 'carne';
      UPDATE protein_sources
         SET name = 'Carne bovina', mode = 'gramas', portion = '100 g (pronta)',
             protein_g = CASE WHEN protein_g IN (26, 35) THEN 32 ELSE protein_g END
       WHERE lower(name) = 'carne';
    `,
  },
  {
    // Cardio (pedido do Gutto, 12/12/2026): escada da academia (com nível/velocidade),
    // velocidade e inclinação da esteira, e cardio lançado DENTRO da sessão de treino, com a
    // IA estimando musculação + cardio juntos no fim (vai tudo pro estimated_kcal da sessão,
    // sem linha em activities, pra não contar em dobro).
    version: 16,
    sql: `
      ALTER TABLE activities ADD COLUMN speed_kmh REAL;
      ALTER TABLE activities ADD COLUMN incline_pct REAL;
      ALTER TABLE activities ADD COLUMN level INTEGER;

      CREATE TABLE workout_session_cardio (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        duration_min INTEGER NOT NULL,
        speed_kmh REAL,
        incline_pct REAL,
        level INTEGER,
        distance_km REAL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_wcardio_session ON workout_session_cardio(session_id);
    `,
  },
  {
    // Whey novo do Gutto (rótulo, 16/12/2026): 40 g (2 dosadores) = 29 g de proteína → 14,5 g por
    // dosador. Só o perfil dele e só se a fonte ainda estiver com o valor do whey anterior.
    version: 17,
    sql: `
      UPDATE protein_sources SET portion = '1 dosador (20 g)', protein_g = 14.5
       WHERE lower(name) LIKE 'whey%' AND mode = 'unidades' AND protein_g = 10.5
         AND user_id IN (SELECT id FROM users WHERE lower(email) = 'webmaster@agathas.com.br');
    `,
  },
];

async function applyMigrations(db: SQLite.SQLiteDatabase) {
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS _migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = await db.getAllAsync<{ version: number }>(
    'SELECT version FROM _migrations ORDER BY version'
  );
  const appliedSet = new Set(applied.map((r) => r.version));

  for (const m of MIGRATIONS) {
    if (appliedSet.has(m.version)) continue;
    await db.withTransactionAsync(async () => {
      await db.execAsync(m.sql);
      await db.runAsync('INSERT INTO _migrations (version) VALUES (?)', m.version);
    });
  }
}

export async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (_db) return _db;
  if (_initPromise) return _initPromise;
  _initPromise = (async () => {
    const db = await SQLite.openDatabaseAsync(DB_NAME);
    await applyMigrations(db);
    _db = db;
    return db;
  })();
  return _initPromise;
}

export async function resetDb(): Promise<void> {
  if (_db) {
    await _db.closeAsync();
    _db = null;
  }
  _initPromise = null;
  await SQLite.deleteDatabaseAsync(DB_NAME);
}

/** Caminho do arquivo no disco. O backup copia/substitui exatamente este arquivo. */
export const DB_FILE_NAME = DB_NAME;

/**
 * Fecha a conexão e joga o WAL pra dentro do arquivo principal.
 *
 * Sem o checkpoint, escritas recentes ficam só no `-wal` e o backup sairia
 * desatualizado. Sem fechar, restaurar por baixo de uma conexão aberta corrompe
 * o banco. O próximo `getDb()` reabre e reaplica as migrations.
 */
export async function closeDb(): Promise<void> {
  if (_db) {
    try {
      await _db.execAsync('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Banco pode não estar em WAL — seguir mesmo assim.
    }
    await _db.closeAsync();
    _db = null;
  }
  _initPromise = null;
}
