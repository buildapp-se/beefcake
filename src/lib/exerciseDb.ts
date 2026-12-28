/**
 * Övningsdatabasen: 873 övningar ur free-exercise-db (public domain) med två bildrutor
 * per övning som animeras genom att växla. Datan ligger i src/data/exerciseDb.json
 * (GENERERAD av scripts/generate-exercise-db.py), bilderna hämtas från jsDelivr under
 * samma commit som datan. Egna övningar kopplas till en databaspost via namnkartan
 * nedan, samma mönster som MUSCLE_GROUP_MAP: aldrig ett fält i datamodellen.
 */

export interface DbExercise {
  id: string
  /** Svenskt namn ur scripts/exerciseDbSv.json */
  name: string
  /** Originalnamnet i källan, sökbart */
  nameEn: string
  primaryMuscles: string[]
  secondaryMuscles: string[]
  equipment: string | null
  level: string
  category: string
}

// Samma commit som scripts/generate-exercise-db.py, så bild och text alltid hör ihop
export const EXERCISE_DB_COMMIT = 'a859101d633a01c4a1a920d6a8ce41dabba0705f'

export function exerciseImageUrl(id: string, frame: 0 | 1): string {
  return `https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@${EXERCISE_DB_COMMIT}/exercises/${id}/${frame}.jpg`
}

/** Startbilden i 320 px till listor och miniatyrer, GENERERAD av scripts/generate-exercise-thumbs.py ur samma commit. */
export function exerciseThumbUrl(id: string): string {
  return `${import.meta.env.BASE_URL}exdb/${id}.webp`
}

let cache: Promise<DbExercise[]> | null = null
// Laddas först när en sida behöver den: inget Hem ska betala för
export function loadExerciseDb(): Promise<DbExercise[]> {
  if (!cache) cache = import('../data/exerciseDb.json').then(m => m.default as DbExercise[])
  return cache
}

/** Stegen "Så gör du" för en övning. Egen fil: de väger mer än resten av databasen och syns bara på övningens sida. */
export async function loadExerciseSteps(id: string): Promise<string[]> {
  const steps = (await import('../data/exerciseDbSteps.json')).default as Record<string, string[]>
  return steps[id] ?? []
}

export const MUSCLE_SV: Record<string, string> = {
  abdominals: 'Mage', abductors: 'Utsida höft', adductors: 'Insida lår', biceps: 'Biceps',
  calves: 'Vader', chest: 'Bröst', forearms: 'Underarmar', glutes: 'Säte', hamstrings: 'Baksida lår',
  lats: 'Lats', 'lower back': 'Ländrygg', 'middle back': 'Mellersta ryggen', neck: 'Nacke',
  quadriceps: 'Framsida lår', shoulders: 'Axlar', traps: 'Trapezius', triceps: 'Triceps'
}

export const EQUIPMENT_SV: Record<string, string> = {
  'body only': 'Kroppsvikt', barbell: 'Skivstång', dumbbell: 'Hantel', cable: 'Kabel', machine: 'Maskin',
  kettlebells: 'Kettlebell', 'e-z curl bar': 'EZ-stång', bands: 'Gummiband', 'medicine ball': 'Medicinboll',
  'exercise ball': 'Pilatesboll', 'foam roll': 'Foamroller', other: 'Övrigt'
}

export const LEVEL_SV: Record<string, string> = { beginner: 'Nybörjare', intermediate: 'Medel', expert: 'Avancerad' }

export const CATEGORY_SV: Record<string, string> = {
  strength: 'Styrka', stretching: 'Stretch', plyometrics: 'Plyometri', strongman: 'Strongman',
  powerlifting: 'Styrkelyft', cardio: 'Kondition', 'olympic weightlifting': 'Tyngdlyftning'
}

export function muscleLabel(m: string): string { return MUSCLE_SV[m] ?? m }
export function equipmentLabel(e: string | null): string { return e === null ? 'Ospecificerad' : (EQUIPMENT_SV[e] ?? e) }

/** category: '' är alla, NO_STRETCH allt utom stretch, annars en kategori ur CATEGORY_SV */
export interface DbFilter { q: string; muscle: string; equipment: string; category: string }

export const NO_STRETCH = 'no-stretching'

// Alla ord i sökningen måste finnas i namnet (svenskt eller engelskt), ordningen kvittar.
// Muskel matchar primär eller sekundär.
export function searchExerciseDb(all: DbExercise[], f: DbFilter): DbExercise[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return all.filter(e => {
    const name = `${e.name} ${e.nameEn}`.toLowerCase()
    if (!words.every(w => name.includes(w))) return false
    if (f.muscle && !e.primaryMuscles.includes(f.muscle) && !e.secondaryMuscles.includes(f.muscle)) return false
    if (f.equipment && (e.equipment ?? 'other') !== f.equipment) return false
    if (f.category === NO_STRETCH ? e.category === 'stretching' : f.category && e.category !== f.category) return false
    return true
  })
}

// Egna övningsnamn (seeden och katalogen) → databaspost. Namn utan rad här får ingen bild,
// bara en sökning i databasen. Jämförs på gemener och trimmat, som resten av katalogen.
const EXERCISE_DB_MAP: Record<string, string> = {
  'Armhävningar': 'Pushups', 'Axlar baksida rep': 'Cable_Rope_Rear-Delt_Rows', 'Axlar sidolyft': 'Side_Lateral_Raise',
  'Axlar sidolyft bakåt': 'Reverse_Flyes', 'Benböj': 'Barbell_Squat', 'Benlyft mage': 'Flat_Bench_Lying_Leg_Raise',
  'Benspark': 'Leg_Extensions', 'Benspark baksida': 'Lying_Leg_Curls', 'Bicepscurl bänk': 'Preacher_Curl',
  'Bicepscurl ez stång': 'EZ-Bar_Curl', 'Bicepscurl hantel': 'Dumbbell_Bicep_Curl', 'Bänk': 'Barbell_Bench_Press_-_Medium_Grip',
  'Chins': 'Chin-Up', 'Hantelpress': 'Dumbbell_Shoulder_Press', 'Hantelrodd': 'One-Arm_Dumbbell_Row',
  'Hip-thrusts': 'Barbell_Hip_Thrust', 'Hopprep': 'Rope_Jumping', 'Hängande benlyft': 'Hanging_Leg_Raise',
  'Marklyft': 'Barbell_Deadlift', 'Militärpress': 'Standing_Military_Press', 'Situps': 'Sit-Up',
  'Skivstångsrodd': 'Bent_Over_Barbell_Row', 'Snedbänk': 'Barbell_Incline_Bench_Press_-_Medium_Grip',
  'Snedbänk hantlar': 'Incline_Dumbbell_Press', 'Triceps pushdown': 'Triceps_Pushdown', 'Triceps stång': 'EZ-Bar_Skullcrusher',
  'Vadpress skivstång': 'Standing_Barbell_Calf_Raise', 'Vadpress maskin': 'Standing_Calf_Raises', 'Ab roller': 'Ab_Roller',
  'Axelpress maskin': 'Machine_Shoulder_Military_Press', 'Latsdrag': 'Wide-Grip_Lat_Pulldown', 'Leg curl': 'Seated_Leg_Curl',
  'Leg extension': 'Leg_Extensions', 'Triceps dips stång': 'Dips_-_Triceps_Version', 'Triceps skull crush': 'EZ-Bar_Skullcrusher',
  'Underarm rulla vroom': 'Wrist_Roller', 'Underarm rulla inte-vroom': 'Wrist_Roller', 'Utfall bakåt': 'Dumbbell_Rear_Lunge',
  'Vadpress hantel': 'Standing_Dumbbell_Calf_Raise', 'Vadpress kettlebell': 'Standing_Dumbbell_Calf_Raise',
  // Startprogrammens övningar (src/data/starterPrograms.ts)
  'Kabelrodd': 'Seated_Cable_Rows', 'Face pull': 'Face_Pull', 'Hammercurl': 'Hammer_Curls',
  'Triceps över huvudet': 'Cable_Rope_Overhead_Triceps_Extension', 'Rumänsk marklyft': 'Romanian_Deadlift', 'Benpress': 'Leg_Press',
  // Startprogrammen 2026-10-03 (PHUL, Stopgap, GBR, Arnold)
  'Bicepscurl skivstång': 'Barbell_Curl', 'Flyes hantel': 'Dumbbell_Flyes', 'Bicepscurl lutande bänk': 'Incline_Dumbbell_Curl',
  'Frontböj': 'Front_Barbell_Squat', 'Utfall skivstång': 'Barbell_Lunge', 'Vadpress sittande': 'Seated_Calf_Raise',
  'Bulgarisk utfallsböj': 'Split_Squat_with_Dumbbells', 'Golvpress hantlar': 'Dumbbell_Floor_Press',
  'Stelbent marklyft hantlar': 'Stiff-Legged_Dumbbell_Deadlift', 'Plankan': 'Plank', 'Hantelrodd båda armar': 'Bent_Over_Two-Dumbbell_Row',
  'Pullover hantel': 'Straight-Arm_Dumbbell_Pullover', 'Crunch': 'Crunches', 'Omvänd crunch': 'Reverse_Crunch',
  'Frivändning med press': 'Clean_and_Press', 'Upprätt rodd': 'Upright_Barbell_Row', 'Bänk smalt grepp': 'Close-Grip_Barbell_Bench_Press',
  'Fransk press stående': 'Standing_Overhead_Barbell_Triceps_Extension', 'Handledscurl': 'Palms-Up_Barbell_Wrist_Curl_Over_A_Bench',
  'Omvänd handledscurl': 'Palms-Down_Wrist_Curl_Over_A_Bench', 'Stelbent marklyft': 'Stiff-Legged_Barbell_Deadlift',
  'Good morning': 'Good_Morning'
}
const MAP_LOWER = new Map(Object.entries(EXERCISE_DB_MAP).map(([k, v]) => [k.toLowerCase(), v]))

export function dbIdForName(name: string): string | null {
  return MAP_LOWER.get(name.trim().toLowerCase()) ?? null
}

export function ownNamesForDbId(dbId: string): string[] {
  return Object.entries(EXERCISE_DB_MAP).filter(([, v]) => v === dbId).map(([k]) => k)
}

// Databasens primära muskel → appens muskelgrupp (samma grupper som MUSCLE_GROUP_MAP i dataService).
// Baksida lår, säte och ländrygg är bakre kedjan, som marklyft och hip thrust redan är. Nacke har ingen grupp.
const DB_MUSCLE_GROUP: Record<string, string> = {
  chest: 'Bröst', shoulders: 'Axlar', biceps: 'Biceps', triceps: 'Triceps', forearms: 'Underarmar', abdominals: 'Mage',
  lats: 'Rygg', 'middle back': 'Rygg', traps: 'Rygg',
  quadriceps: 'Ben', calves: 'Ben', adductors: 'Ben', abductors: 'Ben',
  hamstrings: 'Bakre kedjan', glutes: 'Bakre kedjan', 'lower back': 'Bakre kedjan'
}
// Bara stängerna styr något i appen (plattraden och höjningens steg), övrig utrustning lämnas tom
const DB_BAR: Record<string, string> = { barbell: 'skivstång', 'e-z curl bar': 'ez-stång' }

/** Databasposten vars svenska eller engelska namn är exakt namnet (gemener, trimmat), annars null. */
export function findDbExerciseByName(all: readonly DbExercise[], name: string): DbExercise | null {
  const wanted = name.trim().toLowerCase()
  return all.find(e => e.name.trim().toLowerCase() === wanted || e.nameEn.trim().toLowerCase() === wanted) ?? null
}

/**
 * Katalogfälten för en övning som läggs till ur databasen: muskelgrupp, stång och typ, bara de som
 * går att härleda. Kondition blir gruppen Kondition; en styrkeövning med bara kroppen är en
 * kroppsviktsövning (kg är extra vikt). Stretch får inget.
 */
export function metaFromDbExercise(e: DbExercise): { muscleGroup?: string; equipment?: string; kind?: 'bodyweight' } {
  if (e.category === 'stretching') return {}
  const muscleGroup = e.category === 'cardio' ? 'Kondition' : DB_MUSCLE_GROUP[e.primaryMuscles[0]]
  const equipment = e.equipment === null ? undefined : DB_BAR[e.equipment]
  return {
    ...(muscleGroup ? { muscleGroup } : {}),
    ...(equipment ? { equipment } : {}),
    ...(e.equipment === 'body only' && e.category !== 'cardio' ? { kind: 'bodyweight' as const } : {})
  }
}

/**
 * Databas-id för ett eget övningsnamn: namnkartan först (utan att ladda databasen), annars
 * databasens eget svenska eller engelska namn. Ett laddfel (ingen chunk offline) ger null.
 */
export async function resolveDbId(name: string): Promise<string | null> {
  const mapped = dbIdForName(name)
  if (mapped) return mapped
  try {
    return findDbExerciseByName(await loadExerciseDb(), name)?.id ?? null
  } catch {
    return null
  }
}

// Exponerad för testet som kontrollerar att varje id i kartan finns i datan
export const EXERCISE_DB_MAP_IDS = Object.values(EXERCISE_DB_MAP)
