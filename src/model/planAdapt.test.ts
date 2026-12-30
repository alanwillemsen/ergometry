import { describe, expect, it } from 'vitest'
import { plainSteady, steadyOptions, steppedOptions, steppedSession, againstPlanned, applySwaps, changedNames, easySwapText, editSwap, isHardSession, moveTarget, plannedText, swapKey, swapOut, undoSwap, weekProgress, weekVerdict } from './planAdapt'
import { workoutFromShorthand, parseShorthand } from './shorthand'
import { parsePlanText, planDayMap, planWeek, sessionLoad, type PlanSession } from './plan'
import { fitProfile, powerFromSplit } from './pacing'
import { predictForFit } from './wprime'
import type { ReviewedSession, ZoneSeconds } from './review'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const opts = { today: new Date(2027, 0, 4), dayFirst: false }
const { plan } = parsePlanText(
  "2027-01-04\t60' UT2 sr18-20\n2027-01-05\t4 x 2k / 5'r AT sr24\tWeights\n2027-01-07\t3 x 1k / 5'r TR sr30\n2027-01-09\t2k test",
  opts,
)
const loadOf = (s: PlanSession) => (s.workout ? sessionLoad(s.workout, fit) : null)
const zones = (z: Partial<ZoneSeconds>): ZoneSeconds => ({ UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0, ...z })
const rowed = (date: Date, z: Partial<ZoneSeconds> | null, kind: ReviewedSession['kind']): ReviewedSession => ({
  results: [], date, seconds: 0, meters: 0, zoneSeconds: z ? zones(z) : null, kind, detail: null,
})

describe('swapping a hard session', () => {
  it('counts threshold work and harder as hard, but not a test or an easy row', () => {
    const [easy, at, , tr, test] = plan.days.flatMap((d) => d.sessions)
    expect(isHardSession(loadOf(easy))).toBe(false)
    expect(isHardSession(loadOf(at))).toBe(true)
    expect(isHardSession(loadOf(tr))).toBe(true)
    expect(isHardSession(loadOf(test))).toBe(false)
    expect(isHardSession(null)).toBe(false)
  })

  it('offers an easy row of about the same work time, 30 to 60 minutes', () => {
    expect(easySwapText(600)).toBe("30' UT2 sr18-20")
    expect(easySwapText(42 * 60)).toBe("40' UT2 sr18-20")
    expect(easySwapText(2 * 3600)).toBe("60' UT2 sr18-20")
  })

  it('replaces only the session swapped and remembers what it was', () => {
    const at = "4 x 2k / 5'r AT sr24"
    const swapped = applySwaps(plan, { [swapKey('2027-01-05', 0, at)]: { text: "30' UT2 sr18-20" } })
    expect(swapped.days[1].sessions.map((s) => [s.text, s.swappedFrom])).toEqual([
      ["30' UT2 sr18-20", at],
      ['Weights', undefined],
    ])
    expect(isHardSession(loadOf(swapped.days[1].sessions[0]))).toBe(false)
    expect(swapped.days[0]).toBe(plan.days[0])
    // A swap for a session the coach has since rewritten is ignored.
    expect(applySwaps(plan, { [swapKey('2027-01-05', 0, 'something else')]: { text: "30' UT2 sr18-20" } }).days[1]).toBe(plan.days[1])
    expect(applySwaps(plan, {})).toBe(plan)
    // The plan's own block targets come through a swap.
    const targets = { accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2, volume: 90 } }
    expect(applySwaps({ ...plan, targets }, { [swapKey('2027-01-05', 0, at)]: { text: "30' UT2 sr18-20" } }).targets).toBe(targets)
  })
})

describe('moving a swapped hard session to a later day', () => {
  const AT = "4 x 2k / 5'r AT sr24"
  const TR = "3 x 1k / 5'r TR sr30"
  const EASY = "60' UT2 sr18-20"
  const read = (rows: string) => parsePlanText(rows, opts).plan
  const texts = (p: ReturnType<typeof read>) => p.days.map((d) => d.sessions.map((s) => s.text))

  it('trades places with the next day\'s easy row', () => {
    const p = read(`2027-01-04\t${AT}\n2027-01-05\t${EASY}\tWeights\n2027-01-06\t${EASY}`)
    expect(moveTarget(p, '2027-01-04', 0, loadOf)).toEqual({ date: '2027-01-05', index: 0 })
    const after = applySwaps(p, swapOut(p, '2027-01-04', 0, loadOf))
    expect(texts(after)).toEqual([[EASY], [AT, 'Weights'], [EASY]])
    expect(after.days[0].sessions[0]).toMatchObject({ swappedFrom: AT, movedTo: '2027-01-05' })
    expect(after.days[1].sessions[0]).toMatchObject({ swappedFrom: EASY, movedFrom: '2027-01-04' })
  })

  it('skips a day too close to other hard work, and days with no easy row', () => {
    // Wednesday's TR session needs 48 h after it, and Tuesday is a day before it:
    // threshold work needs 24 h, so Tuesday is allowed.
    const tue = read(`2027-01-04\t${AT}\n2027-01-05\t${EASY}\n2027-01-06\t${TR}`)
    expect(moveTarget(tue, '2027-01-04', 0, loadOf)).toEqual({ date: '2027-01-05', index: 0 })
    // A TR session moved to Tuesday would sit 24 h before Wednesday's: too close.
    // Thursday is 24 h after Wednesday's TR: too close. Friday has only weights.
    const none = read(`2027-01-04\t${TR}\n2027-01-05\t${EASY}\n2027-01-06\t${TR}\n2027-01-07\t${EASY}\n2027-01-08\tWeights`)
    expect(moveTarget(none, '2027-01-04', 0, loadOf)).toBeNull()
    const dropped = applySwaps(none, swapOut(none, '2027-01-04', 0, loadOf))
    expect(dropped.days[0].sessions[0].swappedFrom).toBe(TR)
    expect(dropped.days[0].sessions[0].movedTo).toBeUndefined()
    expect(isHardSession(loadOf(dropped.days[0].sessions[0]))).toBe(false)
    // Tuesday holds a TR session and Wednesday has no easy row, so it lands on Thursday, 48 h after Tuesday's.
    const fri = read(`2027-01-04\t${TR}\n2027-01-05\t${TR}\n2027-01-06\tWeights\n2027-01-07\t${EASY}`)
    expect(moveTarget(fri, '2027-01-04', 0, loadOf)).toEqual({ date: '2027-01-07', index: 0 })
  })

  it('will not move a session next to a test or make a fourth hard session in seven days', () => {
    const test = read(`2027-01-04\t${AT}\n2027-01-05\t${EASY}\n2027-01-06\t2k test`)
    // Tuesday is a day before the test and AT needs only 24 h, so it is allowed there.
    expect(moveTarget(test, '2027-01-04', 0, loadOf)).toEqual({ date: '2027-01-05', index: 0 })
    const tr = read(`2027-01-04\t${TR}\n2027-01-05\t${EASY}\n2027-01-06\t2k test`)
    expect(moveTarget(tr, '2027-01-04', 0, loadOf)).toBeNull()
    // Three hard sessions already sit in the seven days from Tuesday.
    const full = read(`2027-01-04\t${AT}\n2027-01-05\t${EASY}\n2027-01-07\t${AT}\n2027-01-09\t${AT}\n2027-01-11\t${AT}`)
    expect(moveTarget(full, '2027-01-04', 0, loadOf)).toBeNull()
  })
})

describe("the rower's own edit of a session", () => {
  const AT = "4 x 2k / 5'r AT sr24"
  const EASY = "60' UT2 sr18-20"
  const read = (rows: string) => parsePlanText(rows, opts).plan
  const paced = (text: string) => sessionLoad(workoutFromShorthand(text)!, fit)!

  it('is kept as the rower\'s choice in that place, and can be edited again', () => {
    const key = swapKey('2027-01-05', 0, AT)
    const once = editSwap({}, '2027-01-05', 0, plan.days[1].sessions[0], "  3 x 2k / 5'r  AT sr24 ")
    expect(once).toEqual({ [key]: { text: "3 x 2k / 5'r AT sr24", same: true } })
    const session = applySwaps(plan, once).days[1].sessions[0]
    expect(session).toMatchObject({ text: "3 x 2k / 5'r AT sr24", swappedFrom: AT, sameWork: true })
    // A second edit replaces the first, and is still set against the coach's session.
    expect(plannedText(once, '2027-01-05', 0, session)).toBe(AT)
    const twice = editSwap(once, '2027-01-05', 0, session, "3 x 2k / 6'r AT sr24")
    expect(twice).toEqual({ [key]: { text: "3 x 2k / 6'r AT sr24", same: true } })
    expect(undoSwap(twice, '2027-01-05', 0, applySwaps(plan, twice).days[1].sessions[0])).toEqual({})
  })

  it('takes the change off when the coach\'s session is written back, however it is spelled', () => {
    const once = editSwap({}, '2027-01-05', 0, plan.days[1].sessions[0], "3 x 2k / 5'r AT sr24")
    const session = applySwaps(plan, once).days[1].sessions[0]
    expect(editSwap(once, '2027-01-05', 0, session, "4x2k/5'r AT sr24")).toEqual({})
    // Left as it was, a session that was never changed stays unchanged.
    expect(editSwap({}, '2027-01-05', 0, plan.days[1].sessions[0], AT)).toEqual({})
  })

  it('keeps a session\'s move to another day, and is set against the session that moved', () => {
    const p = read(`2027-01-04\t${AT}\n2027-01-05\t${EASY}\tWeights\n2027-01-06\t${EASY}`)
    const moved = swapOut(p, '2027-01-04', 0, loadOf)
    const [mon, tue] = applySwaps(p, moved).days.map((d) => d.sessions[0])
    // Tuesday now holds Monday's hard session, and Monday Tuesday's easy row.
    expect(plannedText(moved, '2027-01-05', 0, tue)).toBe(AT)
    expect(plannedText(moved, '2027-01-04', 0, mon)).toBe(EASY)
    const edited = editSwap(moved, '2027-01-05', 0, tue, "3 x 2k / 5'r AT sr24")
    const after = applySwaps(p, edited).days.map((d) => d.sessions[0])
    expect(after[1]).toMatchObject({ text: "3 x 2k / 5'r AT sr24", swappedFrom: EASY, movedFrom: '2027-01-04' })
    expect(after[0]).toMatchObject({ text: EASY, swappedFrom: AT, movedTo: '2027-01-05' })
    // Edited again, it is still set against the coach's session, not the first edit.
    expect(plannedText(edited, '2027-01-05', 0, after[1])).toBe(AT)
    // Putting it back undoes the edit and the move together.
    expect(undoSwap(edited, '2027-01-05', 0, after[1])).toEqual({})
  })

  it('keeps an easy row swapped in for a dropped session as that, set against the session dropped', () => {
    const dropped = { [swapKey('2027-01-05', 0, AT)]: { text: "40' UT2 sr18-20" } }
    const session = applySwaps(plan, dropped).days[1].sessions[0]
    expect(plannedText(dropped, '2027-01-05', 0, session)).toBe(AT)
    const edited = editSwap(dropped, '2027-01-05', 0, session, "30' UT2 sr18-20")
    expect(edited).toEqual({ [swapKey('2027-01-05', 0, AT)]: { text: "30' UT2 sr18-20" } })
    expect(applySwaps(plan, edited).days[1].sessions[0].sameWork).toBeUndefined()
  })

  it('tells an edit from the session it replaced by their lines when it keeps the heading', () => {
    const p = read("2027-01-05\tTempo 2ks: 5 x 2k / 5'r AT sr26-28")
    const coach = p.days[0].sessions[0]
    const same = applySwaps(p, editSwap({}, '2027-01-05', 0, coach, "Tempo 2ks: 4 x 2k / 5'r AT sr26-28")).days[0].sessions[0]
    expect(changedNames(same)).toEqual({ now: "4 x 2k / 5'r AT sr26-28", was: "5 x 2k / 5'r AT sr26-28" })
    const renamed = applySwaps(p, editSwap({}, '2027-01-05', 0, coach, "Short 2ks: 4 x 2k / 5'r AT sr26-28")).days[0].sessions[0]
    expect(changedNames(renamed)).toEqual({ now: 'Short 2ks', was: 'Tempo 2ks' })
  })

  it('says how the edit differs from the planned session, in whole minutes that agree', () => {
    const planned = paced("5 x 10' / 4'r AT sr24-26")
    expect(againstPlanned(paced("4 x 10' / 4'r AT sr24-26"), planned)).toBe('10 min shorter than planned · 40 min AT; planned 50 min AT')
    expect(againstPlanned(paced("5 x 10' / 6'r AT sr24-26"), planned)).toBe('Same rowing time as planned · 50 min AT; planned 50 min AT')
    expect(againstPlanned(paced("60' UT2 sr18-20"), planned)).toBe('10 min longer than planned · 60 min UT2; planned 50 min AT')
    // Half-minute totals: each side is rounded before they are compared, so 45 − 36 reads as 9.
    const a = { ...planned, workSeconds: 44 * 60 + 31, zones: { ...planned.zones, AT: 44 * 60 + 31 } }
    const b = { ...planned, workSeconds: 35 * 60 + 35, zones: { ...planned.zones, AT: 35 * 60 + 35 } }
    expect(againstPlanned(b, a)).toBe('9 min shorter than planned · 36 min AT; planned 45 min AT')
  })
})

describe('a week of the plan against the Logbook', () => {
  const week = planWeek(planDayMap(plan), '2027-01-04')

  it('counts only the days that have come round', () => {
    const tue = weekProgress(week, loadOf, [], '2027-01-05')
    expect(tue.complete).toBe(false)
    expect(tue.plannedHard).toBe(1)
    expect(tue.plannedSeconds).toBeGreaterThan(3600)
    const whole = weekProgress(week, loadOf, [], '2027-01-20')
    expect(whole.complete).toBe(true)
    expect(whole.plannedHard).toBe(3) // the AT, the TR and the test
    expect(whole.plannedSeconds).toBeGreaterThan(tue.plannedSeconds)
  })

  it('adds up what was rowed that week and leaves the rest out', () => {
    const p = weekProgress(
      week,
      loadOf,
      [
        rowed(new Date(2027, 0, 3, 9), { UT2: 3600 }, 'easy'), // the Sunday before
        rowed(new Date(2027, 0, 4, 7), { UT2: 3000, UT1: 300 }, 'easy'),
        rowed(new Date(2027, 0, 5, 18), { UT2: 600, AT: 1500 }, 'threshold'),
        rowed(new Date(2027, 0, 6, 18), null, 'unzoned'),
        rowed(new Date(2027, 0, 8, 18), { UT2: 1800 }, 'easy'), // not reached yet
      ],
      '2027-01-06',
    )
    expect(p.rowedSeconds).toBe(5400)
    expect(p.rowedZones).toEqual(zones({ UT2: 3600, UT1: 300, AT: 1500 }))
    expect(p.rowedHard).toBe(1)
    expect(p.unzoned).toBe(1)
  })

  it('judges a finished week by time and by hard sessions', () => {
    const base = weekProgress(week, loadOf, [], '2027-01-20')
    const at = (ratio: number, hard = base.plannedHard) => weekVerdict({ ...base, rowedSeconds: base.plannedSeconds * ratio, rowedHard: hard })
    expect(at(1)).toBe('on')
    expect(at(1.2)).toBe('over')
    expect(at(1, base.plannedHard + 1)).toBe('over')
    expect(at(0.7)).toBe('under')
    expect(at(0.3)).toBe('well-under')
    expect(weekVerdict({ ...base, plannedSeconds: 0 })).toBeNull()
  })
})

describe('another way to row a steady session', () => {
  const paceText = (text: string) => {
    const workout = workoutFromShorthand(text)
    return workout ? sessionLoad(workout, fit) : null
  }
  const plainOf = (text: string) => plainSteady(parseShorthand(text)!, 130)

  it('reads any all-UT2 session back to its plain pieces', () => {
    expect(plainOf("60' UT2")).toBe("60' UT2 sr18-20")
    expect(plainOf("3 x 30' / 1'r UT2 sr18-20")).toBe("3 x 30' / 1'r UT2 sr18-20")
    expect(plainOf("3 x (3 x (5' sr18 + 3' sr20 + 2' sr22)) / 1'r UT2")).toBe("3 x 30' / 1'r UT2 sr18-20")
    expect(plainOf("(10' + 2' sr18 [legs only] + 8' / 1'r + 10' + 2' sr18 [feet out] + 13') UT2 sr18-20")).toBe("20' / 1'r UT2 sr18-20 + 25' UT2 sr18-20")
    // 6 km at 2:10 is 26 minutes: the nearest five.
    expect(plainOf("3 x 6k / 1'r UT2 sr18-20")).toBe("3 x 25' / 1'r UT2 sr18-20")
  })

  it('is not for a session with anything but UT2 in it, odd times, or a very short row', () => {
    for (const text of ["30' UT2 + 15' UT1", "20' UT2 + 4 x 2k / 5'r AT", "60'", "3 x 20:30 / 1'r UT2", "3 x 20' / 90s UT2", "15' UT2", '2k test']) {
      expect(plainOf(text), text).toBeNull()
      expect(steadyOptions(text, [], paceText), text).toEqual([])
    }
    expect(steadyOptions('Weights', [], paceText)).toEqual([])
  })

  it('offers the ways the session is not written already, each the same UT2 work', () => {
    const plain = "3 x 30' / 1'r UT2 sr18-20"
    const options = steadyOptions(plain, [], paceText)
    expect(options.map((o) => o.kind)).toEqual(['rate', 'drills', 'distance'])
    expect(options[0].text).toBe("3 x (3 x (5' sr18 + 3' sr20 + 2' sr22)) / 1'r UT2")
    for (const o of options) {
      expect(o.load.zones.UT2, o.text).toBe(o.load.workSeconds)
      if (o.kind !== 'distance') expect(o.load.workSeconds).toBe(5400)
      else expect(Math.abs(o.load.workSeconds - 5400)).toBeLessThan(5400 * 0.08)
    }
    // From a session the guide wrote another way, the plain row is offered and its own way is not.
    expect(steadyOptions(options[0].text, [], paceText).map((o) => o.kind)).toEqual(['plain', 'drills', 'distance'])
    expect(steadyOptions(options[1].text, [], paceText).map((o) => o.kind)).toEqual(['plain', 'rate', 'distance'])
    expect(steadyOptions(options[2].text, [], paceText).map((o) => o.kind)).toEqual(['plain', 'rate', 'drills'])
    expect(steadyOptions(options[0].text, [], paceText)[0].text).toBe(plain)
  })

  it('offers saved workouts that are all UT2 and within a tenth of the work time', () => {
    const library = ["85' UT2 sr20", "4 x 22' / 2'r UT2", "60' UT2 sr20", "3 x 30' / 5'r UT1 sr20-22", "2 x 40' / 2'r UT2 + 4 x 250m / 2'r AN", "3 x 30' / 1'r UT2 sr18-20", 'Weights']
    const saved = steadyOptions("3 x 30' / 1'r UT2 sr18-20", library, paceText).filter((o) => o.kind === 'saved')
    expect(saved.map((o) => o.text)).toEqual(["85' UT2 sr20", "4 x 22' / 2'r UT2"])
  })

  it('marks the swap as the same work on the plan the rower sees', () => {
    const steady = plan.days[0].sessions[0]
    const [choice] = steadyOptions(steady.text, [], paceText)
    const swapped = applySwaps(plan, { [swapKey('2027-01-04', 0, steady.text)]: { text: choice.text, same: true } })
    expect(swapped.days[0].sessions[0]).toMatchObject({ text: choice.text, swappedFrom: steady.text, sameWork: true })
    expect(swapped.days[0].sessions[0].workout?.intervals.length).toBeGreaterThan(1)
  })
})

describe('rowing an AT or TR session as a ladder, pyramid or castle', () => {
  const paceText = (text: string) => {
    const w = workoutFromShorthand(text)
    return w ? sessionLoad(w, fit) : null
  }
  const step = (text: string, shape: Parameters<typeof steppedSession>[1]) => steppedSession(parseShorthand(text)!, shape)
  const minutes = (text: string) => {
    const z = paceText(text)!.zones
    return [z.UT2, z.UT1, z.AT, z.TR, z.AN].map((s) => Math.round(s / 60))
  }

  it('steps an AT piece through UT1, AT and TR, keeping its length and rest', () => {
    const plain = "3 x 10' / 4'r AT sr24-26"
    expect(step(plain, 'ladder')).toBe("3 x 10' AT ladder: 3 x (4' UT1 sr22 + 4' AT sr26 + 2' TR sr30) / 4'r")
    expect(step(plain, 'pyramid')).toBe("3 x 10' AT pyramid: 3 x (2' UT1 sr22 + 2' AT sr26 + 2' TR sr30 + 2' AT sr26 + 2' UT1 sr22) / 4'r")
    expect(minutes(plain)).toEqual([0, 0, 30, 0, 0])
    expect(minutes(step(plain, 'ladder')!)).toEqual([0, 12, 12, 6, 0])
    expect(minutes(step(plain, 'pyramid')!)).toEqual([0, 12, 12, 6, 0])
  })

  it('rows an AT castle a little under and over the target, all of it in AT and averaging the planned pace', () => {
    const plain = "3 x 10' / 4'r AT sr24-26"
    const castle = step(plain, 'castle')!
    expect(castle).toBe("3 x 10' AT castle: 3 x (2 x (2' 96% AT sr24 + 2' 104% AT sr28) + 2' 96% AT sr24) / 4'r")
    expect(minutes(castle)).toEqual([0, 0, 30, 0, 0])
    const splits = predictForFit(workoutFromShorthand(castle)!, fit).perIntervalSplitsSeconds
    const target = predictForFit(workoutFromShorthand(plain)!, fit).perIntervalSplitsSeconds[0]
    expect(powerFromSplit(splits[0])).toBeCloseTo(0.96 * powerFromSplit(target), 3)
    expect(powerFromSplit(splits[1])).toBeCloseTo(1.04 * powerFromSplit(target), 3)
    // Four minutes each way: the last, odd step is the only thing off the planned average.
    expect((powerFromSplit(splits[0]) + powerFromSplit(splits[1])) / 2).toBeCloseTo(powerFromSplit(target), 3)
    // The same castle on a 12-minute piece has as many overs as unders.
    expect(step("12' AT sr26", 'castle')).toBe("12' AT castle: 3 x (2' 96% AT sr24 + 2' 104% AT sr28)")
    expect(step("3 x 15' / 5'r AT sr24-26", 'castle')).toBe("3 x 15' AT castle: 3 x (3 x (2' 96% AT sr24 + 2' 104% AT sr28) + 3' 96% AT sr24) / 5'r")
  })

  it('steps a TR piece through AT, TR and AN', () => {
    expect(step("5 x 5' / 5'r TR sr28-30", 'ladder')).toBe("5 x 5' TR ladder: 5 x (2' AT sr26 + 2' TR sr30 + 1' AN sr34) / 5'r")
    expect(step("5 x 5' / 5'r TR sr28-30", 'pyramid')).toBe("5 x 5' TR pyramid: 5 x (1' AT sr26 + 1' TR sr30 + 1' AN sr34 + 1' TR sr30 + 1' AT sr26) / 5'r")
    expect(step("5 x 5' / 5'r TR sr28-30", 'castle')).toBe("5 x 5' TR castle: 5 x (2 x (1' AT sr26 + 1' AN sr34) + 1' AT sr26) / 5'r")
    expect(minutes(step("5 x 5' / 5'r TR sr28-30", 'ladder')!)).toEqual([0, 0, 10, 10, 5])
  })

  it('steps pieces set by distance in metres, and odd lengths in half minutes', () => {
    expect(step("4 x 2k / 5'r AT sr24-26", 'ladder')).toBe("4 x 2k AT ladder: 4 x (800m UT1 sr22 + 800m AT sr26 + 400m TR sr30) / 5'r")
    expect(step("6 x 1k / 4'r TR sr28-30", 'pyramid')).toBe(
      "6 x 1k TR pyramid: 6 x (200m AT sr26 + 200m TR sr30 + 200m AN sr34 + 200m TR sr30 + 200m AT sr26) / 4'r",
    )
    expect(step("4 x 1500m / 5'r TR sr28-30", 'castle')).toBe("4 x 1.5k TR castle: 4 x (2 x (300m AT sr26 + 300m AN sr34) + 300m AT sr26) / 5'r")
    expect(step("2 x 8' / 4'r AT sr26-28", 'pyramid')).toBe(
      "2 x 8' AT pyramid: 2 x (1:30 UT1 sr22 + 1:30 AT sr26 + 2' TR sr30 + 1:30 AT sr26 + 1:30 UT1 sr22) / 4'r",
    )
  })

  it('leaves the rest of the session as it was, and says so in the heading', () => {
    expect(step("3 x 10' / 4'r AT sr24-26 + 4 x 250m / 2'r AN sr34-36", 'ladder')).toBe(
      "3 x 10' AT ladder and more: 3 x (4' UT1 sr22 + 4' AT sr26 + 2' TR sr30) / 4'r + 4 x 250m / 2'r AN sr34-36",
    )
    expect(step("12' / 3'r AT sr26-28 + 4 x 250m / 2'r AN sr36-38", 'ladder')).toBe(
      "12' AT ladder and more: (5' UT1 sr22 + 5' AT sr26 + 2' TR sr30) / 3'r + 4 x 250m / 2'r AN sr36-38",
    )
  })

  it('keeps the work the same length and reads back as a workout named by its heading', () => {
    for (const plain of ["3 x 10' / 4'r AT sr24-26", "3 x 12' / 4'r AT sr24-26", "2 x 8' / 4'r AT sr26-28", "5 x 5' / 5'r TR sr28-30", "4 x 3k / 6'r AT sr24-26", "5 x 1500m / 5'r TR sr28-30", "3 x 1k / 5'r TR sr30-32"]) {
      const before = parseShorthand(plain)!
      const total = (ivs: typeof before) => ivs.reduce((sum, iv) => sum + (iv.work.kind === 'duration' ? iv.work.seconds : iv.work.meters), 0)
      const rests = (ivs: typeof before) => ivs.reduce((sum, iv) => sum + (iv.rest.kind === 'duration' ? iv.rest.seconds : 0), 0)
      const options = steppedOptions(plain, paceText)
      expect(options.map((o) => o.kind), plain).toEqual(['ladder', 'pyramid', 'castle'])
      for (const o of options) {
        const after = parseShorthand(o.text)!
        expect(total(after), o.text).toBe(total(before))
        expect(rests(after), o.text).toBe(rests(before))
        expect(workoutFromShorthand(o.text)!.name, o.text).toMatch(new RegExp(`(AT|TR) ${o.kind}$`))
      }
    }
  })

  it('is not for a session with no AT or TR piece long enough to step', () => {
    for (const text of ["60' UT2 sr18-20", "2 x 20' / 5'r UT1 sr20-22", "6 x 500m / 3'r AN sr32-34", "8 x 3' / 2'r TR sr30", "4 x 750m / 3'r TR", '2k test', "3 x 10:20 / 4'r AT"]) {
      expect(steppedOptions(text, paceText), text).toEqual([])
    }
    expect(steppedOptions('Weights', paceText)).toEqual([])
  })
})
