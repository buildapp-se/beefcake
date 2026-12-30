import { Fragment } from 'preact'
import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'preact/hooks'
import {
  getAllTemplates,
  getAllExercises,
  createSession,
  getOrCreateExercise,
  getSession,
  createTemplate,
  getActiveWorkout,
  isDraftTakenElsewhere,
  saveActiveWorkout,
  clearActiveWorkout,
  getLastPerformanceForExercise,
  getExerciseRecords,
  getExerciseHistory,
  getExerciseTrainingCounts,
  getAllSessions,
  saveExerciseProgression,
  saveExerciseSettings,
  applyExerciseSettings,
  type ExerciseSettings,
  updateTemplate
} from '../services/dataService'
import { setCompletedInSuperset, supersetGroup, unlinkAt } from '../lib/superset'
import { startRestTimer, stopRestTimer, triggerHaptic } from '../services/timerService'
import { formatDateCompact, formatDateShort, isISODate, mondayISO } from '../lib/date'
import { bySets, formatSet, joinSetTexts, formatSetCompact, formatWeight, parseDecimal } from '../lib/format'
import { barLoad, barWeightFor, formatBarLoad, pairPlates, plateChange, type BarLoad } from '../lib/plates'
import { barPartnerWeight, changePartnerSet, currentSet, finishTurn, possessive, startTurn, undoTurn } from '../lib/partner'
import { loadRememberedPartner, rememberPartner, type RememberedPartner } from '../services/partnerService'
import { beatTarget, beatTargetText, winOf, winText, type BeatContext, type Win } from '../lib/beatTarget'
import { epley1RM } from '../lib/exerciseMetrics'
import { goalText, reachedOn } from '../lib/goals'
import { correctable, justCompleted, nextUp, shapeKey, type JustDone } from '../lib/restView'
import { warmupSets } from '../lib/warmup'
import { calibrationTarget, isPlateau, nextStep, nudgeText, plateauCheckedKey, plateauLength, reachedTarget, shouldRunPlateauCheck, stepFor, topSet } from '../lib/progression'
import { applyDayLoad, changeSets, comebackLoad, DAY_LOADS, expandedWorkSets, flattened, isOpenWorkSet, isWorkSet, loadPercent, loadRules, plannedSets, programGap, programSet, savedSet, type DayLoad, type LastPerformance } from '../lib/dayPlan'
import { DEFAULT_LOG_SETTINGS, loadLogSettings, saveLogSettings, type LogSettings } from '../services/logSettings'
import { exercisesVolume, perSideIds } from '../lib/volume'
import { rebindDraft } from '../lib/snapshot'
import { draftFromOtherTab, writeDraftBackup } from '../lib/draftBackup'
import { durationMinutes, previousSameProgram } from '../lib/sessionSummary'
import { findProgram } from '../lib/nextPrograms'
import { getDB, todayISO, nowISO } from '../models'
import { icon } from '../icons'
import { useLocation } from 'wouter'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Dialog } from '../components/Dialog'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { PlateCalculatorModal } from '../components/PlateCalculator'
import { RestTimer } from '../components/RestTimer'
import { RestNext } from '../components/RestNext'
import { PartnerTurn } from '../components/PartnerTurn'
import { PartnerDialog } from '../components/PartnerDialog'
import { QuickFinish } from '../components/QuickFinish'
import { LoadStepper } from '../components/LoadStepper'
import { SetDock } from '../components/SetDock'
import { ExercisePicker } from '../components/ExercisePicker'
import { PlateauDialog, type PlateauChoice, type PlateauItem } from '../components/PlateauDialog'
import { Celebration } from '../components/Celebration'
import { useDismiss } from '../components/useDismiss'
import { useMedia } from '../components/useMedia'
import { useNewDay } from '../components/useNewDay'
import { useBeefcakeStreak } from '../components/BeefcakeBadge'
import { isCloudSyncConfigured } from '../services/cloudSyncService'
import { announceGuestSave, useIsGuest } from '../components/LoginGate'
import type { ActiveWorkout, Template, Exercise, ExerciseHistory, ExerciseProgression, TemplateExercise, SetEntry, ActiveSetEntry, SetType, TrainingPartner, PartnerExercise } from '../models'

// Knapptext för ett förslag: vikten, eller repsen när det är bara kroppen
function targetLabel(target: { weight: number; reps: number }): string {
  return target.weight > 0 ? `${formatWeight(target.weight)} kg` : `${target.reps} reps`
}

// Höjningsfrågan ställs en gång per pass: datum och program, sparat per enhet så en omladdning inte frågar igen
const PLATEAU_ASKED_KEY = 'plateau-asked'

// Den stora vilan får plats ovanför panelen på en stående telefon, inte på en liggande
const BIG_REST_QUERY = '(max-width: 767px) and (min-height: 560px)'

// Klar ligger kvar under tummen: ett dubbeltryck bockade två set, och den stora vilan döljer listan där det syns
const DOUBLE_TAP_MS = 350

const NOT_STORED_MESSAGE = 'Enheten kunde inte spara passet, det finns bara på skärmen. Stäng inte appen. Frigör utrymme och försök igen.'

// Visas i en inaktuell flik när passet redan slutförts, avbrutits eller ersatts i en annan flik
const DRAFT_TAKEN_MESSAGE = 'Passet har sparats eller avbrutits i en annan flik. Tryck på Försök igen för att se det som gäller nu.'
const OTHER_DRAFT_MESSAGE = 'Ett annat pass pågår redan, i en annan flik. Tryck på Försök igen för att öppna det.'

// Settyp som fullt ord i pickern (bokstaven ensam var obegriplig på mobil), tom sträng för normal i brickan
const SET_TYPE_LABELS: Record<SetType, string> = { normal: 'Normal', warmup: 'Uppvärmning', drop: 'Drop', failure: 'Failure' }
const SET_TYPE_ORDER: SetType[] = ['normal', 'warmup', 'drop', 'failure']
// Vilotid per övning, minuter. Standard (inget val) är timerns snabbval.
const REST_MINUTES = [1, 1.5, 2, 3, 4, 5]

interface OnBar {
  exerciseId: string
  plates: number[]
  /** Läget före partnerns set, för Ångra */
  before?: OnBar | null
}

export interface LogFormExercise {
  exerciseId: string
  exerciseName: string
  setEntries: ActiveSetEntry[]
  notes?: string
  supersetWithNext?: boolean
  /** Övningens eget val av vikter i dag, annars passets */
  load?: DayLoad
}

export function LogSession() {
  const guest = useIsGuest()
  const [, navigate] = useLocation()
  const [templates, setTemplates] = useState<Template[]>([])
  const [allExercises, setAllExercises] = useState<Exercise[]>([])
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('')
  const [exercises, setExercises] = useState<LogFormExercise[]>([])
  const [date, setDate] = useState(() => todayISO())
  const [startTime, setStartTime] = useState(() => nowISO())
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Lagringen sa nej (fullt minne): seten finns bara i minnet, så vyn måste stå kvar
  const [notStored, setNotStored] = useState(false)
  const [showSaveTemplate, setShowSaveTemplate] = useState(false)
  const [templateName, setTemplateName] = useState('')
  const [draggedExerciseIndex, setDraggedExerciseIndex] = useState<number | null>(null)
  const [previousPerformances, setPreviousPerformances] = useState<Record<string, LastPerformance>>({})
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [finishDialogOpen, setFinishDialogOpen] = useState(false)
  const [quickOpen, setQuickOpen] = useState(() => new URLSearchParams(window.location.search).has('snabb'))
  // Valt i programlistan medan ett pass pågår: byts först på ett ja, annars försvann de klara seten
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  // Nästa pass eller Kör igen medan ett annat pass pågår: utkastet visas, det nya startas först på tryck
  const [pendingStart, setPendingStart] = useState<{ search: string; label: string } | null>(null)
  // Öppna övningskort på telefon, per plats i listan. Flera får vara öppna: du jämför och hoppar mellan övningar.
  const [openExercises, setOpenExercises] = useState<ReadonlySet<number>>(() => new Set([0]))
  // Setet på tur, det som panelen verkar på. null eller ett set som inte finns: första obockade, se currentSet
  const [focusedSet, setFocusedSet] = useState<{ exIdx: number; setIdx: number } | null>(null)
  const [logSettings, setLogSettings] = useState<LogSettings>(DEFAULT_LOG_SETTINGS)
  // "Vikter i dag": lättare efter ett uppehåll, eller minsta steget upp
  const [dayLoad, setDayLoad] = useState<DayLoad>(1)
  // Dagar sedan programmet kördes, null för fritt pass och program som aldrig körts
  const [gapDays, setGapDays] = useState<number | null>(null)
  // Övningsväljaren: ny övning sist, eller byt den på platsen
  const [picker, setPicker] = useState<{ swap: number | null } | null>(null)
  const [trainingCounts, setTrainingCounts] = useState<ReadonlyMap<string, number>>(new Map())
  // En ändring som jämnade ut olika set, och ett borttaget set eller en borttagen övning, går att ångra så länge inget annat hänt sedan dess
  const [undo, setUndo] = useState<{ before: LogFormExercise[]; after: LogFormExercise[]; open?: ReadonlySet<number> } | null>(null)
  const typedFromRef = useRef<LogFormExercise[] | null>(null)
  const lastChangeRef = useRef<LogFormExercise[] | null>(null)
  // De förifyllda övningarna. Så länge listan är orörd är passet inte påbörjat och lämnar inget utkast
  const pristineRef = useRef<LogFormExercise[] | null>(null)
  // Efter Klar ska nästa set synas ovanför panelen
  const scrollToSetRef = useRef<'next' | 'resume' | null>(null)
  // Knappen du tryckte på försvinner när turen går över: fokus följer med till den nya rubriken
  const focusTurnRef = useRef(false)
  useEffect(() => {
    const why = scrollToSetRef.current
    if (!why) return
    scrollToSetRef.current = null
    // Frågan om det pågående passet ligger överst och ska inte rullas bort
    if (why === 'resume' && pendingStart) return
    // Ett återupptaget pass öppnas med setet mitt på skärmen, utan rullning
    document.querySelector('.set-row-current')?.scrollIntoView(why === 'resume' ? { block: 'center' } : { block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [focusedSet])
  const [exerciseMenuOpen, setExerciseMenuOpen] = useState<number | null>(null)
  const [notesOpen, setNotesOpen] = useState<number | null>(null)
  // Fältet ligger längst ned i kortet respektive sidan: valet i menyn tar dig dit
  useEffect(() => { if (notesOpen !== null) document.querySelector<HTMLElement>(`[data-exercise-index="${notesOpen}"] .exercise-notes-input`)?.focus() }, [notesOpen])
  const [actionsOpen, setActionsOpen] = useState(false)
  useDismiss(actionsOpen, '.log-actions-menu', () => setActionsOpen(false))
  // Rekord per övning vid passets start: ett bockat set som slår dem får PR-märket på raden
  const [records, setRecords] = useState<Record<string, { maxWeight: number; maxE1RM: number } | null>>({})
  // Övningarnas historik, för raden om vad som slår dig själv
  const [histories, setHistories] = useState<Record<string, ExerciseHistory[]>>({})
  // Setet som nyss slog ditt bästa. Visas i åtta sekunder, eller tills något i passet ändras
  const [won, setWon] = useState<{ after: LogFormExercise[]; exIdx: number; win: Win } | null>(null)
  useEffect(() => {
    if (!won) return
    const timer = setTimeout(() => setWon(null), 8000)
    return () => clearTimeout(timer)
  }, [won])
  // Målet som nyss nåddes. En gång per mål och öppnat pass, också när setet bockas av och på igen
  const [goalHit, setGoalHit] = useState<{ after: LogFormExercise[]; name: string; text: string } | null>(null)
  const goalsHitRef = useRef(new Set<string>())
  useEffect(() => {
    if (!goalHit) return
    const timer = setTimeout(() => setGoalHit(null), 8000)
    return () => clearTimeout(timer)
  }, [goalHit])
  // Den stora vilan: öppen tills vilan stängs eller du trycker på Visa listan
  const [restOpen, setRestOpen] = useState(false)
  const phone = useMedia(BIG_REST_QUERY)
  // Setet som nyss bockades, för −1 och +1 i den stora vilan. Glöms så fort listan ändrar form, så de aldrig träffar fel set
  const [justDone, setJustDone] = useState<JustDone | null>(null)
  useEffect(() => { if (justDone && justDone.shape !== shapeKey(exercises)) setJustDone(null) }, [exercises, justDone])
  // Träna två: partnern följer utkastet, och skivorna som senast visades för ett gjort set är de som sitter på stången
  const [partner, setPartner] = useState<TrainingPartner | null>(null)
  const [partnerOpen, setPartnerOpen] = useState<{ remembered: RememberedPartner | null } | null>(null)
  const [onBar, setOnBar] = useState<OnBar | null>(null)
  const [plateCalcModal, setPlateCalcModal] = useState<{ isOpen: boolean; weight: number; barWeight: number; exIdx: number; setIdx: number }>({
    isOpen: false,
    weight: 60,
    barWeight: 20,
    exIdx: 0,
    setIdx: 0
  })
  // RPE väljs i en rad brickor under tabellen, inget tangentbord. Öppen för ett set i taget.
  const [rpePicker, setRpePicker] = useState<{ exIdx: number; setIdx: number } | null>(null)
  // Settyp väljs i en rad brickor, samma mönster som RPE: bokstaven N/W/D/F på egen hand var obegriplig på mobil.
  const [typePicker, setTypePicker] = useState<{ exIdx: number; setIdx: number } | null>(null)
  // Kg och reps som fritext medan man skriver: value={set.weight} skulle nolla ett nyss skrivet
  // kommatecken vid omrendering (kontrollerat fält, `<input type="number">` följer dessutom
  // webbläsarens lokal för decimaltecken och godkänner bara komma ELLER punkt), och reps gick
  // inte att tömma, ett tomt fält skrevs genast om till 1. Nyckel "kg:exIdx:setIdx" eller "reps:exIdx:setIdx".
  const [inputDrafts, setInputDrafts] = useState<Record<string, string>>({})
  function dropDraft(key: string) {
    setInputDrafts(prev => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  // Övningar på platå som dialogen "Vill du höja?" listar, null när den är stängd
  // Kortet vars vilotidsväljare är öppen
  const [restPickerOpen, setRestPickerOpen] = useState<number | null>(null)
  const [plateauItems, setPlateauItems] = useState<PlateauItem[] | null>(null)
  // Samma övningar efter ett nej, för knuffen vid övningen
  const [stalled, setStalled] = useState<PlateauItem[]>([])
  const plateauCheckedRef = useRef('')
  useEffect(() => { if (showSaveTemplate) document.querySelector<HTMLElement>('.save-template-name')?.focus() }, [showSaveTemplate])
  const [celebrating, setCelebrating] = useState(false)
  // Cartman visas bara inloggad, i den nivå kedjan ger just nu
  const beefcakeLevel = useBeefcakeStreak().level
  const showCartman = isCloudSyncConfigured() && !guest

  const draggedExerciseIndexRef = useRef<number | null>(null)
  const activeTemplateRequestRef = useRef<string>('')
  const isInitialLoadRef = useRef(true)
  // startTime på utkastet som den här vyn läst in eller senast sparat, null när vyn inte äger något
  const ownDraftRef = useRef<string | null>(null)
  // Ändringen kom från en annan flik, som redan har sparat den
  const fromOtherTabRef = useRef(false)
  // När senaste setet bockades: Slutför dyker upp under samma tumme som Klar, och ett dubbeltryck avslutade passet
  const lastDoneRef = useRef(0)
  // Ett påbörjat pass behåller sin dag, även över midnatt
  useNewDay((from, to) => {
    if (ownDraftRef.current !== null || date !== from) return
    setDate(to)
    setStartTime(nowISO())
  })

  // Fetch previous performance for exercises
  const fetchPreviousPerformances = useCallback(async (exerciseIds: string[], program?: string) => {
    const missingIds = exerciseIds.filter(id => id && !id.startsWith('new-') && !previousPerformances[id])
    if (missingIds.length === 0) return

    const results = await Promise.all(
      missingIds.map(async id => {
        const [perf, rec] = await Promise.all([getLastPerformanceForExercise(id, program), getExerciseRecords(id)])
        return { id, perf, rec }
      })
    )

    setPreviousPerformances(prev => {
      const next = { ...prev }
      for (const res of results) {
        if (res.perf) {
          next[res.id] = res.perf
        }
      }
      return next
    })
    setRecords(prev => {
      const next = { ...prev }
      for (const res of results) next[res.id] = res.rec
      return next
    })
  }, [previousPerformances])

  // Load initial data and check for active draft
  async function initSession() {
    try {
      setLoading(true)
      setError(null)
      ownDraftRef.current = null
      dropPartner()
      const urlParams = new URLSearchParams(window.location.search)
      const fromSessionId = urlParams.get('from')
      const templateParam = urlParams.get('template')
      const exerciseParam = urlParams.get('exercise')
      const requestedDate = urlParams.get('date')
      const requestedLoad = DAY_LOADS.find(l => String(l) === urlParams.get('load')) ?? 1

      if (requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
        setDate(requestedDate)
      }

      const [ts, es, storedDraft, settings, counts, sessions] = await Promise.all([
        getAllTemplates(),
        getAllExercises(),
        getActiveWorkout(),
        loadLogSettings(),
        getExerciseTrainingCounts(mondayISO(13)),
        getAllSessions()
      ])
      const activeDraft = storedDraft && rebindDraft(storedDraft, ts, es)
      // Även ett återupptaget pass och Kör igen: annars frågar "Vill du höja?" mitt i ett pass efter ett långt uppehåll
      const gapFor = (templateId: string, name: string) => ts.some(t => t.id === templateId) ? programGap(sessions, name, todayISO()) : null
      setLogSettings(settings)
      setTrainingCounts(counts)

      setTemplates(ts)
      setAllExercises(es)

      // Ett pågående pass med set skrevs förut tyst över av första setet i det nya passet.
      // Nu visas utkastet, och samma program som utkastet är bara att fortsätta.
      const draftWithSets = activeDraft && activeDraft.exercises.some(e => e.setEntries.length > 0) ? activeDraft : undefined
      const requestedTemplate = templateParam ? findProgram(ts, templateParam) : undefined
      const resumeInstead = !!draftWithSets && (!!fromSessionId || !!templateParam)
      setPendingStart(null)
      if (draftWithSets && (fromSessionId || (requestedTemplate && requestedTemplate.id !== draftWithSets.templateId))) {
        const label = fromSessionId ? (await getSession(fromSessionId))?.templateName : requestedTemplate?.name
        if (label) setPendingStart({ search: window.location.search, label })
      }

      // Priority 1: explicitly requested ?from=<sessionId>
      if (fromSessionId && !resumeInstead) {
        try {
          const session = await getSession(fromSessionId)
          if (session) {
            setSelectedTemplateId(session.templateId)
            const formExercises: LogFormExercise[] = session.exercises.map(e => ({
              exerciseId: e.exerciseId,
              exerciseName: e.exerciseName,
              setEntries: plannedSets({ date: session.date, setEntries: e.setEntries, sameProgram: true }, undefined, es.find(x => x.id === e.exerciseId)?.kind === 'bodyweight')
            }))
            pristineRef.current = formExercises
            setExercises(formExercises)
            setGapDays(gapFor(session.templateId, session.templateName))
            setDate(todayISO())
            setStartTime(nowISO())
            void fetchPreviousPerformances(formExercises.map(e => e.exerciseId), session.templateName)
          }
        } catch (err) {
          console.error('Failed to load session for prefill:', err)
        }
      }
      // Priority 2: explicitly requested ?template=<name>
      else if (templateParam && !resumeInstead) {
        if (requestedTemplate) {
          setSelectedTemplateId(requestedTemplate.id)
          await loadTemplateIntoExercises(requestedTemplate, es, requestedLoad)
        }
      }
      // Explicit "Lägg till i pass" från övningsdatabasen. Pågående utkast behålls.
      else if (exerciseParam) {
        const existing = es.find(e => e.name.trim().toLocaleLowerCase('sv-SE') === exerciseParam.trim().toLocaleLowerCase('sv-SE'))
        const last = existing ? await getLastPerformanceForExercise(existing.id) : null
        const added: LogFormExercise = { exerciseId: existing?.id || `new-${Date.now()}`, exerciseName: existing?.name || exerciseParam, setEntries: plannedSets(last, undefined, existing?.kind === 'bodyweight') }
        const draftExercises = activeDraft?.exercises.some(e => e.setEntries.length > 0) ? activeDraft.exercises : []
        const withAdded = [...draftExercises, added]
        if (draftExercises.length === 0) pristineRef.current = withAdded
        setExercises(withAdded)
        setFocusedSet({ exIdx: draftExercises.length, setIdx: 0 })
        setOpenExercises(new Set([draftExercises.length]))
        if (activeDraft && draftExercises.length > 0) {
          ownDraftRef.current = activeDraft.startTime ?? ''
          setSelectedTemplateId(activeDraft.templateId)
          setDate(activeDraft.date)
          setStartTime(activeDraft.startTime)
          setDayLoad(activeDraft.dayLoad ?? 1)
          setPartner(activeDraft.partner ?? null)
          setGapDays(gapFor(activeDraft.templateId, activeDraft.templateName))
          void fetchPreviousPerformances(activeDraft.exercises.map(e => e.exerciseId), activeDraft.templateName)
        }
        if (existing) void fetchPreviousPerformances([existing.id])
      }
      // Priority 3: ett faktiskt påbörjat utkast i IndexedDB
      else if (activeDraft && draftWithSets) {
        ownDraftRef.current = activeDraft.startTime ?? ''
        setSelectedTemplateId(activeDraft.templateId)
        setDate(activeDraft.date || todayISO())
        setStartTime(activeDraft.startTime || nowISO())
        setExercises(activeDraft.exercises)
        setDayLoad(activeDraft.dayLoad ?? 1)
        setPartner(activeDraft.partner ?? null)
        setGapDays(gapFor(activeDraft.templateId, activeDraft.templateName))
        // Tillbaka på setet på tur, även om det inte är passets första obockade
        const focus = activeDraft.focus && activeDraft.exercises[activeDraft.focus.exIdx]?.setEntries[activeDraft.focus.setIdx] ? activeDraft.focus : null
        const exIdx = focus?.exIdx ?? Math.max(0, activeDraft.exercises.findIndex(e => e.setEntries.some(s => !s.completed)))
        scrollToSetRef.current = 'resume'
        setFocusedSet(focus ?? { exIdx, setIdx: Math.max(0, activeDraft.exercises[exIdx].setEntries.findIndex(s => !s.completed)) })
        setOpenExercises(new Set([exIdx]))
        void fetchPreviousPerformances(activeDraft.exercises.map(e => e.exerciseId), activeDraft.templateName)
      }

      if (fromSessionId || templateParam || exerciseParam || requestedDate || urlParams.has('snabb')) {
        window.history.replaceState({}, '', window.location.pathname)
      }
    } catch (err) {
      setError('Kunde inte ladda passdata. Försök igen.')
      console.error('Fel vid initiering:', err)
    } finally {
      setLoading(false)
      isInitialLoadRef.current = false
    }
  }

  async function loadTemplateIntoExercises(template: Template, allExList: Exercise[], load: DayLoad = 1) {
    setOpenExercises(new Set([0]))
    setFocusedSet(null)
    activeTemplateRequestRef.current = template.id
    const exMap = new Map(allExList.map(e => [e.id, e]))
    // Ladda förra gången först: den vikten är utgångsläget vid stången, inte mallens startvärde
    const [lastPerformances, exerciseRecords, sessions] = await Promise.all([
      Promise.all(template.exercises.map((te: TemplateExercise) => getLastPerformanceForExercise(te.exerciseId, template.name))),
      Promise.all(template.exercises.map((te: TemplateExercise) => getExerciseRecords(te.exerciseId))),
      getAllSessions()
    ])
    // Ett snabbare mallbyte hann före medan vi väntade: släpp det här svaret
    if (activeTemplateRequestRef.current !== template.id) return
    setRecords(prev => {
      const next = { ...prev }
      template.exercises.forEach((te: TemplateExercise, idx: number) => { next[te.exerciseId] = exerciseRecords[idx] })
      return next
    })
    const formExercises: LogFormExercise[] = template.exercises.map((te: TemplateExercise, idx: number) => ({
      exerciseId: te.exerciseId,
      exerciseName: exMap.get(te.exerciseId)?.name || '',
      // Seten är ifyllda från start (Patrik 2026-12-22, ersätter noll set): bara det som avviker behöver ett tryck
      setEntries: plannedSets(lastPerformances[idx], te.defaultSetEntry, exMap.get(te.exerciseId)?.kind === 'bodyweight')
        .map(s => load === 1 ? s : applyDayLoad(s, load, rulesFor(te.exerciseId, allExList))),
      // Programmets superset gäller bara när partnern fortfarande står direkt under
      ...(te.supersetWith && template.exercises[idx + 1]?.exerciseId === te.supersetWith ? { supersetWithNext: true } : {})
    }))
    pristineRef.current = formExercises
    setExercises(formExercises)
    // Kördes programmet lättare sist fortsätter det där, med de vanliga vikterna ett tryck bort
    const last = previousSameProgram({ id: '', date: '9999-12-31', templateId: template.id, templateName: template.name, createdAt: '', exercises: [] }, sessions)
    setDayLoad(load !== 1 ? load : last?.level ?? 1)
    setGapDays(programGap(sessions, template.name, todayISO()))
    setPreviousPerformances(prev => {
      const next = { ...prev }
      template.exercises.forEach((te: TemplateExercise, idx: number) => {
        const perf = lastPerformances[idx]
        if (perf) next[te.exerciseId] = perf
      })
      return next
    })
  }

  useEffect(() => {
    initSession()
  }, [])

  // Ett nytt program eller pass laddar nya set på samma exIdx:setIdx-nycklar; en kvarvarande
  // kg-draft från förra programmet skulle annars visas på fel set.
  useEffect(() => {
    setInputDrafts({})
  }, [selectedTemplateId])

  // Auto-save to activeWorkout whenever exercises or settings change (after initial load).
  // useLayoutEffect: kopian skrivs i samma andetag som bocken, inte efter nästa bildruta
  useLayoutEffect(() => {
    if (fromOtherTabRef.current) { fromOtherTabRef.current = false; return }
    // Ett fel visar felsidan med tom övningslista: det är inte ett tomt pass, utkastet får ligga kvar
    if (isInitialLoadRef.current || loading || error) return
    // En orörd förifylld lista är en startpunkt, precis som en utan set. Partnerns inskrivna vikter är det inte
    const hasSets = (exercises !== pristineRef.current || partner !== null) && exercises.some(e => e.setEntries.length > 0)
    const draft: ActiveWorkout | null = hasSets ? {
      id: 'current',
      updatedAt: nowISO(),
      date,
      templateId: selectedTemplateId,
      templateName: templates.find(t => t.id === selectedTemplateId)?.name || 'Fritt pass',
      exercises: exercises.map((e, idx) => ({ ...e, order: idx })),
      startTime,
      ...(focusedSet ? { focus: focusedSet } : {}),
      ...(dayLoad === 1 ? {} : { dayLoad }),
      ...(partner ? { partner } : {})
    } : null
    if (draft) writeDraftBackup(draft)
    void (async () => {
      if ((draft || ownDraftRef.current !== null) && await draftTakenElsewhere()) { showDraftTaken(); return }
      // Ett utkast finns först när något kan gå förlorat: minst ett set. Förvalda övningar
      // utan set är en startpunkt, inte ett pågående pass, och lämnar inget spår. Bara ett
      // eget utkast (eller ett gammalt utan set) tas bort: en annan flik kan ha ett pågående pass.
      if (!draft) {
        const stored = ownDraftRef.current === null ? await getActiveWorkout() : undefined
        if (ownDraftRef.current !== null || (stored && !stored.exercises.some(e => e.setEntries.length > 0))) {
          ownDraftRef.current = null
          await clearActiveWorkout()
        }
        return
      }
      await saveActiveWorkout(draft)
      ownDraftRef.current = startTime
      setNotStored(false)
    })().catch(err => {
      console.error('Kunde inte spara utkastet:', err)
      setNotStored(true)
    })
  }, [exercises, date, selectedTemplateId, startTime, loading, templates, error, dayLoad, focusedSet, partner])

  // Två flikar på samma utkast: har en annan flik slutfört eller avbrutit passet är utkastet
  // borta (eller ett annat). Då får den här fliken varken återskapa det eller spara passet igen.
  // Fliken släpper sitt inaktuella pass, så Försök igen läser in det som gäller nu
  function showDraftTaken() {
    setError(ownDraftRef.current === null ? OTHER_DRAFT_MESSAGE : DRAFT_TAKEN_MESSAGE)
    ownDraftRef.current = null
    setExercises([])
    dropPartner()
  }

  function draftTakenElsewhere(): Promise<boolean> {
    return isDraftTakenElsewhere(ownDraftRef.current, startTime)
  }

  // Samma pass öppet i två flikar: följ med i den andras ändringar i stället för att skriva över dem med gamla set
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const other = draftFromOtherTab(event, ownDraftRef.current)
      if (!other) return
      fromOtherTabRef.current = true
      setJustDone(null)
      setExercises(other.exercises)
      setDate(other.date)
      setSelectedTemplateId(other.templateId)
      setDayLoad(other.dayLoad ?? 1)
      setPartner(other.partner ?? null)
      // Skivorna flyttades i den andra fliken: visa hela laddningen i stället för ett inaktuellt byte
      setOnBar(null)
      setFocusedSet(other.focus ?? null)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Platå: när ett pass öppnas och minst en övning stått still i PLATEAU_SESSIONS pass frågar
  // dialogen en gång. En övning med ett väntande förslag frågas inte om igen.
  const plateauKey = `${date}|${selectedTemplateId}`
  const knownExerciseIds = exercises.map(e => e.exerciseId).filter(id => id && !id.startsWith('new-')).join(',')
  useEffect(() => {
    // Kontrollen märker datum och de övningar som faktiskt är laddade, inte programmet i
    // väljaren: vid ett programbyte byts programmet direkt men övningarna laddas först efteråt
    if (!shouldRunPlateauCheck({ loading, date, exerciseIds: knownExerciseIds, checkedKey: plateauCheckedRef.current })) return
    plateauCheckedRef.current = plateauCheckedKey(date, knownExerciseIds)
    setStalled([])
    // Tillbaka efter ett uppehåll eller ett lättare pass: fel dag att tjata om mer vikt
    if (comebackLoad(gapDays) !== null || (dayLoad !== 1 && dayLoad !== 'step')) return
    let cancelled = false
    void (async () => {
      const asked = await (await getDB()).get('settings', PLATEAU_ASKED_KEY)
      const items: PlateauItem[] = []
      for (const id of knownExerciseIds.split(',')) {
        const meta = allExercises.find(e => e.id === id)
        const history = await getExerciseHistory(id)
        const bodyweight = meta?.kind === 'bodyweight'
        const top = topSet(history[history.length - 1]?.setEntries ?? [], bodyweight)
        if (!meta || !top || meta.progression?.next || !isPlateau(history, { kind: meta.kind, holdAt: meta.progression?.holdAt })) continue
        items.push({ exerciseId: id, name: meta.name, weight: top.weight, reps: top.reps, run: plateauLength(history, bodyweight), step: stepFor(meta.equipment, meta.name) })
      }
      if (cancelled) return
      setStalled(items)
      if (items.length > 0 && asked?.value !== plateauKey) setPlateauItems(items)
    })().catch(err => console.error('Kunde inte läsa platåer:', err))
    return () => { cancelled = true }
  }, [loading, knownExerciseIds, plateauKey])

  // Alla vägar in i passet går genom listan med övningar, så historiken läses härifrån. Går det inte visas ingen rad
  useEffect(() => {
    if (!knownExerciseIds) return
    let cancelled = false
    void Promise.all(knownExerciseIds.split(',').map(async id => [id, await getExerciseHistory(id)] as const))
      .then(rows => { if (!cancelled) setHistories(Object.fromEntries(rows)) })
      .catch(err => console.error('Kunde inte läsa historiken:', err))
    return () => { cancelled = true }
  }, [knownExerciseIds])

  function beatContext(exerciseId: string): BeatContext {
    return { rows: histories[exerciseId] ?? [], date, kind: allExercises.find(e => e.id === exerciseId)?.kind, dayLoad: exercises.find(e => e.exerciseId === exerciseId)?.load ?? dayLoad }
  }

  // Övningens alla set i passet: samma övning kan ligga på två kort
  function setsToday(list: LogFormExercise[], exerciseId: string): ActiveSetEntry[] {
    return list.flatMap(e => e.exerciseId === exerciseId ? e.setEntries : [])
  }

  // Märket jämför med seten före i listan. Meddelandet (`justDone`) med alla klara, också ett som bockades i förväg längre ned
  function winAt(list: LogFormExercise[], exIdx: number, setIdx: number, justDone = false): Win | null {
    const { exerciseId, setEntries } = list[exIdx]
    const set = setEntries[setIdx]
    const all = setsToday(list, exerciseId)
    return set.completed ? winOf(set, justDone ? all.filter(s => s !== set) : all.slice(0, all.indexOf(set)), beatContext(exerciseId)) : null
  }

  // Bockat, eller rättat efter bocken: har ett klart set nu nått övningens mål? Är målet redan nått i historiken är det tyst
  function celebrateGoal(before: LogFormExercise[], after: LogFormExercise[]) {
    const today = todayISO()
    const hits = allExercises.flatMap(({ id, name, goal, perSide }) => {
      const rows = histories[id]
      if (!goal || !rows || goalsHitRef.current.has(id)) return []
      const met = (list: LogFormExercise[]) => reachedOn([{ date, setEntries: setsToday(list, id).filter(s => s.completed) }], goal, today) !== null
      return met(after) && !met(before) && !reachedOn(rows, goal, today) ? [{ id, name, text: goalText(goal, perSide) }] : []
    })
    if (hits.length === 0) return
    for (const h of hits) goalsHitRef.current.add(h.id)
    setGoalHit({ after, name: hits[0].name, text: hits[0].text })
    setCelebrating(true)
  }

  function setProgression(exerciseId: string, progression: ExerciseProgression) {
    setAllExercises(prev => prev.map(e => {
      if (e.id !== exerciseId) return e
      const next: Exercise = { ...e }
      delete next.progression
      if (progression.holdAt !== undefined || progression.next) next.progression = progression
      return next
    }))
    // Synkfel visas av synkbannern; valet ligger redan lokalt
    saveExerciseProgression(exerciseId, progression).catch(err => console.error('Kunde inte spara höjningsförslaget:', err))
  }

  // Egna val per övning (stångvikt med flera). En övning som inte finns i katalogen än har inget att spara på.
  function setExerciseSettings(exerciseId: string, settings: ExerciseSettings) {
    if (!allExercises.some(e => e.id === exerciseId)) return
    setAllExercises(prev => prev.map(e => e.id === exerciseId ? applyExerciseSettings(e, settings) : e))
    saveExerciseSettings(exerciseId, settings).catch(err => console.error('Kunde inte spara övningens val:', err))
  }

  function handlePlateauChoice(choice: PlateauChoice, heldIds: string[]) {
    const items = plateauItems ?? []
    setPlateauItems(null)
    void getDB().then(db => db.put('settings', { key: PLATEAU_ASKED_KEY, value: plateauKey })).catch(() => undefined)
    for (const item of items.filter(i => heldIds.includes(i.exerciseId))) setProgression(item.exerciseId, { holdAt: item.weight })
    const chosen = items.filter(i => !heldIds.includes(i.exerciseId))
    if (choice === 'step') {
      // Direkt i dagens set. En övning utan öppna set får steget som förslag i stället
      setExercises(current => current.map(ex => {
        const item = chosen.find(i => i.exerciseId === ex.exerciseId)
        return item ? { ...ex, setEntries: ex.setEntries.map(s => isOpenWorkSet(s) ? applyTarget(s, nextStep(item, item.step)) : s) } : ex
      }))
      for (const item of chosen) {
        if (!exercises.some(ex => ex.exerciseId === item.exerciseId && ex.setEntries.some(isOpenWorkSet))) setProgression(item.exerciseId, { next: nextStep(item, item.step) })
      }
    }
    // Ett nej lämnar kvar knuffen vid övningen, ett "håll med flit" gör det inte
    setStalled(choice === 'no' ? chosen : [])
    if (choice === 'test') {
      // AMRAP-setet först bland arbetsseten, efter eventuell uppvärmning, på samma vikt som nu
      setExercises(current => current.map(ex => {
        const item = chosen.find(i => i.exerciseId === ex.exerciseId)
        if (!item || ex.setEntries.some(s => s.calibration)) return ex
        const firstWork = ex.setEntries.findIndex(s => s.type !== 'warmup')
        const at = firstWork === -1 ? ex.setEntries.length : firstWork
        const amrap: ActiveSetEntry = { sets: 1, reps: item.reps, weight: item.weight, completed: false, type: 'failure', calibration: true }
        // Testet tar ett av de ifyllda setens plats, passet blir inte ett set längre
        const rest = ex.setEntries.slice(at)
        const replaced = rest.filter(isOpenWorkSet).length > 1 ? rest.findIndex(isOpenWorkSet) : -1
        return { ...ex, setEntries: [...ex.setEntries.slice(0, at), amrap, ...rest.filter((_, i) => i !== replaced)] }
      }))
      const first = exercises.findIndex(ex => chosen.some(i => i.exerciseId === ex.exerciseId))
      if (first !== -1) {
        setOpenExercises(new Set([first]))
        setFocusedSet(null)
      }
    }
  }

  // Förra passets set som utgångsläge i dag. Ett testset (max reps på gamla vikten) är inget att
  // upprepa: det byts mot passets arbetsset, annars börjar "Som förra gången" på fel vikt och reps.
  function previousWorkSets(exerciseId: string): SetEntry[] {
    const bodyweight = allExercises.find(e => e.id === exerciseId)?.kind === 'bodyweight'
    return expandedWorkSets(previousPerformances[exerciseId]?.setEntries ?? [], bodyweight)
  }

  // Förra passets toppset. Kroppsviktsövningar räknar även 0 kg (bara kroppen).
  function previousTop(exerciseId: string) {
    const bodyweight = allExercises.find(e => e.id === exerciseId)?.kind === 'bodyweight'
    return topSet(previousWorkSets(exerciseId), bodyweight)
  }

  // Övningens vanliga reps och steg: det AMRAP-setet räknas mot
  function calibrationResult(ex: LogFormExercise, set: ActiveSetEntry) {
    const meta = allExercises.find(e => e.id === ex.exerciseId)
    const usualReps = previousTop(ex.exerciseId)?.reps ?? set.reps
    return calibrationTarget(set.weight, set.reps, usualReps, stepFor(meta?.equipment, ex.exerciseName))
  }

  // Antal arbetsset förra gången: raderna på toppvikten. Pass ur Excel-seeden har en rad med sets: 3.
  function previousWorkSetCount(exerciseId: string): number {
    const prevSets = previousWorkSets(exerciseId)
    const prevTop = previousTop(exerciseId)
    return prevSets.filter(s => s.weight === prevTop?.weight).reduce((sum, s) => sum + (s.sets || 1), 0)
  }

  // Ett förslag på ett obockat set: vikten byts, och utan vikt (bara kroppen) är det repsen som höjs
  function applyTarget(s: ActiveSetEntry, target: { weight: number; reps: number }): ActiveSetEntry {
    const { base: _base, ...rest } = s
    return target.weight === 0 ? { ...rest, weight: 0, reps: target.reps } : { ...rest, weight: target.weight }
  }

  function rulesFor(exerciseId: string, list = allExercises) {
    const meta = list.find(e => e.id === exerciseId)
    return loadRules(stepFor(meta?.equipment, meta?.name ?? ''), meta)
  }

  // "Vikter i dag" för hela passet: klara set och vikter satta för hand ligger kvar
  const loadOf = (ex: LogFormExercise): DayLoad => ex.load ?? dayLoad

  // En övnings vikter. Står alla övningar på samma val är det hela passets, så passet sparas som lättare
  function chooseExerciseLoad(exIdx: number, load: DayLoad) {
    if (exercises.every((ex, i) => i === exIdx || loadOf(ex) === load)) { chooseDayLoad(load); return }
    setExercises(exercises.map((ex, i) => i === exIdx ? { ...ex, load, setEntries: ex.setEntries.map(s => applyDayLoad(s, load, rulesFor(ex.exerciseId))) } : ex))
    setInputDrafts({})
    triggerHaptic(20)
  }

  function chooseDayLoad(load: DayLoad) {
    setDayLoad(load)
    setExercises(exercises.map(ex => ({ ...ex, load: undefined, setEntries: ex.setEntries.map(s => applyDayLoad(s, load, rulesFor(ex.exerciseId))) })))
    setInputDrafts({})
    triggerHaptic(20)
  }

  // Knuffen: minsta steget på övningens kvarvarande set
  function takeNudge(exerciseIdx: number, item: PlateauItem) {
    setExercises(exercises.map((ex, i) => i === exerciseIdx ? { ...ex, setEntries: ex.setEntries.map(s => isOpenWorkSet(s) ? applyTarget(s, nextStep(item, item.step)) : s) } : ex))
    setInputDrafts({})
    triggerHaptic(20)
  }

  function saveSettings(patch: Partial<LogSettings>) {
    const next = { ...logSettings, ...patch }
    setLogSettings(next)
    saveLogSettings(next).catch(err => console.error('Kunde inte spara valet:', err))
  }

  // "Resten på N kg" efter testsetet: resten av dagens set på testets vikt och de vanliga repsen.
  // Tar du en höjning i dag är passet loggat på nya vikten, så förslaget till nästa gång rensas.
  function fillAfterTest(exerciseIdx: number) {
    const ex = exercises[exerciseIdx]
    const test = ex.setEntries.find(s => s.calibration)
    const meta = allExercises.find(e => e.id === ex.exerciseId)
    if (!test) return
    const result = calibrationResult(ex, test)
    const setEntries: ActiveSetEntry[] = ex.setEntries.some(isOpenWorkSet)
      ? ex.setEntries.map(s => isOpenWorkSet(s) ? applyTarget(s, result) : s)
      : [...ex.setEntries, ...Array.from({ length: Math.max(1, previousWorkSetCount(ex.exerciseId) - 1) }, () => ({ sets: 1, reps: result.reps, weight: result.weight, completed: false, type: 'normal' as const }))]
    const newExercises = [...exercises]
    newExercises[exerciseIdx] = { ...ex, setEntries }
    setExercises(newExercises)
    setInputDrafts({})
    if (meta && result.passed) setProgression(meta.id, { holdAt: meta.progression?.holdAt })
    triggerHaptic(20)
  }

  // "Ta förslaget": vikten sätts på de arbetsset som är kvar, eller läggs in som lika många set som förra gången
  function takeSuggestion(exerciseIdx: number) {
    const ex = exercises[exerciseIdx]
    const meta = allExercises.find(e => e.id === ex.exerciseId)
    const next = meta?.progression?.next
    if (!meta || !next) return
    const setEntries: ActiveSetEntry[] = ex.setEntries.length === 0
      ? Array.from({ length: Math.max(1, previousWorkSetCount(ex.exerciseId)) }, () => ({ sets: 1, reps: next.reps, weight: next.weight, completed: false, type: 'normal' as const }))
      : ex.setEntries.map(s => isOpenWorkSet(s) ? applyTarget(s, next) : s)
    const newExercises = [...exercises]
    newExercises[exerciseIdx] = { ...ex, setEntries }
    setExercises(newExercises)
    setInputDrafts({})
    setProgression(meta.id, { holdAt: meta.progression?.holdAt })
    triggerHaptic(20)
  }

  // Kortkommandon på desktop: Ctrl+Enter slutför passet, Escape stänger det som är öppet.
  // Inget mer förrän något saknas på riktigt; fler tangenter är fler saker att glömma.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault()
        handleFinishSession()
      } else if (event.key === 'Escape') {
        setCancelDialogOpen(false)
        setFinishDialogOpen(false)
        setShowSaveTemplate(false)
        setRpePicker(null)
        setTypePicker(null)
        setPicker(null)
        setPlateCalcModal(prev => ({ ...prev, isOpen: false }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Samma regel som utkastet: en orörd förifylld lista är inget pågående pass
  function requestTemplate(newTemplateId: string) {
    if (totalSetsCount > 0 && (exercises !== pristineRef.current || partner)) setSwitchTo(newTemplateId)
    else void handleSelectTemplate(newTemplateId)
  }

  // Template switch handler with race-condition prevention
  async function handleSelectTemplate(newTemplateId: string) {
    setSelectedTemplateId(newTemplateId)
    dropPartner()
    setOpenExercises(new Set([0]))
    activeTemplateRequestRef.current = newTemplateId

    const template = templates.find(t => t.id === newTemplateId)
    if (!template) {
      setDayLoad(1)
      setGapDays(null)
      setExercises([])
      return
    }

    const allEx = allExercises.length > 0 ? allExercises : await getAllExercises()
    if (activeTemplateRequestRef.current !== newTemplateId) return

    await loadTemplateIntoExercises(template, allEx)
  }

  // Slår setet övningens tyngsta set eller bästa e1RM? Uppvärmning räknas inte.
  function isRecordSet(exerciseId: string, set: ActiveSetEntry): boolean {
    const rec = records[exerciseId]
    if (!rec || !set.completed || set.weight <= 0 || set.type === 'warmup') return false
    return set.weight > rec.maxWeight || (epley1RM(set.weight, set.reps) ?? 0) > rec.maxE1RM
  }

  // Toggle set completion and trigger rest timer + haptics
  function toggleSetCompleted(exerciseIdx: number, setIdx: number) {
    const ex = exercises[exerciseIdx]
    const currentSet = ex.setEntries[setIdx]
    const nextCompleted = !currentSet.completed

    // Superset: samma arbetsset i de kopplade övningarna bockas med
    const newExercises = setCompletedInSuperset(exercises, exerciseIdx, setIdx, nextCompleted)
    const newSetEntries = newExercises[exerciseIdx].setEntries
    setExercises(newExercises)
    if (nextCompleted) celebrateGoal(exercises, newExercises)

    // Testsetet bockat: nästa pass vikt sparas som förslag. Avbockat igen: förslaget tas bort.
    const meta = allExercises.find(e => e.id === ex.exerciseId)
    if (currentSet.calibration && meta) {
      const result = calibrationResult(ex, currentSet)
      const passed = nextCompleted && result.passed
      setProgression(meta.id, passed ? { next: { weight: result.weight, reps: result.reps } } : {})
      if (passed) setCelebrating(true)
    }

    if (nextCompleted) {
      lastDoneRef.current = Date.now()
      // Alla set som bockades nu, supersetets också, den tryckta övningen först
      const done = justCompleted(exercises, newExercises, exerciseIdx)
      setJustDone({ sets: done, shape: shapeKey(newExercises) })
      if (partner) {
        const refs = done.filter(({ exIdx, setIdx: si }) => isWorkSet(newExercises[exIdx].setEntries[si]))
        setPartner(startTurn(partner, refs.map(r => newExercises[r.exIdx].exerciseId)))
        setOnBar(theOnlyBar(refs.map(r => ({ exerciseId: newExercises[r.exIdx].exerciseId, load: ownLoad(newExercises[r.exIdx].exerciseId, newExercises[r.exIdx].setEntries[r.setIdx].weight) }))))
      }
      const wins = done.flatMap(({ exIdx, setIdx: si }) => {
        const win = winAt(newExercises, exIdx, si, true)
        return win ? [{ after: newExercises, exIdx, win }] : []
      })
      setWon(wins[0] ?? null)
      // Rekordet och ditt bästa får den långa vibrationen, samma som när passet sparas
      triggerHaptic(wins.length > 0 || isRecordSet(ex.exerciseId, newSetEntries[setIdx]) ? [60, 40, 100] : 50)
      // Övningens egen vilotid om den har en, annars timerns valda snabbval
      // Efter passets sista set väntar Slutför, inte en vila
      if (!newExercises.every(e => e.setEntries.length > 0 && e.setEntries.every(s => s.completed))) startRestTimer(meta?.restSeconds)
      // Testets resultat och "Resten på N kg" står på kortet: täck det inte
      if (currentSet.calibration) setRestOpen(false)
      // Under vilan justeras nästa set, inte det som nyss gjordes
      scrollToSetRef.current = 'next'
      const after = newSetEntries.findIndex((s, i) => i > setIdx && !s.completed)
      const nextOpen = after !== -1 ? after : newSetEntries.findIndex(s => !s.completed)
      setFocusedSet({ exIdx: exerciseIdx, setIdx: nextOpen === -1 ? setIdx : nextOpen })
      // Efter testsetet stannar kortet öppet: resultatet och "Resten på N kg" står där
      // Ett superset är klart först när hela gruppen är det, och då fälls hela gruppen ihop
      const group = supersetGroup(newExercises, exerciseIdx)
      if (!currentSet.calibration && group.every(i => newExercises[i].setEntries.every(s => s.completed))) {
        const last = group[group.length - 1]
        const isLeft = (candidate: LogFormExercise) => candidate.setEntries.length === 0 || candidate.setEntries.some(s => !s.completed)
        const below = newExercises.findIndex((candidate, index) => index > last && isLeft(candidate))
        // Inget kvar nedanför: då det som hoppades över längre upp
        const nextIndex = below !== -1 ? below : newExercises.findIndex(isLeft)
        // Den klara fälls ihop och nästa öppnas; övriga kort du själv öppnat rörs inte
        if (nextIndex !== -1) {
          setOpenExercises(prev => new Set([...prev].filter(i => !group.includes(i)).concat(nextIndex)))
          focusExercise(newExercises, nextIndex)
        }
      }
    } else if (partner?.exercises.some(e => e.up && e.exerciseId === ex.exerciseId)) {
      // Felbockat: då är det inte partnerns tur än. Gjorda partnerset ligger kvar
      setPartner(startTurn(partner, []))
    }
  }

  function dropPartner() {
    setPartner(null)
    setOnBar(null)
  }

  const barOf = (exerciseId: string) => {
    const meta = allExercises.find(e => e.id === exerciseId)
    return barWeightFor(meta?.equipment, meta?.barWeight)
  }

  // Skivorna för din vikt. Kör partnern samma övning delar ni de inre, se pairPlates
  function ownLoad(exerciseId: string, weight: number): BarLoad | null {
    const bar = barOf(exerciseId)
    if (bar === null || weight <= 0) return null
    const shared = partner?.exercises.find(e => e.exerciseId === exerciseId)
    return shared ? pairPlates(weight, barPartnerWeight(shared), bar)[0] : barLoad(weight, bar)
  }

  function partnerLoad(e: PartnerExercise): BarLoad | null {
    const bar = barOf(e.exerciseId)
    const weight = barPartnerWeight(e)
    if (bar === null || weight <= 0) return null
    const mine = setsToday(exercises, e.exerciseId).filter(isWorkSet)
    const own = mine.find(s => !s.completed) ?? mine[mine.length - 1]
    return own ? pairPlates(weight, own.weight, bar)[0] : barLoad(weight, bar)
  }

  // Vad som sitter på stången går bara att följa när en enda övning i turen har en
  function theOnlyBar(rows: { exerciseId: string; load: BarLoad | null }[]): OnBar | null {
    const bars = rows.flatMap(r => r.load ? [{ exerciseId: r.exerciseId, plates: r.load.plates }] : [])
    return bars.length === 1 ? bars[0] : null
  }

  function plateTexts(exerciseId: string, load: BarLoad | null, onlyBar: boolean): { plates: string | null; change: string | null } {
    if (!load) return { plates: null, change: null }
    return {
      plates: `På stången: ${formatBarLoad(load, barOf(exerciseId) ?? 0)}`,
      change: onlyBar && onBar?.exerciseId === exerciseId ? plateChange(onBar.plates, load.plates) : null
    }
  }

  // Samma spärr som Klar: knappen dyker upp under en tumme som nyss tryckt
  function takeTurn(next: () => void) {
    if (Date.now() - lastDoneRef.current <= DOUBLE_TAP_MS) return
    lastDoneRef.current = Date.now()
    focusTurnRef.current = true
    next()
    triggerHaptic(50)
  }

  function handlePartnerDone() {
    if (!partner) return
    const bar = theOnlyBar(partner.exercises.filter(e => e.up).map(e => ({ exerciseId: e.exerciseId, load: partnerLoad(e) })))
    setOnBar(prev => bar && { ...bar, before: prev })
    setPartner(finishTurn(partner, id => setsToday(exercises, id).some(s => !s.completed && isWorkSet(s))))
  }

  function handlePartnerUndo() {
    if (!partner) return
    setOnBar(prev => prev?.before ?? null)
    setPartner(undoTurn(partner))
  }

  // Setet på tur blir övningens första obockade
  function focusExercise(list: LogFormExercise[], exIdx: number) {
    setFocusedSet({ exIdx, setIdx: Math.max(0, list[exIdx].setEntries.findIndex(s => !s.completed)) })
  }

  // Ändrar setet, och resten av övningens kvarvarande set när "Ändra alla set" är på
  function changeSet(exerciseIdx: number, setIdx: number, patch: { weight?: number; reps?: number }, before = exercises) {
    const ex = exercises[exerciseIdx]
    const after = exercises.map((e, i) => i === exerciseIdx ? { ...e, setEntries: changeSets(ex.setEntries, setIdx, patch, logSettings.sameForAll) } : e)
    setExercises(after)
    lastChangeRef.current = after
    const old = before[exerciseIdx]?.setEntries ?? []
    setUndo(flattened(old, after[exerciseIdx].setEntries, patch.weight !== undefined ? 'weight' : 'reps') ? { before, after } : null)
    return after
  }

  // Skrivet i ett fält. null: det skrivna suddades eller går inte att läsa, då gäller värdet före (ett suddat "85" sparades som 8).
  // Har något annat hänt sedan fältet fick fokus (iOS behåller fokus när Klar trycks) räknas "före" därifrån.
  function typeSet(exerciseIdx: number, setIdx: number, patch: { weight?: number; reps?: number } | null) {
    if (exercises !== lastChangeRef.current || !typedFromRef.current) typedFromRef.current = exercises
    const before = typedFromRef.current
    if (patch) changeSet(exerciseIdx, setIdx, patch, before)
    else {
      setExercises(before)
      setUndo(null)
    }
  }

  // Uppvärmning: tre set före första arbetssetet, 40, 60, 80 % avrundat till 2,5 kg, aldrig under stången
  function addWarmup(exerciseIdx: number) {
    const ex = exercises[exerciseIdx]
    const working = ex.setEntries.find(s => s.type !== 'warmup' && s.weight > 0)
    if (!working) return
    const meta = allExercises.find(e => e.id === ex.exerciseId)
    const warm: ActiveSetEntry[] = warmupSets(working.weight, barWeightFor(meta?.equipment, meta?.barWeight)).map(s => ({ sets: 1, reps: s.reps, weight: s.weight, completed: false, type: 'warmup' }))
    const newExercises = [...exercises]
    newExercises[exerciseIdx] = { ...ex, setEntries: [...warm, ...ex.setEntries] }
    setExercises(newExercises)
    triggerHaptic(20)
  }


  function adjustSetValues(exerciseIdx: number, setIdx: number, deltaWeight: number, deltaReps: number) {
    const ex = exercises[exerciseIdx]
    const set = ex.setEntries[setIdx]
    // Två decimaler: hantlar på 8,75 och 18,75 ska inte avrundas till 9,8 och 19,8 av ett steg
    const after = changeSet(exerciseIdx, setIdx, deltaWeight !== 0
      ? { weight: Math.max(0, Math.round((set.weight + deltaWeight) * 100) / 100) }
      : { reps: Math.max(1, set.reps + deltaReps) })
    celebrateGoal(exercises, after)
    // Stegknappen sätter värdet direkt: en kvarvarande draft (mitt i skrivandet) ska inte överskugga den
    if (deltaWeight !== 0) dropDraft(`kg:${exerciseIdx}:${setIdx}`)
    if (deltaReps !== 0) dropDraft(`reps:${exerciseIdx}:${setIdx}`)
    triggerHaptic(20)
  }

  // −1 och +1 i den stora vilan: bara setet du nyss gjorde. Panelen kan ha ett halvskrivet värde,
  // och suddas det ska rättningen inte följa med tillbaka
  function correctDone(exerciseIdx: number, setIdx: number, delta: number) {
    adjustSetValues(exerciseIdx, setIdx, 0, delta)
    lastChangeRef.current = null
  }

  function updateSet(exerciseIdx: number, setIdx: number, patch: Partial<ActiveSetEntry>) {
    setExercises(current => {
      const ex = current[exerciseIdx]
      if (!ex || !ex.setEntries[setIdx]) return current
      const newSetEntries = [...ex.setEntries]
      newSetEntries[setIdx] = { ...newSetEntries[setIdx], ...patch }
      const next = [...current]
      next[exerciseIdx] = { ...ex, setEntries: newSetEntries }
      return next
    })
  }

  // "Som förra gången": fyller på med förra passets set från den plats du står på,
  // vikt och reps, obockade. Från noll set blir det hela förra passet på ett tryck.
  function withLastSets(ex: LogFormExercise): LogFormExercise {
    const missing = previousWorkSets(ex.exerciseId).slice(ex.setEntries.filter(isWorkSet).length)
    if (missing.length === 0) return ex
    const added: ActiveSetEntry[] = missing.map(s => ({ sets: 1, reps: s.reps, weight: s.weight, completed: false, type: 'normal' }))
    return { ...ex, setEntries: [...ex.setEntries, ...added] }
  }

  function fillFromLast(exerciseIdx: number) {
    const newExercises = [...exercises]
    newExercises[exerciseIdx] = withLastSets(exercises[exerciseIdx])
    setExercises(newExercises)
    triggerHaptic(20)
  }

  // Samma sak för hela passet på ett tryck (Patrik 2026-10-28)
  function fillAllFromLast() {
    setExercises(exercises.map(withLastSets))
    triggerHaptic(20)
  }

  // Vald i övningsväljaren: läggs sist, eller tar platsen för den som byts. Set du redan bockat stannar på den gamla.
  async function pickExercise(name: string) {
    const swap = picker?.swap ?? null
    setPicker(null)
    const existing = allExercises.find(e => e.name.trim().toLowerCase() === name.trim().toLowerCase())
    const program = templates.find(t => t.id === selectedTemplateId)?.name
    const last = existing ? await getLastPerformanceForExercise(existing.id, program) : null
    if (existing) void fetchPreviousPerformances([existing.id], program)
    const setEntries = existing
      ? plannedSets(last, undefined, existing.kind === 'bodyweight').map(s => applyDayLoad(s, dayLoad, rulesFor(existing.id)))
      : []
    const added: LogFormExercise = {
      exerciseId: existing?.id ?? `new-${Date.now()}`,
      exerciseName: existing?.name ?? name.trim(),
      setEntries: setEntries.length > 0 ? setEntries : Array.from({ length: 3 }, () => ({ sets: 1, reps: 10, weight: 0, completed: false, type: 'normal' as const }))
    }
    const old = swap === null ? undefined : exercises[swap]
    const kept = old?.setEntries.filter(s => s.completed) ?? []
    const at = swap === null ? exercises.length : kept.length > 0 ? swap + 1 : swap
    const next = swap === null || !old ? [...exercises, added]
      : kept.length > 0 ? unlinkAt(exercises, swap).flatMap((e, i) => i === swap ? [{ ...e, setEntries: kept }, added] : [e])
      : exercises.map((e, i) => i === swap ? { ...added, ...(e.supersetWithNext ? { supersetWithNext: true } : {}) } : e)
    setExercises(next)
    // Korten under ett nytt kort mitt i listan flyttar ned ett steg
    setOpenExercises(prev => new Set([...prev].map(i => next.length > exercises.length && i >= at ? i + 1 : i)).add(at))
    setFocusedSet({ exIdx: at, setIdx: 0 })
  }

  // Kopplar ihop övningen med den under, eller loss. Valt program minns kopplingen till nästa pass.
  function toggleSuperset(idx: number) {
    const ex = exercises[idx]
    const partner = exercises[idx + 1]
    if (!partner) return
    const linked = !ex.supersetWithNext
    setExercises(prev => prev.map((e, i) => i === idx ? { ...e, supersetWithNext: linked } : e))
    triggerHaptic(20)
    const template = templates.find(t => t.id === selectedTemplateId)
    if (!template || ex.exerciseId.startsWith('new-')) return
    const templateExercises = template.exercises.map(te => {
      if (te.exerciseId !== ex.exerciseId) return te
      const { supersetWith: _old, ...rest } = te
      return linked && !partner.exerciseId.startsWith('new-') ? { ...rest, supersetWith: partner.exerciseId } : rest
    })
    setTemplates(prev => prev.map(t => t.id === template.id ? { ...t, exercises: templateExercises } : t))
    updateTemplate(template.id, { exercises: templateExercises }).catch(err => console.error('Kunde inte spara supersetet i programmet:', err))
  }

  // Väljare och tomma anteckningsfält hör till en plats i listan: när korten byter plats stängs de
  function closeCardTools() {
    setNotesOpen(null)
    setRestPickerOpen(null)
    setRpePicker(null)
    setTypePicker(null)
  }

  function removeExercise(idx: number) {
    closeCardTools()
    const after = unlinkAt(exercises, idx).filter((_, i) => i !== idx)
    setExercises(after)
    setUndo({ before: exercises, after, open: openExercises })
    // Korten under den borttagna flyttar upp ett steg och tar sitt öppet-läge med sig
    setOpenExercises(prev => new Set([...prev].filter(i => i !== idx).map(i => i > idx ? i - 1 : i)))
    setFocusedSet(prev => !prev || prev.exIdx === idx ? null : { ...prev, exIdx: prev.exIdx > idx ? prev.exIdx - 1 : prev.exIdx })
  }

  function addSet(exerciseIdx: number) {
    const ex = exercises[exerciseIdx]
    const lastSet = ex.setEntries[ex.setEntries.length - 1]
    // Nytt set: dagens sista set vinner (du ändrade 40 till 60 och vill ha 60 på nästa), annars förra
    // passets första set, annars programmets standardvärden (det enda stället de används sedan
    // nollsetstarten). Förra passets hela trappa hämtas med "Som förra gången", inte set för set.
    const prevSets = previousWorkSets(ex.exerciseId)
    const programDefault = templates.find(t => t.id === selectedTemplateId)?.exercises.find(te => te.exerciseId === ex.exerciseId)?.defaultSetEntry
    // Efter ett bockat testset gäller testets vikt och de vanliga repsen, inte en kopia av testsetet
    const ref = lastSet?.calibration && lastSet.completed ? calibrationResult(ex, lastSet) : lastSet ?? prevSets[0] ?? programDefault
    const newSet: ActiveSetEntry = {
      sets: 1,
      reps: ref?.reps || 10,
      weight: ref?.weight || 0,
      completed: false,
      type: 'normal',
      ...(lastSet?.base && !lastSet.calibration ? { base: lastSet.base } : {})
    }

    const newExercises = [...exercises]
    newExercises[exerciseIdx] = {
      ...ex,
      setEntries: [...ex.setEntries, newSet]
    }
    setExercises(newExercises)
    focusExercise(newExercises, exerciseIdx)
  }

  function removeSet(exerciseIdx: number, setIdx: number) {
    const ex = exercises[exerciseIdx]
    const newExercises = [...exercises]
    newExercises[exerciseIdx] = {
      ...ex,
      setEntries: ex.setEntries.filter((_, i) => i !== setIdx)
    }
    setExercises(newExercises)
    setUndo({ before: exercises, after: newExercises })
  }

  function moveExercise(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= exercises.length) return
    closeCardTools()
    setJustDone(null)
    // ponytail: en flyttad övning lämnar sitt superset och bryter det den passerar; flytta hela grupper om det blir ett behov
    setExercises(current => {
      const reordered = unlinkAt(current, fromIndex)
      const [moved] = reordered.splice(fromIndex, 1)
      reordered.splice(toIndex, 0, moved)
      return unlinkAt(reordered, toIndex)
    })
    // Setet på tur och öppet-läget följer med kortet, inte platsen
    setFocusedSet(prev => {
      if (!prev) return prev
      const order = exercises.map((_, i) => i)
      const [moved] = order.splice(fromIndex, 1)
      order.splice(toIndex, 0, moved)
      return { ...prev, exIdx: order.indexOf(prev.exIdx) }
    })
    setOpenExercises(prev => {
      const flags = exercises.map((_, i) => prev.has(i))
      const [moved] = flags.splice(fromIndex, 1)
      flags.splice(toIndex, 0, moved)
      return new Set(flags.flatMap((open, i) => open ? [i] : []))
    })
  }

  function startExerciseDrag(event: PointerEvent, index: number) {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget as HTMLButtonElement
    handle.setPointerCapture(event.pointerId)
    draggedExerciseIndexRef.current = index
    setDraggedExerciseIndex(index)
  }

  function continueExerciseDrag(event: PointerEvent) {
    const fromIndex = draggedExerciseIndexRef.current
    if (fromIndex === null) return
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-exercise-index]')
    const toIndex = Number(target?.dataset.exerciseIndex)
    if (!Number.isInteger(toIndex) || toIndex === fromIndex) return
    moveExercise(fromIndex, toIndex)
    draggedExerciseIndexRef.current = toIndex
    setDraggedExerciseIndex(toIndex)
  }

  function endExerciseDrag() {
    draggedExerciseIndexRef.current = null
    setDraggedExerciseIndex(null)
  }

  // Blandat bockat och obockat går inte att tolka: glömt att bocka, eller aldrig kört? Då frågar rutan.
  // Allt bockat sparas direkt, och inget bockat alls också: den som aldrig bockar ska inte få frågan varje pass.
  function handleFinishSession() {
    if (totalSetsCount === 0 || unnamedWithSets || !dateValid || saving) return
    // Ett orört förifyllt pass är inte kört bara för att det går att spara: då frågar rutan också
    if ((completedSetsCount > 0 && completedSetsCount < totalSetsCount) || exercises === pristineRef.current) setFinishDialogOpen(true)
    else void finishSession(false)
  }

  async function finishSession(onlyCompleted: boolean, list = exercises) {
    setFinishDialogOpen(false)
    setSaving(true)
    try {
      if (await draftTakenElsewhere()) { showDraftTaken(); return }
      const template = templates.find(t => t.id === selectedTemplateId)
      const templateTitle = template?.name || 'Fritt pass'
      const kept = list.map(e => onlyCompleted ? { ...e, setEntries: e.setEntries.filter(s => s.completed) } : e)

      // Övningar utan set gjordes inte: de hör inte hemma i historiken
      const validExercises = await Promise.all(
        kept.filter(e => e.setEntries.length > 0).map(async (e, order) => {
          let exerciseId = e.exerciseId
          if (!exerciseId || exerciseId.startsWith('new-')) {
            const ex = await getOrCreateExercise(e.exerciseName)
            exerciseId = ex.id
          }

          return {
            exerciseId,
            exerciseName: e.exerciseName,
            setEntries: e.setEntries.map(savedSet),
            order,
            ...(e.notes?.trim() ? { notes: e.notes.trim() } : {})
          }
        })
      )

      const session = await createSession(date, selectedTemplateId || 'custom', templateTitle, validExercises, durationMinutes(startTime, Date.now(), date, todayISO()), typeof dayLoad === 'number' && dayLoad < 1 ? dayLoad : undefined)
      // Gästen påminns efter varje pass: passen finns bara på enheten tills ett konto skapas
      if (guest) announceGuestSave()
      ownDraftRef.current = null
      stopRestTimer()
      setSaved(true)
      setExercises([])
      // Bara förslaget till nästa gång: ett fel här får inte se ut som att passet inte sparades
      if (partner) await rememberPartner(partner, name => validExercises.find(e => e.exerciseName === name)?.exerciseId).catch(err => console.error('Kunde inte minnas partnerns vikter:', err))
      dropPartner()
      await clearActiveWorkout()
      triggerHaptic([60, 40, 100])
      // Rakt till det sparade passet: översikten överst visar volymen mot förra gången, rekord och kedjan
      navigate(`/history/${session.id}?klart=1`)
    } catch (err) {
      console.error('Kunde inte spara pass:', err)
      // Inte felsidan: dess Försök igen läser in utkastet, som kan sakna de senaste seten
      setNotStored(true)
    } finally {
      setSaving(false)
    }
  }

  async function startPendingInstead() {
    if (!pendingStart) return
    if (!(await draftTakenElsewhere())) await clearActiveWorkout()
    ownDraftRef.current = null
    setExercises([])
    setSelectedTemplateId('')
    setDate(todayISO())
    setStartTime(nowISO())
    setPreviousPerformances({})
    setDayLoad(1)
    setGapDays(null)
    setFocusedSet(null)
    window.history.replaceState({}, '', window.location.pathname + pendingStart.search)
    await initSession()
  }

  async function handleCancelSession() {
    // En annan flik kan redan ha ett nytt pass i utkastet: det får en inaktuell flik inte radera
    if (!(await draftTakenElsewhere())) await clearActiveWorkout()
    ownDraftRef.current = null
    stopRestTimer()
    setCancelDialogOpen(false)
    setExercises([])
    navigate('/')
  }

  async function handleSaveAsTemplate() {
    const named = exercises.filter(e => e.exerciseName.trim())
    if (named.length === 0 || !templateName.trim()) return
    try {
      const templateExercises = await Promise.all(
        named.map(async e => {
          let exerciseId = e.exerciseId
          if (!exerciseId || exerciseId.startsWith('new-')) {
            const ex = await getOrCreateExercise(e.exerciseName)
            exerciseId = ex.id
          }
          return {
            exerciseId,
            defaultSetEntry: programSet(e.setEntries.map(savedSet), allExercises.find(x => x.id === exerciseId)?.kind === 'bodyweight') ?? { sets: 3, reps: 10, weight: 0 }
          }
        })
      )
      // Supersetkopplingarna följer med till det nya programmet
      const withSupersets = templateExercises.map((te, i) => named[i].supersetWithNext && templateExercises[i + 1] ? { ...te, supersetWith: templateExercises[i + 1].exerciseId } : te)
      const newTemplate = await createTemplate(templateName.trim(), withSupersets)
      setTemplates(prev => [...prev, newTemplate].sort((a, b) => a.name.localeCompare(b.name)))
      setSelectedTemplateId(newTemplate.id)
      setShowSaveTemplate(false)
      setTemplateName('')
    } catch (err) {
      console.error('Kunde inte spara program:', err)
      setError('Kunde inte spara program')
    }
  }

  const canPair = exercises.some(e => e.exerciseName.trim())

  async function openPartner() {
    const remembered = await loadRememberedPartner().catch(err => {
      console.error('Kunde inte läsa partnerns vikter:', err)
      return null
    })
    setPartnerOpen({ remembered })
  }

  function openPlateCalculator(weight: number, barWeight: number, exIdx: number, setIdx: number) {
    setPlateCalcModal({ isOpen: true, weight, barWeight, exIdx, setIdx })
  }

  function applyPlateCalculatorWeight(newWeight: number) {
    changeSet(plateCalcModal.exIdx, plateCalcModal.setIdx, { weight: newWeight })
  }

  // Väntande förslag efter ett testset, tills förra passets toppvikt nått det
  function suggestionFor(ex: LogFormExercise) {
    const suggestion = allExercises.find(e => e.id === ex.exerciseId)?.progression?.next
    const prevTop = previousTop(ex.exerciseId)
    return suggestion && !ex.setEntries.some(s => s.calibration) && (!prevTop || !reachedTarget(prevTop, suggestion)) ? suggestion : null
  }

  // Knuffen efter ett nej till "Vill du höja?"
  function nudgeFor(ex: LogFormExercise): PlateauItem | null {
    const stall = stalled.find(i => i.exerciseId === ex.exerciseId)
    return stall && !plateauItems && loadOf(ex) === 1 && !allExercises.find(e => e.id === ex.exerciseId)?.progression?.next && !ex.setEntries.some(s => s.calibration) && ex.setEntries.some(isOpenWorkSet)
      && ex.setEntries.every(s => !isOpenWorkSet(s) || (s.weight <= stall.weight && s.reps <= stall.reps)) ? stall : null
  }

  const setLabel = (ex: LogFormExercise, setIdx: number) => {
    const set = ex.setEntries[setIdx]
    return `${set.type === 'warmup' ? 'uppvärmning' : set.calibration ? 'test' : 'set'} ${setIdx + 1} av ${ex.setEntries.length}`
  }

  // Setet på tur: det du valt, annars övningens första obockade, annars dess sista
  const firstLeft = exercises.findIndex(e => e.setEntries.some(s => !s.completed))
  const curEx = focusedSet && exercises[focusedSet.exIdx] ? focusedSet.exIdx : Math.max(0, firstLeft)
  const curSets = exercises[curEx]?.setEntries ?? []
  const curOpen = curSets.findIndex(s => !s.completed)
  const curSet = focusedSet?.exIdx === curEx && curSets[focusedSet.setIdx] ? focusedSet.setIdx : curOpen !== -1 ? curOpen : curSets.length - 1

  // Den stora vilan. Ett pass som inte går att spara varnar i listan, och frågan om det pågående passet står där: täck dem inte
  const next = nextUp(exercises, { exIdx: curEx, setIdx: curSet })
  const canBigRest = phone && logSettings.bigRest && next.length > 0 && !notStored && !pendingStart
  const bigRest = canBigRest && restOpen && !loading && !error
  const dialogOpen = partnerOpen !== null || cancelDialogOpen || finishDialogOpen || switchTo !== null || picker !== null || plateauItems !== null || plateCalcModal.isOpen
  // Det som ligger bakom vilan ska inte gå att nå med tangentbord eller skärmläsare. Listan själv får inert i JSX,
  // för dialogerna bor i den och behöver fokus i samma rendering som de öppnas
  useLayoutEffect(() => {
    if (!bigRest) return
    const active = document.activeElement
    if (!dialogOpen && active?.closest('.header, .log-session-main')) document.querySelector<HTMLElement>('.rest-view')?.focus()
    const behind = document.querySelectorAll<HTMLElement>('.header, .main > :not(.log-session-layout)')
    behind.forEach(el => { el.inert = true })
    return () => behind.forEach(el => { el.inert = false })
  }, [bigRest, dialogOpen])

  // Träna två: partnerns tur, eller din igen när partnern nyss blev klar
  const partnerUp = partner?.exercises.filter(e => e.up) ?? []
  const ownTurn = partnerUp.length === 0 && !!partner?.exercises.some(e => e.undo)
  const partnerCard = !bigRest && !loading && !error && (partnerUp.length > 0 || ownTurn)
  useLayoutEffect(() => {
    if (focusTurnRef.current) document.querySelector<HTMLElement>('.turn-title')?.focus({ preventScroll: true })
    focusTurnRef.current = false
  }, [partner])
  // Efter rullningen till nästa set ovan: är partnern på tur är det kortet som ska synas
  useEffect(() => {
    const card = partnerCard ? document.querySelector('.partner-card') : null
    const box = card?.getBoundingClientRect()
    if (box && (box.top < 0 || box.bottom > window.innerHeight)) card?.scrollIntoView({ block: 'start' })
  }, [partnerCard, partner])

  // Volym räknas på avbockade set: siffran ska visa vad du lyft, inte vad du planerat
  const totalVolume = exercisesVolume(exercises.map(e => ({ ...e, setEntries: e.setEntries.filter(s => s.completed) })), perSideIds(allExercises))

  const completedSetsCount = exercises.reduce((sum, e) => {
    return sum + e.setEntries.filter(s => s.completed).length
  }, 0)

  const totalSetsCount = exercises.reduce((sum, e) => sum + e.setEntries.length, 0)
  // En namnlös övning med set skulle sparas som en övning utan namn, och den gör snapshoten ogiltig för Workern
  const unnamedWithSets = exercises.some(e => e.setEntries.length > 0 && !e.exerciseName.trim())
  // Ett tömt datumfält gav ett pass utan datum, som kalendern och historiken inte visar
  const dateValid = isISODate(date)

  if (loading) {
    return (
      <div class="log-session-container">
        <h1 class="page-title">Logga pass</h1>
        <Card class="skeleton skeleton-card mb"></Card>
        <Card class="skeleton skeleton-card mb"></Card>
      </div>
    )
  }

  if (error) {
    return (
      <EmptyState
        title="Något gick fel"
        message={error}
        action={<Button onClick={initSession}>Försök igen</Button>}
      />
    )
  }

  const current = curSets[curSet]
  const justWon = won?.after === exercises ? won : null
  const justHit = goalHit?.after === exercises ? goalHit : null
  const target = current ? beatTarget(current, setsToday(exercises, exercises[curEx].exerciseId), beatContext(exercises[curEx].exerciseId)) : { state: 'none' as const }
  const allSetsDone = totalSetsCount > 0 && completedSetsCount === totalSetsCount
  const curMeta = allExercises.find(e => e.id === exercises[curEx]?.exerciseId)
  const comeback = completedSetsCount === 0 && dayLoad === 1 ? comebackLoad(gapDays) : null
  const canLoad = exercises.some(e => e.setEntries.some(s => s.base && isOpenWorkSet(s)))
  const pickerExercises = picker === null ? [] : allExercises
    .filter(e => !exercises.some(x => x.exerciseId === e.id))
    .sort((a, b) => {
      const group = picker.swap === null ? undefined : allExercises.find(e => e.id === exercises[picker.swap ?? -1]?.exerciseId)?.muscleGroup
      const near = (e: Exercise) => group && e.muscleGroup === group ? 1 : 0
      return near(b) - near(a) || (trainingCounts.get(b.id) ?? 0) - (trainingCounts.get(a.id) ?? 0) || a.name.localeCompare(b.name, 'sv')
    })

  const rpeOptions = Array.from({ length: 11 }, (_, i) => 5 + i * 0.5)

  const partnerTurn = partner && partnerUp.length > 0 && (() => {
    const loads = partnerUp.map(partnerLoad)
    const onlyBar = loads.filter(Boolean).length === 1
    return <PartnerTurn
      title={`${possessive(partner.name)} tur`}
      doneLabel={`${partner.name} klar`}
      onDone={() => takeTurn(handlePartnerDone)}
      rows={partnerUp.map((e, i) => {
        const set = currentSet(e) ?? e.done[e.done.length - 1]
        const perSide = allExercises.find(x => x.id === e.exerciseId)?.perSide
        return {
          name: e.exerciseName,
          setLabel: `set ${e.done.length + 1} av ${e.planned.length}`,
          text: formatSet(set) + (perSide ? ' per sida' : ''),
          ...plateTexts(e.exerciseId, loads[i], onlyBar),
          weight: set.weight,
          reps: set.reps,
          kgStep: barOf(e.exerciseId) !== null ? 2.5 : 1,
          onStep: (field, delta) => setPartner(changePartnerSet(partner, e.exerciseId, field === 'weight'
            ? { weight: Math.min(500, Math.max(0, Math.round((set.weight + delta) * 100) / 100)) }
            : { reps: Math.min(999, Math.max(1, set.reps + delta)) }))
        }
      })}
    />
  })()

  const nextIsNew = !!justDone && next.length > 0 && !justDone.sets.some(s => s.exIdx === next[0].exIdx)
  const nextOnlyBar = next.filter(({ exIdx, setIdx }) => ownLoad(exercises[exIdx].exerciseId, exercises[exIdx].setEntries[setIdx].weight)).length === 1
  const nextSets = next.map(({ exIdx, setIdx }) => {
    const ex = exercises[exIdx]
    const set = ex.setEntries[setIdx]
    const load = ownLoad(ex.exerciseId, set.weight)
    const suggestion = suggestionFor(ex)
    const nudge = nudgeFor(ex)
    return {
      name: ex.exerciseName || 'Ny övning',
      setLabel: setLabel(ex, setIdx),
      text: formatSet(set) + (allExercises.find(e => e.id === ex.exerciseId)?.perSide ? ' per sida' : ''),
      ...(ownTurn ? plateTexts(ex.exerciseId, load, nextOnlyBar) : { plates: load && formatBarLoad(load, barOf(ex.exerciseId) ?? 0) }),
      offer: suggestion ? { label: `Ta ${targetLabel(suggestion)}`, take: () => takeSuggestion(exIdx) }
        : nudge ? { label: `Ta ${targetLabel(nextStep(nudge, nudge.step))}`, take: () => takeNudge(exIdx, nudge) }
        : null
    }
  })
  const ownTurnProps = partner && ownTurn ? {
    title: next.length === 0 ? `${partner.name} är klar` : nextIsNew ? 'Din tur, nästa övning' : 'Din tur',
    undoLabel: `Ångra ${possessive(partner.name)} set`,
    onUndo: () => takeTurn(handlePartnerUndo)
  } : undefined

  return (
    <div class={`log-session-layout ${exercises.length > 0 ? 'has-dock' : ''}`}>
      {/* Sidopanel på dator, fast ovanför menyn på telefon */}
      <aside class="log-session-timer" aria-label="Setet på tur och vilotimer">
        <div class="log-session-rail">
          {exercises.length > 0 && <SetDock
            name={exercises[curEx].exerciseName}
            setLabel={current ? setLabel(exercises[curEx], curSet) : 'inga set'}
            target={justHit ? { text: `målet nått, ${justHit.text}`, won: true, exercise: justHit.name }
              : !justWon ? { text: beatTargetText(target, curMeta?.perSide), won: target.state === 'beaten' }
              : justWon.exIdx === curEx ? { text: winText(justWon.win), won: true }
              : { text: `bäst ${justWon.win.ever ? 'någonsin' : 'på 12 veckor'}`, won: true, exercise: exercises[justWon.exIdx].exerciseName }}
            announce={justHit ? `Målet nått: ${justHit.name} ${justHit.text}` : justWon ? `${exercises[justWon.exIdx].exerciseName}. ${winText(justWon.win)}` : ''}
            set={current}
            perSide={curMeta?.perSide}
            kgSteps={barWeightFor(curMeta?.equipment, curMeta?.barWeight) !== null ? [2.5, 10] : [1, 2.5]}
            sameForAll={logSettings.sameForAll}
            onSameForAll={on => saveSettings({ sameForAll: on })}
            onStep={(field, delta) => adjustSetValues(curEx, curSet, field === 'weight' ? delta : 0, field === 'reps' ? delta : 0)}
            onTypeStart={() => { typedFromRef.current = exercises }}
            onType={(field, value) => typeSet(curEx, curSet, value === null ? null : { [field]: value })}
            onUndo={undo && undo.after === exercises ? () => { setExercises(undo.before); if (undo.open) setOpenExercises(undo.open); setUndo(null) } : null}
            onAddSet={() => { setOpenExercises(prev => new Set(prev).add(curEx)); addSet(curEx) }}
            action={allSetsDone ? { label: saving ? 'Sparar…' : 'Slutför och spara', onClick: () => { if (Date.now() - lastDoneRef.current > 1000) handleFinishSession() }, disabled: saving || unnamedWithSets || !dateValid }
              : !current ? null
              : current.completed ? { label: 'Till nästa set', onClick: () => { if (firstLeft !== -1) { setOpenExercises(prev => new Set(prev).add(firstLeft)); focusExercise(exercises, firstLeft) } }, disabled: firstLeft === -1 }
              : { label: 'Klar', onClick: () => { if (Date.now() - lastDoneRef.current > DOUBLE_TAP_MS) toggleSetCompleted(curEx, curSet) } }}
          />}
          {/* Utanför både vilan och listan, som turas om att vara inert */}
          <span class="visually-hidden" role="status">{partner && partnerUp.length > 0 ? `${possessive(partner.name)} tur, ${partnerUp.map(e => `${e.exerciseName} set ${e.done.length + 1}`).join(', ')}` : ownTurnProps?.title ?? ''}</span>
          <RestTimer big={bigRest} canBig={canBigRest} onBig={setRestOpen} waiting={partnerUp.length > 0}>
            {bigRest && partnerTurn}
            {bigRest && <RestNext
              newExercise={nextIsNew}
              compact={partnerUp.length > 0}
              turn={ownTurnProps}
              next={nextSets}
              done={correctable(justDone, exercises).map(({ exIdx, setIdx }) => {
                const ex = exercises[exIdx]
                const set = ex.setEntries[setIdx]
                return { name: ex.exerciseName || 'Ny övning', text: formatSet(set) + (allExercises.find(e => e.id === ex.exerciseId)?.perSide ? ' per sida' : ''), reps: set.reps, onStep: delta => correctDone(exIdx, setIdx, delta) }
              })}
            />}
          </RestTimer>
        </div>
      </aside>

      <div class="log-session-main" inert={bigRest && !dialogOpen}>
        {notStored && <p class="sync-error not-stored" role="alert">{NOT_STORED_MESSAGE}</p>}
        <div class="mb log-session-header">
          <div class="log-title-row">
            <h1 class="page-title m-0">{exercises.length > 0 ? (templates.find(t => t.id === selectedTemplateId)?.name || 'Fritt pass') : 'Logga pass'}</h1>
            {exercises.length > 0 && <details class="log-actions-menu" open={actionsOpen} onToggle={e => setActionsOpen(e.currentTarget.open)}>
              <summary aria-label="Fler passåtgärder">⋯</summary>
              <div class="log-actions-list">
                <button type="button" disabled={unnamedWithSets || !dateValid} onClick={() => { setQuickOpen(true); setActionsOpen(false) }}>Snabblogga passet</button>
                {canPair && <button type="button" onClick={() => { void openPartner(); setActionsOpen(false) }}>{partner ? `Ändra ${possessive(partner.name)} vikter` : 'Träna två'}</button>}
                <button type="button" onClick={() => { setShowSaveTemplate(v => !v); setActionsOpen(false) }}>{showSaveTemplate ? 'Dölj programsparning' : 'Spara som nytt program'}</button>
                <button type="button" class="text-danger" onClick={() => { setCancelDialogOpen(true); setActionsOpen(false) }}>Avbryt pass</button>
              </div>
            </details>}
          </div>
          {totalSetsCount > 0 && (
            <span class="text-xs text-muted">
              {completedSetsCount} av {totalSetsCount} set klara • Lyft volym: {totalVolume.toLocaleString('sv-SE')} kg
            </span>
          )}
          {totalSetsCount > 0 && <div class="log-progress" role="progressbar" aria-label="Klara set" aria-valuenow={completedSetsCount} aria-valuemin={0} aria-valuemax={totalSetsCount || 1}>
            <span style={{ width: `${totalSetsCount ? completedSetsCount / totalSetsCount * 100 : 0}%` }} />
          </div>}
          {/* Datum och program alltid synliga, som en slimmad rad utan etiketter (Patrik 2026-09-04, ersätter pennan från 2026-09-01) */}
          <div class="log-session-meta input-group">
            <input type="date" aria-label="Datum" value={date} onChange={(e: Event) => setDate((e.target as HTMLInputElement).value)} />
            <select aria-label="Program" value={selectedTemplateId} onChange={(e: Event) => requestTemplate((e.target as HTMLSelectElement).value)}>
              <option value="">Fritt pass</option>
              {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {canPair && <button type="button" class="partner-open" onClick={() => void openPartner()}>{partner ? `Tränar med ${partner.name}` : 'Träna två'}</button>}
          </div>
        </div>

        {pendingStart && (
          <Card class="mb" role="status">
            <p class="m-0 mb-sm"><strong>Du har ett pågående pass:</strong> {templates.find(t => t.id === selectedTemplateId)?.name || 'Fritt pass'}, {totalSetsCount} set, startat {formatDateCompact(date)}.</p>
            <div class="flex gap-sm flex-wrap">
              <Button onClick={() => setPendingStart(null)}>Fortsätt det pågående passet</Button>
              <Button variant="secondary" onClick={() => void startPendingInstead()}>Avbryt det och starta {pendingStart.label}</Button>
            </div>
          </Card>
        )}

        {partnerCard && <Card class="mb partner-card">
          {partnerTurn || <RestNext newExercise={false} next={nextSets} done={[]} turn={ownTurnProps} />}
        </Card>}

        {/* Övningslista */}
        <div class="exercise-section mb">
          {exercises.length === 0 ? (
            <Card>
              <EmptyState
                title="Inga övningar tillagda"
                message="Välj ett program ovan eller lägg till din första övning."
                action={<div class="flex gap-sm justify-center flex-wrap">
                  <Button onClick={() => setPicker({ swap: null })}>+ Lägg till övning</Button>
                  {/* Kalendern skickar hit med ?date=, så cardio får samma datum */}
                  <Button variant="secondary" href={`/snabb?date=${date}`}>Snabblogga i efterhand</Button>
                  <Button variant="secondary" href={`/cardio?date=${date}`}>Logga cardio i stället</Button>
                </div>}
              />
            </Card>
          ) : (
            <>
            {exercises.some(ex => previousWorkSets(ex.exerciseId).length > ex.setEntries.filter(isWorkSet).length) && (
              // Inget set loggat ännu: det här är passets vanligaste första tryck, så det får vara huvudknappen
              <Button variant={totalSetsCount === 0 ? 'primary' : 'secondary'} size={totalSetsCount === 0 ? undefined : 'sm'} class={totalSetsCount === 0 ? 'btn-block mb' : 'mb-sm'} onClick={fillAllFromLast}>
                Hela passet som förra gången
              </Button>
            )}
            {/* Hela passet i steg om 5 och 10 %, som viktraden i panelen. En enskild övning väljs i sitt kort */}
            {canLoad && <LoadStepper label="Hela passet" name="hela passet" load={dayLoad} onChange={chooseDayLoad} />}
            {canLoad && comeback !== null && gapDays !== null && (
              <div class="progression-line mb-sm">
                <span>{gapDays} dagar sedan sist. Börja {loadPercent(comeback)} % lättare?</span>
                <Button size="sm" onClick={() => chooseDayLoad(comeback)}>Ta −{loadPercent(comeback)} %</Button>
              </div>
            )}
            <div class="exercise-cards-list">
              {exercises.map((ex, exIdx) => {
                const prev = previousPerformances[ex.exerciseId]
                const prevSets = previousWorkSets(ex.exerciseId)
                const exerciseMeta = allExercises.find(e => e.id === ex.exerciseId)
                const barWeight = barWeightFor(exerciseMeta?.equipment, exerciseMeta?.barWeight)
                const prevTop = previousTop(ex.exerciseId)
                const bodyweight = exerciseMeta?.kind === 'bodyweight'
                const suggestion = suggestionFor(ex)
                const calibrationSet = ex.setEntries.find(s => s.calibration)
                const calibrated = calibrationSet?.completed ? calibrationResult(ex, calibrationSet) : null
                // En plattrad per distinkt vikt bland seten, så tre set på 82,5 ger en rad, inte tre.
                // Klar uppvärmning är redan lastad av och tas bort ur listan
                const needsPlates = (s: ActiveSetEntry) => s.weight > 0 && !(s.completed && s.type === 'warmup')
                const plateWeights = barWeight === null ? [] : Array.from(new Set(ex.setEntries.filter(needsPlates).map(s => s.weight)))
                const expanded = openExercises.has(exIdx)
                const doneCount = ex.setEntries.filter(s => s.completed).length
                const allDone = doneCount > 0 && doneCount === ex.setEntries.length
                const toggleOpen = () => setOpenExercises(prev => {
                  const next = new Set(prev)
                  if (!next.delete(exIdx)) next.add(exIdx)
                  return next
                })
                // Setet på tur när det ligger i det här kortet
                const tool = curEx === exIdx && current ? { setIdx: curSet } : null
                const nudge = nudgeFor(ex)
                return (
                  <Fragment key={exIdx}>
                  <Card
                    class={`exercise-live-card ${ex.supersetWithNext ? 'superset-top' : exIdx === exercises.length - 1 ? 'mb' : ''}${exIdx > 0 && exercises[exIdx - 1].supersetWithNext ? ' superset-bottom' : ''} ${draggedExerciseIndex === exIdx ? 'exercise-row-dragging' : ''}${curEx === exIdx ? ' exercise-current' : ''}`}
                    data-exercise-index={exIdx}
                    onClickCapture={(e: Event) => { if (curEx !== exIdx && !(e.target as Element).closest('.set-row')) focusExercise(exercises, exIdx) }}
                  >
                    <button type="button" class={`exercise-collapse-toggle ${allDone ? 'exercise-collapse-done' : ''}`} aria-expanded={expanded} onClick={toggleOpen}>
                      <span>{ex.exerciseName || 'Ny övning'}</span>
                      <span>{ex.setEntries.length === 0
                        ? (prevTop ? `Förra ${formatSetCompact(prevTop)}` : 'Inga set')
                        : `${allDone ? '✓ ' : ''}${doneCount} av ${ex.setEntries.length} klara`}</span>
                    </button>
                    <div class={expanded ? 'exercise-live-body' : 'exercise-live-body exercise-live-body-collapsed'}>
                    <div class="exercise-live-header flex justify-between items-center mb-sm">
                      <div class="flex items-center gap-2 grow">
                        <button
                          type="button"
                          class="drag-handle"
                          aria-label="Flytta övning"
                          onPointerDown={e => startExerciseDrag(e, exIdx)}
                          onPointerMove={continueExerciseDrag}
                          onPointerUp={endExerciseDrag}
                          onPointerCancel={endExerciseDrag}
                          // iOS startar textmarkering vid långt tryck trots preventDefault på pointerdown; touchstart stoppar den
                          onTouchStart={e => e.preventDefault()}
                        >
                          <span aria-hidden="true">↕</span>
                        </button>
                        <h2 class="exercise-title">{ex.exerciseName || 'Ny övning'}</h2>
                      </div>
                      <button type="button" class="exercise-more-button" aria-label={`Fler val för ${ex.exerciseName}`} aria-expanded={exerciseMenuOpen === exIdx} onClick={() => setExerciseMenuOpen(exerciseMenuOpen === exIdx ? null : exIdx)}>⋯</button>
                      {/* Telefon: pilen sitter där den hopfällda radens pil sitter, så samma tumme öppnar och stänger */}
                      <button type="button" class="exercise-fold-button" aria-label={`Fäll ihop ${ex.exerciseName || 'övningen'}`} onClick={toggleOpen}></button>
                    </div>
                    {exerciseMenuOpen === exIdx && <div class="exercise-options">
                      <button type="button" onClick={() => { setPicker({ swap: exIdx }); setExerciseMenuOpen(null) }}>Byt övning</button>
                      <button type="button" onClick={() => { setNotesOpen(exIdx); setExerciseMenuOpen(null) }}>Anteckning</button>
                      {/* Vägen till plattkalkylatorn för en övning utan känd stång (trap bar): där väljs övningens egen stångvikt */}
                      {exerciseMeta && <button type="button" onClick={() => { setRestPickerOpen(exIdx); setExerciseMenuOpen(null) }}>Vilotid: {exerciseMeta.restSeconds ? `${formatWeight(exerciseMeta.restSeconds / 60)} min` : 'standard'}</button>}
                      {exerciseMeta && ex.setEntries.length > 0 && <button type="button" onClick={() => { openPlateCalculator(ex.setEntries[0].weight, barWeight ?? 20, exIdx, 0); setExerciseMenuOpen(null) }}>Stångvikt</button>}
                      {exerciseMeta && <button type="button" onClick={() => { setExerciseSettings(exerciseMeta.id, { perSide: exerciseMeta.perSide ? undefined : true }); setExerciseMenuOpen(null) }}>{exerciseMeta.perSide ? 'Räkna inte per sida' : 'Räkna reps per sida'}</button>}
                      {exIdx > 0 && <button type="button" onClick={() => { moveExercise(exIdx, exIdx - 1); setExerciseMenuOpen(null) }}>Flytta upp</button>}
                      {exIdx < exercises.length - 1 && <button type="button" onClick={() => { moveExercise(exIdx, exIdx + 1); setExerciseMenuOpen(null) }}>Flytta ned</button>}
                      <button type="button" class="text-danger" onClick={() => { removeExercise(exIdx); setExerciseMenuOpen(null) }}>Ta bort övning</button>
                    </div>}

                    {restPickerOpen === exIdx && exerciseMeta && (
                      <div class="rpe-picker mb-sm" role="group" aria-label={`Vilotid för ${ex.exerciseName}`}>
                        <span class="text-xs text-muted rpe-picker-label">Vilotid efter varje set</span>
                        {REST_MINUTES.map(min => (
                          <button
                            key={min}
                            type="button"
                            class={`set-type-badge rpe-chip rpe-chip-none ${exerciseMeta.restSeconds === min * 60 ? 'rpe-set' : ''}`}
                            onClick={() => { setExerciseSettings(exerciseMeta.id, { restSeconds: min * 60 }); setRestPickerOpen(null) }}
                          >
                            {formatWeight(min)} min
                          </button>
                        ))}
                        <button
                          type="button"
                          class={`set-type-badge rpe-chip rpe-chip-none ${exerciseMeta.restSeconds ? '' : 'rpe-set'}`}
                          onClick={() => { setExerciseSettings(exerciseMeta.id, { restSeconds: undefined }); setRestPickerOpen(null) }}
                        >
                          Standard
                        </button>
                      </div>
                    )}

                    {prev && (prevSets.length > 0 || prev.notes) && (
                      <div class="exercise-prev-banner mb-sm">
                        <span class="text-xs text-muted">
                          Förra gången ({formatDateShort(prev.date)}):{' '}
                          <strong>{joinSetTexts(bySets(prev.setEntries).map(s => formatSet(s) + (s.calibration ? ' (test)' : '')))}</strong>
                          {prev.notes && <span class="exercise-prev-notes"> · {prev.notes}</span>}
                        </span>
                      </div>
                    )}

                    {exerciseMeta?.perSide && <p class="text-xs text-muted m-0 mb-sm">Reps är per sida, volymen räknar båda sidorna.</p>}
                    {bodyweight && <p class="text-xs text-muted m-0 mb-sm">Kg är extra vikt, 0 är bara kroppen.</p>}
                    {suggestion && (
                      <div class="progression-line mb-sm">
                        <span>Förslag: <strong class="tabular-nums">{formatSet(suggestion)}</strong></span>
                        <Button size="sm" onClick={() => takeSuggestion(exIdx)}>Ta {targetLabel(suggestion)}</Button>
                        <Button size="sm" variant="secondary" onClick={() => setProgression(ex.exerciseId, { holdAt: exerciseMeta?.progression?.holdAt })}>Nej tack</Button>
                      </div>
                    )}
                    {nudge && (
                      <div class="progression-line mb-sm">
                        <span>{nudgeText(nudge, barWeight !== null)}</span>
                        <Button size="sm" onClick={() => takeNudge(exIdx, nudge)}>Ta {targetLabel(nextStep(nudge, nudge.step))}</Button>
                      </div>
                    )}
                    {calibrationSet && (
                      <div class="progression-line mb-sm" role="status">
                        {!calibrationSet.completed
                          ? <span>Testset: så många reps du klarar med god form. På stång: stanna när nästa rep känns osäker. Skriv antalet och bocka av.</span>
                          : calibrated?.passed
                            ? <span><strong>{calibrationSet.reps} reps! Du klarade det.</strong> Nytt mål: <strong class="tabular-nums">{formatSet(calibrated)}</strong></span>
                            : <span><strong>{calibrationSet.reps} reps.</strong> Du ligger rätt: stanna på {calibrated ? formatSet(calibrated) : ''} en gång till.</span>}
                        {calibrated && (!ex.setEntries.some(s => !s.calibration && s.type !== 'warmup') || ex.setEntries.some(s => isOpenWorkSet(s) && (s.weight !== calibrated.weight || (calibrated.weight === 0 && s.reps !== calibrated.reps)))) && (
                          <Button size="sm" onClick={() => fillAfterTest(exIdx)}>Resten på {targetLabel(calibrated)}</Button>
                        )}
                      </div>
                    )}

                    {/* Procent på bara kroppen gör inget */}
                    {ex.setEntries.some(s => s.base && s.base.weight > 0 && isOpenWorkSet(s)) && (
                      <LoadStepper small label="Övningen" name={ex.exerciseName} load={loadOf(ex)} onChange={load => chooseExerciseLoad(exIdx, load)} />
                    )}

                    {ex.setEntries.length > 0 && <div class="set-rows-table-wrap">
                      <table class="set-rows-table">
                        <thead>
                          <tr>
                            <th class="col-type">Set</th>
                            <th class="col-prev"><span class="prev-full">Föregående</span><span class="prev-compact">Förra</span></th>
                            <th class="col-kg">Kg</th>
                            <th class="col-reps">Reps{exerciseMeta?.perSide && <span class="col-per-side"> per sida</span>}</th>
                            {logSettings.rpe && <th class="col-rpe">RPE</th>}
                            <th class="col-plate"><span class="visually-hidden">Plattor</span></th>
                            <th class="col-check">Klar</th>
                            <th class="col-del"><span class="visually-hidden">Ta bort</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {ex.setEntries.map((set, setIdx) => {
                            // Förra passets arbetsset i ordning: uppvärmningen har inget att jämföra med
                            const prevSet = isWorkSet(set) ? prevSets[ex.setEntries.slice(0, setIdx).filter(isWorkSet).length] : undefined
                            const isCompleted = Boolean(set.completed)
                            const setType = set.type || 'normal'
                            const pickerOpen = rpePicker?.exIdx === exIdx && rpePicker.setIdx === setIdx
                            const typePickerOpen = typePicker?.exIdx === exIdx && typePicker.setIdx === setIdx
                            const isRecord = isRecordSet(ex.exerciseId, set)
                            const isBest = !isRecord && winAt(exercises, exIdx, setIdx) !== null

                            const badgeLabel = setType === 'normal' ? `${setIdx + 1}` : SET_TYPE_LABELS[setType][0]
                            const weightKey = `kg:${exIdx}:${setIdx}`
                            const repsKey = `reps:${exIdx}:${setIdx}`

                            return (
                              <tr
                                key={setIdx}
                                onClickCapture={() => setFocusedSet({ exIdx, setIdx })}
                                class={`set-row ${tool?.setIdx === setIdx ? 'set-row-current ' : ''}${isCompleted ? 'set-row-completed' : ''} set-type-${setType}`}
                              >
                                <td class="col-type">
                                  {!logSettings.setTypes ? <span class={`set-type-badge badge-${setType}`}>{badgeLabel}</span> : <button
                                    type="button"
                                    class={`set-type-badge badge-${setType}`}
                                    onClick={() => setTypePicker(typePickerOpen ? null : { exIdx, setIdx })}
                                    aria-expanded={typePickerOpen}
                                    aria-label={`Settyp: ${SET_TYPE_LABELS[setType]}, tryck för att ändra`}
                                  >
                                    {badgeLabel}
                                  </button>}
                                  {/* Telefonen har ingen RPE-kolumn: ett satt värde står under setets nummer */}
                                  {logSettings.rpe && set.rpe && <span class="set-rpe-phone tabular-nums"><span class="visually-hidden">RPE </span>@{formatWeight(set.rpe)}</span>}
                                </td>
                                {/* Telefonen visar den kompakta formen, desktop den fulla; CSS väljer */}
                                <td class="col-prev text-xs text-muted tabular-nums" aria-label={prevSet ? formatSet(prevSet) : undefined}>
                                  {prevSet ? <><span class="prev-full">{formatSet(prevSet)}</span><span class="prev-compact">{formatSetCompact(prevSet)}</span></> : '-'}
                                </td>
                                <td class="col-kg">
                                  <div class="input-with-steppers">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      enterKeyHint="next"
                                      value={inputDrafts[weightKey] ?? formatWeight(set.weight)}
                                      aria-label="Kg"
                                      placeholder={prevSet ? formatWeight(prevSet.weight) : undefined}
                                      onFocus={() => { setFocusedSet({ exIdx, setIdx }); typedFromRef.current = exercises }}
                                      onInput={(e: Event) => {
                                        const text = (e.target as HTMLInputElement).value
                                        setInputDrafts(prev => ({ ...prev, [weightKey]: text }))
                                        const parsed = parseDecimal(text)
                                        typeSet(exIdx, setIdx, parsed === null ? null : { weight: Math.max(0, Math.min(500, parsed)) })
                                      }}
                                      onBlur={() => dropDraft(weightKey)}
                                      class="set-input"
                                    />
                                    <div class="stepper-buttons">
                                      <button type="button" onClick={() => adjustSetValues(exIdx, setIdx, 2.5, 0)}>+2,5</button>
                                      <button type="button" onClick={() => adjustSetValues(exIdx, setIdx, -2.5, 0)}>-2,5</button>
                                    </div>
                                  </div>
                                </td>
                                <td class="col-reps">
                                  <div class="input-with-steppers">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      enterKeyHint="next"
                                      value={inputDrafts[repsKey] ?? String(set.reps)}
                                      aria-label={exerciseMeta?.perSide ? 'Reps per sida' : 'Reps'}
                                      placeholder={prevSet ? String(prevSet.reps) : undefined}
                                      onFocus={() => { setFocusedSet({ exIdx, setIdx }); typedFromRef.current = exercises }}
                                      onInput={(e: Event) => {
                                        const text = (e.target as HTMLInputElement).value
                                        setInputDrafts(prev => ({ ...prev, [repsKey]: text }))
                                        // Tomt eller 0 sparas inte: setet går tillbaka till värdet före
                                        const reps = Number.parseInt(text, 10)
                                        typeSet(exIdx, setIdx, reps >= 1 ? { reps: Math.min(100, reps) } : null)
                                      }}
                                      onBlur={() => dropDraft(repsKey)}
                                      class="set-input"
                                    />
                                    <div class="stepper-buttons">
                                      <button type="button" onClick={() => adjustSetValues(exIdx, setIdx, 0, 1)}>+1</button>
                                      <button type="button" onClick={() => adjustSetValues(exIdx, setIdx, 0, -1)}>-1</button>
                                    </div>
                                  </div>
                                </td>
                                {logSettings.rpe && <td class="col-rpe">
                                  <button
                                    type="button"
                                    class={`set-type-badge rpe-badge ${set.rpe ? 'rpe-set' : ''}`}
                                    aria-label={set.rpe ? `RPE ${formatWeight(set.rpe)}, ändra` : 'Välj RPE'}
                                    aria-expanded={pickerOpen}
                                    onClick={() => setRpePicker(pickerOpen ? null : { exIdx, setIdx })}
                                  >
                                    {set.rpe ? formatWeight(set.rpe) : 'Saknas'}
                                  </button>
                                </td>}
                                <td class="col-plate">
                                  <button
                                    type="button"
                                    class="btn-calc"
                                    onClick={() => openPlateCalculator(set.weight, barWeight ?? 20, exIdx, setIdx)}
                                    title="Öppna plattkalkylator"
                                    aria-label="Plattkalkylator"
                                  >
                                    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
                                      <use href={icon('barbell-icon')} />
                                    </svg>
                                  </button>
                                </td>
                                <td class="col-check">
                                  <button
                                    type="button"
                                    class={`btn-check-set ${isCompleted ? 'checked' : ''}`}
                                    onClick={() => toggleSetCompleted(exIdx, setIdx)}
                                    aria-label={isCompleted ? 'Markera som ej klar' : 'Markera som klar'}
                                    title={isRecord ? 'Nytt rekord för övningen' : isBest ? 'Bäst på 12 veckor' : undefined}
                                  >
                                    {isCompleted ? '✓' : ''}
                                    {isRecord && <span class="pr-badge" aria-label="Nytt rekord">PR</span>}
                                    {isBest && <span class="pr-badge best-badge" aria-hidden="true">Bäst</span>}
                                  </button>
                                </td>
                                <td class="col-del">
                                  <button
                                    type="button"
                                    class="btn-remove-sm"
                                    onClick={() => removeSet(exIdx, setIdx)}
                                    aria-label="Ta bort set"
                                  >
                                    ×
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>}
                    {/* Telefon: det som gäller setet på tur. Vikt, reps och nytt set ligger i panelen. */}
                    {tool && (
                      <div class="mobile-set-menu">
                        {logSettings.setTypes && <button type="button" onClick={() => setTypePicker({ exIdx, setIdx: tool.setIdx })}>Settyp</button>}
                        {logSettings.rpe && <button type="button" onClick={() => setRpePicker({ exIdx, setIdx: tool.setIdx })}>RPE{current?.rpe ? ` ${formatWeight(current.rpe)}` : ''}</button>}
                        <button type="button" class="text-danger" onClick={() => { removeSet(exIdx, tool.setIdx); setFocusedSet({ exIdx, setIdx: -1 }) }}>Ta bort set {tool.setIdx + 1}</button>
                      </div>
                    )}

                    {typePicker?.exIdx === exIdx && ex.setEntries[typePicker.setIdx] && (
                      <div class="rpe-picker mb-sm" role="group" aria-label={`Settyp för set ${typePicker.setIdx + 1}`}>
                        <span class="text-xs text-muted rpe-picker-label">Settyp set {typePicker.setIdx + 1}</span>
                        {SET_TYPE_ORDER.map(t => (
                          <button
                            key={t}
                            type="button"
                            class={`set-type-badge rpe-chip ${(ex.setEntries[typePicker.setIdx].type || 'normal') === t ? 'rpe-set' : ''}`}
                            onClick={() => { updateSet(exIdx, typePicker.setIdx, { type: t }); setTypePicker(null); triggerHaptic(20) }}
                          >
                            {SET_TYPE_LABELS[t]}
                          </button>
                        ))}
                      </div>
                    )}

                    {rpePicker?.exIdx === exIdx && ex.setEntries[rpePicker.setIdx] && (
                      <div class="rpe-picker mb-sm" role="group" aria-label={`RPE för set ${rpePicker.setIdx + 1}`}>
                        <span class="text-xs text-muted rpe-picker-label">RPE set {rpePicker.setIdx + 1}</span>
                        {rpeOptions.map(value => (
                          <button
                            key={value}
                            type="button"
                            class={`set-type-badge rpe-chip ${ex.setEntries[rpePicker.setIdx].rpe === value ? 'rpe-set' : ''}`}
                            onClick={() => { updateSet(exIdx, rpePicker.setIdx, { rpe: value }); setRpePicker(null); triggerHaptic(20) }}
                          >
                            {formatWeight(value)}
                          </button>
                        ))}
                        <button
                          type="button"
                          class="set-type-badge rpe-chip rpe-chip-none"
                          onClick={() => { updateSet(exIdx, rpePicker.setIdx, { rpe: undefined }); setRpePicker(null) }}
                        >
                          Ingen
                        </button>
                      </div>
                    )}

                    {/* Plattor per sida för stångövningar, ingen kalkylator behövs. Raden öppnar den om du vill byta stång. */}
                    {plateWeights.length > 0 && (
                      <div class="plate-lines mb-sm">
                        {plateWeights.map(w => (
                          <button
                            key={w}
                            type="button"
                            class="plate-line"
                            onClick={() => openPlateCalculator(w, barWeight ?? 20, exIdx, ex.setEntries.findIndex(s => needsPlates(s) && s.weight === w))}
                          >
                            <span class="tabular-nums">{formatWeight(w)} kg:</span> {formatBarLoad(ownLoad(ex.exerciseId, w) ?? barLoad(w, barWeight ?? 20), barWeight ?? 20)}
                          </button>
                        ))}
                      </div>
                    )}

                    <div class="flex items-center gap-sm mt-sm flex-wrap">
                      {prevSets.length > ex.setEntries.filter(isWorkSet).length && (
                        <Button variant={ex.setEntries.length === 0 && totalSetsCount > 0 ? 'primary' : 'secondary'} size="sm" onClick={() => fillFromLast(exIdx)}>
                          Som förra gången
                        </Button>
                      )}
                      {logSettings.warmup && ex.setEntries.some(s => s.type !== 'warmup' && s.weight > 0) && !ex.setEntries.some(s => s.type === 'warmup') && (
                        <Button variant="secondary" size="sm" onClick={() => addWarmup(exIdx)} title="Tre set på 40, 60 och 80 % av första arbetssetet">
                          Uppvärmning
                        </Button>
                      )}
                      {(ex.notes || notesOpen === exIdx) && <input
                        type="text"
                        class="exercise-notes-input grow"
                        value={ex.notes ?? ''}
                        placeholder="Anteckning"
                        aria-label="Anteckning för övningen"
                        onChange={(e: Event) => {
                          const newExs = [...exercises]
                          newExs[exIdx] = { ...ex, notes: (e.target as HTMLInputElement).value }
                          setExercises(newExs)
                        }}
                      />}
                    </div>
                    </div>
                  </Card>
                  {/* Mellan två kort: plus kopplar ihop dem mitt i passet, remsan kopplar loss */}
                  {exIdx < exercises.length - 1 && (ex.supersetWithNext
                    ? <div class="superset-link">
                        <span>Superset</span>
                        <button type="button" onClick={() => toggleSuperset(exIdx)} aria-label={`Koppla loss ${ex.exerciseName} och ${exercises[exIdx + 1].exerciseName}`}>Koppla loss</button>
                      </div>
                    : <div class="superset-add">
                        <button type="button" onClick={() => toggleSuperset(exIdx)} aria-label={`Superset: koppla ihop ${ex.exerciseName || 'övningen'} och ${exercises[exIdx + 1].exerciseName || 'nästa'}`}>+ Superset</button>
                      </div>)}
                  </Fragment>
                )
              })}

              <Button variant="secondary" class="btn-block mt" onClick={() => setPicker({ swap: null })}>
                + Lägg till övning
              </Button>
            </div>
            </>
          )}
        </div>

        {/* Slutför överst, resten av passets åtgärder under. Två knappar för samma sak förvirrade. */}
        <div class="mt mb-lg">
          <Button
            variant="primary"
            size="lg"
            class="btn-block"
            onClick={handleFinishSession}
            disabled={saving || totalSetsCount === 0 || unnamedWithSets || !dateValid}
          >
            {saving ? 'Sparar pass…' : 'Slutför och spara pass'}
          </Button>
          {totalSetsCount === 0 && !saving && (
            <p class="text-xs text-muted mt-1 m-0 log-session-hint">Lägg till minst ett set för att kunna spara passet.</p>
          )}
          {totalSetsCount > 0 && unnamedWithSets && !saving && (
            <p class="text-xs text-muted mt-1 m-0 log-session-hint">Ge varje övning ett namn för att kunna spara passet.</p>
          )}
          {totalSetsCount > 0 && !unnamedWithSets && !dateValid && !saving && (
            <p class="text-xs text-muted mt-1 m-0 log-session-hint">Välj ett datum för att kunna spara passet.</p>
          )}
          {exercises.length > 0 && (
            <Button variant="secondary" class="btn-block mt" disabled={saving || unnamedWithSets || !dateValid} onClick={() => setQuickOpen(true)}>Snabblogga passet</Button>
          )}
          {/* Synlig under Slutför: bara i ⋯-menyn hittade Patrik den inte (2026-12-11) */}
          {exercises.length > 0 && (
            <Button variant="secondary" class="btn-block mt text-danger" onClick={() => setCancelDialogOpen(true)}>Avbryt pass</Button>
          )}
          {showSaveTemplate && (
            <Card class="mt">
              <form
                class="flex gap-sm items-end"
                onSubmit={e => {
                  e.preventDefault()
                  handleSaveAsTemplate()
                }}
              >
                <Field label="Programnamn" class="m-0 grow">
                  <input
                    type="text"
                    value={templateName}
                    onInput={(e: Event) => setTemplateName((e.target as HTMLInputElement).value)}
                    placeholder="T.ex. Bröst & axlar tung"
                    class="save-template-name"
                  />
                </Field>
                <Button type="submit" disabled={!templateName.trim() || exercises.length === 0}>
                  Spara program
                </Button>
              </form>
            </Card>
          )}
        </div>

        {saved && <div class="toast">Passet har sparats framgångsrikt!</div>}

        {/* Avbryt pass dialog */}
        {cancelDialogOpen && (
          <Dialog labelledBy="cancel-dialog-title" onClose={() => setCancelDialogOpen(false)}>
            <h2 id="cancel-dialog-title" class="m-0 mb-sm">Avbryt träningspass?</h2>
            <p>Om du avbryter rensas ditt påbörjade pass och ändringarna försvinner.</p>
            <div class="flex gap mt justify-end">
              <Button variant="secondary" onClick={() => setCancelDialogOpen(false)}>Fortsätt träna</Button>
              <Button variant="danger" onClick={handleCancelSession}>Avbryt pass</Button>
            </div>
          </Dialog>
        )}

        {switchTo !== null && (
          <Dialog labelledBy="switch-dialog-title" onClose={() => setSwitchTo(null)}>
            <h2 id="switch-dialog-title" class="m-0 mb-sm">Byta program?</h2>
            <p>Du har ett pågående pass, {completedSetsCount} av {totalSetsCount} set klara. Byter du till {templates.find(t => t.id === switchTo)?.name ?? 'Fritt pass'} försvinner det.</p>
            <div class="flex gap mt justify-end">
              <Button variant="secondary" onClick={() => setSwitchTo(null)}>Fortsätt passet</Button>
              <Button variant="danger" onClick={() => { setSwitchTo(null); void handleSelectTemplate(switchTo) }}>Byt program</Button>
            </div>
          </Dialog>
        )}

        {partnerOpen && <PartnerDialog
          exercises={exercises}
          catalogue={allExercises}
          partner={partner}
          remembered={partnerOpen.remembered}
          onSave={p => { setPartner(p); setPartnerOpen(null) }}
          onRemove={() => { dropPartner(); setPartnerOpen(null) }}
          onClose={() => setPartnerOpen(null)}
        />}

        {quickOpen && exercises.length > 0 && !unnamedWithSets && (
          <QuickFinish exercises={exercises} saving={saving} failed={notStored} onSave={list => void finishSession(false, list)} onClose={() => setQuickOpen(false)} />
        )}

        {/* Obockade set vid Slutför: säg vilka, så valet går att göra utan att bläddra tillbaka */}
        {finishDialogOpen && (
          <Dialog labelledBy="finish-dialog-title" onClose={() => setFinishDialogOpen(false)}>
            <h2 id="finish-dialog-title" class="m-0 mb-sm">{totalSetsCount - completedSetsCount} set är inte {totalSetsCount - completedSetsCount === 1 ? 'bockat' : 'bockade'}</h2>
            <ul class="plateau-list">
              {exercises.filter(e => e.setEntries.some(s => !s.completed)).map(e => (
                <li key={e.exerciseId}>
                  <strong>{e.exerciseName || 'Ny övning'}</strong>: set {e.setEntries.flatMap((s, i) => s.completed ? [] : [`${i + 1}${s.calibration ? ' (test)' : ''}`]).join(', ')}
                </li>
              ))}
            </ul>
            <div class="plateau-choices">
              {completedSetsCount > 0 && <Button onClick={() => finishSession(true)}>Spara bara de bockade</Button>}
              <Button variant="secondary" onClick={() => finishSession(false)}>Bocka i och spara alla</Button>
              <Button variant="ghost" onClick={() => setFinishDialogOpen(false)}>Tillbaka till passet</Button>
            </div>
          </Dialog>
        )}

        {plateauItems && <PlateauDialog items={plateauItems} level={showCartman ? beefcakeLevel : null} onChoose={handlePlateauChoice} />}
        {picker && <ExercisePicker title={picker.swap === null ? 'Lägg till övning' : `Byt ${exercises[picker.swap]?.exerciseName ?? 'övning'}`} exercises={pickerExercises} onPick={name => void pickExercise(name)} onClose={() => setPicker(null)} />}
        {celebrating && <Celebration level={showCartman ? beefcakeLevel : null} onDone={() => setCelebrating(false)} />}

        {/* Plattkalkylatorn monteras först när den öppnas: useState läser initialWeight bara vid första renderingen */}
        {plateCalcModal.isOpen && (
          <PlateCalculatorModal
            isOpen
            initialWeight={plateCalcModal.weight}
            initialBarWeight={plateCalcModal.barWeight}
            onClose={() => setPlateCalcModal(prev => ({ ...prev, isOpen: false }))}
            onApplyWeight={applyPlateCalculatorWeight}
            onBarWeightChange={kg => {
              const meta = allExercises.find(e => e.id === exercises[plateCalcModal.exIdx]?.exerciseId)
              // Samma som utrustningens stång är inget eget val: fältet tas bort
              if (meta) setExerciseSettings(meta.id, { barWeight: kg === barWeightFor(meta.equipment) ? undefined : kg })
            }}
          />
        )}
      </div>
    </div>
  )
}
