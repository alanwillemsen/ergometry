import { describe, expect, it } from 'vitest'
import { applySwaps, easySwapText, isHardSession, moveTarget, swapKey, swapOut, weekProgress, weekVerdict } from './planAdapt'
import { parsePlanText, planDayMap, planWeek, sessionLoad, type PlanSession } from './plan'
import { fitProfile } from './pacing'
import type { ReviewedSession, ZoneSeconds } from './review'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const opts = { today: new Date(2027, 0, 4), dayFirst: false }
const { plan } = parsePlanText(
  "2027-01-04\t60' UT2 r18-20\n2027-01-05\t4 x 2k / 5' AT r24\tWeights\n2027-01-07\t3 x 1k / 5' TR r30\n2027-01-09\t2k test",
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
    expect(easySwapText(600)).toBe("30' UT2 r18-20")
    expect(easySwapText(42 * 60)).toBe("40' UT2 r18-20")
    expect(easySwapText(2 * 3600)).toBe("60' UT2 r18-20")
  })

  it('replaces only the session swapped and remembers what it was', () => {
    const at = "4 x 2k / 5' AT r24"
    const swapped = applySwaps(plan, { [swapKey('2027-01-05', 0, at)]: { text: "30' UT2 r18-20" } })
    expect(swapped.days[1].sessions.map((s) => [s.text, s.swappedFrom])).toEqual([
      ["30' UT2 r18-20", at],
      ['Weights', undefined],
    ])
    expect(isHardSession(loadOf(swapped.days[1].sessions[0]))).toBe(false)
    expect(swapped.days[0]).toBe(plan.days[0])
    // A swap for a session the coach has since rewritten is ignored.
    expect(applySwaps(plan, { [swapKey('2027-01-05', 0, 'something else')]: { text: "30' UT2 r18-20" } }).days[1]).toBe(plan.days[1])
    expect(applySwaps(plan, {})).toBe(plan)
  })
})

describe('moving a swapped hard session to a later day', () => {
  const AT = "4 x 2k / 5' AT r24"
  const TR = "3 x 1k / 5' TR r30"
  const EASY = "60' UT2 r18-20"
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
