/**
 * Nästa pass i rotationen, härlett ur historiken: appen har inget rotationsbegrepp,
 * den tar de tre senast körda programmen och sätter det som väntat längst först.
 * Enda stället för regeln: Hem-kortet "Nästa pass" och loggvyns förval läser båda härifrån.
 */
export interface NextProgram {
  name: string
  /** Senaste datum programmet kördes, YYYY-MM-DD */
  date: string
}

const ROTATION_SIZE = 3

export function nextPrograms(sessions: readonly { templateName: string; date: string }[]): NextProgram[] {
  const newestFirst = [...sessions].sort((a, b) => b.date.localeCompare(a.date))
  const lastRun = new Map<string, string>()
  for (const s of newestFirst) {
    if (!lastRun.has(s.templateName)) lastRun.set(s.templateName, s.date)
    if (lastRun.size >= ROTATION_SIZE) break
  }
  return [...lastRun].map(([name, date]) => ({ name, date })).sort((a, b) => a.date.localeCompare(b.date))
}

/** Passen under programmets nuvarande namn. Ett raderat program faller bort: raden på Hem öppnade annars ett tomt pass. */
export function inCurrentPrograms(
  sessions: readonly { templateId: string; templateName: string; date: string }[],
  programs: readonly { id: string; name: string }[]
): { templateName: string; date: string }[] {
  return sessions.flatMap(s => {
    const program = programs.find(p => p.id === s.templateId) ?? findProgram(programs, s.templateName)
    return program ? [{ templateName: program.name, date: s.date }] : []
  })
}

/** Programmet i `?template=`: id från Program (två program kan heta lika), namn från Hem, som bara har passens namn. */
export function findProgram<T extends { id: string; name: string }>(programs: readonly T[], param: string): T | undefined {
  return programs.find(p => p.id === param) ?? programs.find(p => p.name.toLowerCase() === param.toLowerCase())
}
