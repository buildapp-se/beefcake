/* eslint-disable @typescript-eslint/no-explicit-any -- testerna bygger medvetet felaktig importdata */
import { describe, expect, it } from 'vitest'
import { parseImportData, validateSnapshot } from './importValidation'

function valid() {
  const set = { sets: 1, reps: 10, weight: 60 }
  return {
    templates: [{ id: 't1', name: 'Ben', updatedAt: '2026-09-01T10:00:00.000Z', exercises: [{ exerciseId: 'e1', defaultSetEntry: set, order: 0 }] }],
    exercises: [{ id: 'e1', name: 'Benböj', createdAt: '2026-09-01T10:00:00.000Z', kind: 'weight' as string, muscleGroup: 'Ben' }],
    sessions: [{ id: 's1', date: '2026-09-01', templateId: 't1', templateName: 'Ben', createdAt: '2026-09-01T10:00:00.000Z', exercises: [{ exerciseId: 'e1', exerciseName: 'Benböj', setEntries: [{ ...set }], order: 0 }] }],
    exerciseHistory: [{ id: 'h1', date: '2026-09-01', exerciseId: 'e1', exerciseName: 'Benböj', setEntries: [set], volume: 600, sessionId: 's1' }]
  }
}

describe('parseImportData', () => {
  it('fil som inte är JSON ger ett svenskt fel', () => {
    expect(() => parseImportData('inte json')).toThrow('Filen är inte en JSON-kopia från Beefcake')
  })

  it('accepterar en komplett tom backup', () => {
    expect(parseImportData(JSON.stringify({
      templates: [],
      exercises: [],
      sessions: [],
      exerciseHistory: []
    }))).toEqual({
      templates: [],
      exercises: [],
      sessions: [],
      exerciseHistory: [],
      bodyWeight: []
    })
  })

  it('accepterar kroppsvikt när den finns och släpper igenom en tom lista', () => {
    const rows = [{ date: '2026-09-01', kg: 82.5 }]
    expect(parseImportData(JSON.stringify({ ...valid(), bodyWeight: rows })).bodyWeight).toEqual(rows)
    expect(parseImportData(JSON.stringify({ ...valid(), bodyWeight: [] })).bodyWeight).toEqual([])
  })

  it('avvisar kroppsvikt utan giltigt datum, utan kilo eller med två värden samma dag', () => {
    expect(() => parseImportData(JSON.stringify({ ...valid(), bodyWeight: [{ date: 'igår', kg: 82.5 }] }))).toThrow('bodyWeight')
    expect(() => parseImportData(JSON.stringify({ ...valid(), bodyWeight: [{ date: '2026-09-01', kg: 0 }] }))).toThrow('bodyWeight')
    expect(() => parseImportData(JSON.stringify({ ...valid(), bodyWeight: [{ date: '2026-09-01', kg: 82 }, { date: '2026-09-01', kg: 83 }] }))).toThrow('dubbletter')
  })

  it('avvisar en backup som saknar en samling', () => {
    expect(() => parseImportData(JSON.stringify({
      templates: [],
      exercises: [],
      sessions: []
    }))).toThrow('exerciseHistory')
  })

  it('accepterar en komplett domänmodell', () => {
    expect(() => parseImportData(JSON.stringify(valid()))).not.toThrow()
  })

  it('avvisar ett set med negativ vikt', () => {
    const data = valid()
    data.sessions[0].exercises[0].setEntries[0].weight = -5
    expect(() => parseImportData(JSON.stringify(data))).toThrow('sessions')
  })

  it('avvisar en okänd övningstyp', () => {
    const data = valid()
    data.exercises[0].kind = 'cardio'
    expect(() => parseImportData(JSON.stringify(data))).toThrow('exercises')
  })

  it('avvisar historik som pekar på ett pass som saknas', () => {
    const data = valid()
    data.exerciseHistory[0].sessionId = 'borta'
    expect(() => parseImportData(JSON.stringify(data))).toThrow('pass som saknas')
  })

  it('avvisar dubbla ID:n innan någon data rensas', () => {
    expect(() => parseImportData(JSON.stringify({
      ...valid(),
      templates: [valid().templates[0], valid().templates[0]]
    }))).toThrow('dubbletter')
  })

  it('avvisar import som inte är ett objekt', () => {
    expect(() => parseImportData('null')).toThrow(/^Importen har fel format$/)
    expect(() => parseImportData('42')).toThrow(/^Importen har fel format$/)
    expect(() => parseImportData('"string"')).toThrow(/^Importen har fel format$/)
  })

  it('avvisar kroppsvikt som inte är en lista', () => {
    expect(() => parseImportData(JSON.stringify({ ...valid(), bodyWeight: {} }))).toThrow('Importen har fel format: bodyWeight')
  })

  it('avvisar saknad eller felaktig template-samling', () => {
    expect(() => parseImportData(JSON.stringify({ ...valid(), templates: null }))).toThrow('Importen har fel format: templates')
    expect(() => parseImportData(JSON.stringify({ ...valid(), templates: {} }))).toThrow('Importen har fel format: templates')
  })

  it('avvisar objekt utan id i samlingar', () => {
    const d1 = valid(); d1.templates.push(null as any);
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('templates');

    const d2 = valid(); delete (d2.exercises[0] as any).id;
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('exercises');

    const d3 = valid(); d3.sessions[0].id = '';
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('sessions');
  })

  it('avvisar ogiltiga övningar', () => {
    const d1 = valid(); d1.exercises[0].name = '';
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('exercises');

    const d2 = valid(); d2.exercises[0].createdAt = 123 as any;
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('exercises');

    const d3 = valid(); d3.exercises[0].muscleGroup = 123 as any;
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('exercises');
  })

  it('avvisar ogiltiga templates', () => {
    const d1 = valid(); d1.templates[0].name = '';
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('templates');

    const d2 = valid(); d2.templates[0].updatedAt = 123 as any;
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('templates');

    const d3 = valid(); d3.templates[0].exercises = {} as any;
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('templates');

    const d4 = valid(); d4.templates[0].exercises[0] = null as any;
    expect(() => parseImportData(JSON.stringify(d4))).toThrow('templates');

    const d5 = valid(); d5.templates[0].exercises[0].exerciseId = '';
    expect(() => parseImportData(JSON.stringify(d5))).toThrow('templates');

    const d6 = valid(); d6.templates[0].exercises[0].defaultSetEntry = {} as any;
    expect(() => parseImportData(JSON.stringify(d6))).toThrow('templates');

    const d7 = valid(); d7.templates[0].exercises[0].order = '0' as any;
    expect(() => parseImportData(JSON.stringify(d7))).toThrow('templates');

    const d8 = valid(); 
    d8.templates[0].exercises.push({ exerciseId: 'e2', defaultSetEntry: { sets: 1, reps: 1, weight: 1 }, order: 1 });
    d8.templates[0].exercises[0].order = '0' as any;
    expect(() => parseImportData(JSON.stringify(d8))).toThrow('templates');
  })

  it('accepterar sessionsövningar med noteringar', () => {
    const data = valid();
    (data.sessions[0].exercises[0] as any).notes = 'Bra pass';
    expect(() => parseImportData(JSON.stringify(data))).not.toThrow();
  })

  it('avvisar sessionsövningar med ogiltiga fält', () => {
    const d1 = valid(); d1.sessions[0].exercises[0].exerciseName = 123 as any;
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('sessions');

    const d2 = valid(); d2.sessions[0].exercises[0].order = '0' as any;
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('sessions');

    const d3 = valid(); (d3.sessions[0].exercises[0] as any).notes = 123;
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('sessions');

    const d4 = valid(); d4.sessions[0].exercises[0].exerciseId = '';
    expect(() => parseImportData(JSON.stringify(d4))).toThrow('sessions');

    const d5 = valid(); d5.sessions[0].exercises[0].setEntries = {} as any;
    expect(() => parseImportData(JSON.stringify(d5))).toThrow('sessions');
    
    const d6 = valid(); d6.sessions[0].exercises[0] = null as any;
    expect(() => parseImportData(JSON.stringify(d6))).toThrow('sessions');

    const d7 = valid(); 
    d7.sessions[0].exercises.push({ exerciseId: 'e2', exerciseName: 'Mark', setEntries: [], order: 1 });
    d7.sessions[0].exercises[0].order = '0' as any;
    expect(() => parseImportData(JSON.stringify(d7))).toThrow('sessions');
  })

  it('accepterar ett cardiopass och avvisar ett med trasiga minuter eller km', () => {
    const ok = valid(); (ok.sessions[0] as any).cardio = { minutes: 45, km: 3.2, notes: 'Runt sjön' };
    expect(() => parseImportData(JSON.stringify(ok))).not.toThrow();

    const minimal = valid(); (minimal.sessions[0] as any).cardio = { minutes: 45 };
    expect(() => parseImportData(JSON.stringify(minimal))).not.toThrow();

    const d1 = valid(); (d1.sessions[0] as any).cardio = { minutes: '45' };
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('sessions');

    const d2 = valid(); (d2.sessions[0] as any).cardio = { minutes: 45, km: -1 };
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('sessions');

    const d3 = valid(); (d3.sessions[0] as any).cardio = { minutes: 45, notes: 123 };
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('sessions');
  })

  it('avvisar pass med ogiltiga metadatafält eller övningslista', () => {
    const d1 = valid(); d1.sessions[0].date = 123 as any;
    expect(() => parseImportData(JSON.stringify(d1))).toThrow('sessions');

    const d2 = valid(); d2.sessions[0].templateId = 123 as any;
    expect(() => parseImportData(JSON.stringify(d2))).toThrow('sessions');

    const d3 = valid(); d3.sessions[0].templateName = 123 as any;
    expect(() => parseImportData(JSON.stringify(d3))).toThrow('sessions');

    const d4 = valid(); d4.sessions[0].createdAt = 123 as any;
    expect(() => parseImportData(JSON.stringify(d4))).toThrow('sessions');

    const d5 = valid(); d5.sessions[0].exercises = {} as any;
    expect(() => parseImportData(JSON.stringify(d5))).toThrow('sessions');
  })

  it('avvisar historikrader med ogiltiga fält', () => {
    const d1 = valid(); d1.exerciseHistory[0].date = 123 as any;
    expect(() => parseImportData(JSON.stringify(d1))).toThrow(/^Importen har fel format: exerciseHistory$/);

    const d2 = valid(); d2.exerciseHistory[0].exerciseId = '';
    expect(() => parseImportData(JSON.stringify(d2))).toThrow(/^Importen har fel format: exerciseHistory$/);

    const d3 = valid(); d3.exerciseHistory[0].exerciseName = 123 as any;
    expect(() => parseImportData(JSON.stringify(d3))).toThrow(/^Importen har fel format: exerciseHistory$/);

    const d4 = valid(); d4.exerciseHistory[0].setEntries = {} as any;
    expect(() => parseImportData(JSON.stringify(d4))).toThrow(/^Importen har fel format: exerciseHistory$/);

    const d5 = valid(); d5.exerciseHistory[0].volume = -1;
    expect(() => parseImportData(JSON.stringify(d5))).toThrow(/^Importen har fel format: exerciseHistory$/);

    const d6 = valid(); d6.exerciseHistory[0].sessionId = '';
    expect(() => parseImportData(JSON.stringify(d6))).toThrow(/^Importen har fel format: exerciseHistory$/);
  })

  it('accepterar övningstyperna tid och distans', () => {
    for (const kind of ['time', 'distance', 'bodyweight']) {
      const data = valid(); data.exercises[0].kind = kind
      expect(() => parseImportData(JSON.stringify(data))).not.toThrow()
    }
  })

  it('avvisar ett övningsnamn som bara är blanksteg', () => {
    const data = valid(); data.exercises[0].name = '   '
    expect(() => parseImportData(JSON.stringify(data))).toThrow('exercises')
  })

  it('avvisar ett pass där bara ett av seten är trasigt', () => {
    const data = valid()
    data.sessions[0].exercises[0].setEntries.push({ sets: 1, reps: -1, weight: 60 })
    expect(() => parseImportData(JSON.stringify(data))).toThrow('sessions')
  })

  it('avvisar set som saknar sets eller reps, eller har en rpe som inte är ett tal', () => {
    const noSets = valid(); delete (noSets.sessions[0].exercises[0].setEntries[0] as any).sets
    expect(() => parseImportData(JSON.stringify(noSets))).toThrow('sessions')
    const noReps = valid(); delete (noReps.sessions[0].exercises[0].setEntries[0] as any).reps
    expect(() => parseImportData(JSON.stringify(noReps))).toThrow('sessions')
    const badRpe = valid(); (badRpe.sessions[0].exercises[0].setEntries[0] as any).rpe = 'hård'
    expect(() => parseImportData(JSON.stringify(badRpe))).toThrow('sessions')
    const okRpe = valid(); (okRpe.sessions[0].exercises[0].setEntries[0] as any).rpe = 8
    expect(() => parseImportData(JSON.stringify(okRpe))).not.toThrow()
  })

  it('släpper igenom ett mål på övningen och avvisar ett trasigt', () => {
    const withGoal = (goal: unknown) => { const data = valid(); (data.exercises[0] as any).goal = goal; return data }
    const goal = { weight: 82.5, reps: 8, since: '2026-12-30' }
    expect(parseImportData(JSON.stringify(withGoal(goal))).exercises[0].goal).toEqual(goal)
    for (const bad of [null, 'tungt', { ...goal, weight: 0 }, { ...goal, weight: '80' }, { ...goal, reps: 0 }, { ...goal, reps: 7.5 }, { ...goal, since: '2026-02-30' }, { weight: 80, reps: 8 }]) {
      expect(() => validateSnapshot(withGoal(bad)), JSON.stringify(bad)).toThrow('exercises')
    }
  })

  it('avvisar oändliga tal, som bara kan komma utan JSON (Worker-API:t får redan tolkade objekt)', () => {
    const data = valid(); data.sessions[0].exercises[0].setEntries[0].weight = Infinity
    expect(() => validateSnapshot(data)).toThrow('sessions')
  })
})
