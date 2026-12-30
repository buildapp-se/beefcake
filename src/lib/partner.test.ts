import { describe, expect, it } from 'vitest'
import type { TrainingPartner } from '../models'
import { barPartnerWeight, changePartnerSet, currentSet, finishTurn, planPartner, possessive, startTurn, undoTurn } from './partner'

const plan = (squat = 3, bench = 3) => planPartner('Julia', [
  { exerciseId: 'squat', exerciseName: 'Benböj', set: { sets: squat, reps: 10, weight: 40 } },
  { exerciseId: 'bench', exerciseName: 'Bänk', set: { sets: bench, reps: 8, weight: 30 } }
], null)
const up = (p: TrainingPartner) => p.exercises.filter(e => e.up).map(e => e.exerciseId)
const done = (p: TrainingPartner) => p.exercises.map(e => e.done.length)
const ownerLeft = () => true
const ownerDone = () => false

describe('partnerns tur', () => {
  it('ett set räknas först när partnern är klar, inte när ägaren går vidare', () => {
    let p = startTurn(plan(), ['squat'])
    expect(up(p)).toEqual(['squat'])
    p = startTurn(p, ['squat'])
    expect(done(p)).toEqual([0, 0])
    p = finishTurn(p, ownerLeft)
    expect(done(p)).toEqual([1, 0])
    expect(up(p)).toEqual([])
    // Ett andra tryck utan tur räknar inget
    expect(done(finishTurn(p, ownerLeft))).toEqual([1, 0])
  })

  it('färre set än ägaren: ingen tur när de är slut', () => {
    const p = finishTurn(startTurn(plan(1), ['squat']), ownerLeft)
    expect(up(startTurn(p, ['squat']))).toEqual([])
    expect(barPartnerWeight(p.exercises[0])).toBe(40)
  })

  it('fler set än ägaren: partnern fortsätter tills seten är gjorda eller ägaren börjar på nästa övning', () => {
    let p = finishTurn(startTurn(plan(3), ['squat']), ownerDone)
    expect(up(p)).toEqual(['squat'])
    expect(up(startTurn(p, ['bench']))).toEqual(['bench'])
    p = finishTurn(finishTurn(p, ownerDone), ownerDone)
    expect(done(p)).toEqual([3, 0])
    expect(up(p)).toEqual([])
  })

  it('superset: en knapp räknar alla rader, och Ångra tar tillbaka just dem', () => {
    const p = finishTurn(startTurn(plan(), ['squat', 'bench', 'okänd']), ownerLeft)
    expect(done(p)).toEqual([1, 1])
    const undone = undoTurn(p)
    expect(done(undone)).toEqual([0, 0])
    expect(up(undone)).toEqual(['squat', 'bench'])
    // Nästa Klar stänger Ångra
    expect(done(undoTurn(startTurn(p, ['squat'])))).toEqual([1, 1])
  })

  it('ett ändrat värde gäller setet på tur och resten, aldrig gjorda set', () => {
    const p = changePartnerSet(finishTurn(startTurn(plan(), ['squat']), ownerLeft), 'squat', { weight: 42.5 })
    expect(p.exercises[0].planned.map(s => s.weight)).toEqual([40, 42.5, 42.5])
    expect(p.exercises[0].done[0].weight).toBe(40)
    expect(p.exercises[1].planned[0].weight).toBe(30)
  })
})

describe('planPartner', () => {
  it('ändrade vikter rör inte gjorda set, och en urbockad övning behåller sina', () => {
    const before = finishTurn(startTurn(plan(), ['squat', 'bench']), ownerLeft)
    const p = planPartner('Julia', [
      { exerciseId: 'squat', exerciseName: 'Benböj', set: { sets: 4, reps: 5, weight: 50 } },
      { exerciseId: 'bench', exerciseName: 'Bänk', set: null }
    ], before)
    expect(p.exercises.map(e => e.planned.map(s => s.weight))).toEqual([[40, 50, 50, 50], [30]])
    expect(currentSet(p.exercises[1])).toBeUndefined()
    // Övningen borttagen ur passet: seten ligger kvar
    expect(planPartner('Julia', [], before).exercises.map(e => e.done.length)).toEqual([1, 1])
  })

  it('en övning utan bock och utan set är inte med', () => {
    expect(planPartner('Julia', [{ exerciseId: 'a', exerciseName: 'A', set: null }], null).exercises).toEqual([])
  })
})

it('possessive', () => expect(['Julia', 'Lars', 'Max'].map(possessive)).toEqual(['Julias', 'Lars', 'Max']))
