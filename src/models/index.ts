export type {
  ExerciseKind,
  Exercise,
  ExerciseProgression,
  ExerciseGoal,
  SetEntry,
  SetType,
  ActiveSetEntry,
  ActiveExercise,
  ActiveWorkout,
  TrainingPartner,
  PartnerExercise,
  TemplateExercise,
  Template,
  SessionExercise,
  Session,
  CardioEntry,
  ExerciseHistory,
  BodyWeight,
  BeefcakeDB,
  // Legacy typer för seedData.ts kompatibilitet
  LegacyTemplateExercise,
  LegacySessionExercise,
  LegacySession,
  LegacyExerciseHistory
} from '../db/schema'

export { 
  getDB, 
  generateId, 
  nowISO, 
  todayISO,
  // Migreringsfunktioner
  migrateTemplateExercise,
  migrateSessionExercise,
  migrateSession,
  migrateExerciseHistory
} from '../db/schema'