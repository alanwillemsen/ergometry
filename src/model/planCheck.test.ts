import { describe, expect, it } from 'vitest'
import { checkPlan, plannedHardSessions } from './planCheck'
import { emptyBuilderPlan, generateAtrPlan, type BuilderPlan } from './planBuilder'
import { fitProfile } from './pacing'
import { sessionLoad } from './plan'
import { workoutFromShorthand } from './shorthand'
import { PHASE_TARGETS } from './review'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
// Each distinct session is paced once per profile.
const zonesFor = (f: typeof fit) => {
  const seen = new Map<string, ReturnType<typeof sessionLoad>>()
  return (text: string) => {
    if (!seen.has(text)) {
      const w = workoutFromShorthand(text)
      seen.set(text, w ? sessionLoad(w, f) : null)
    }
    return seen.get(text)?.zones ?? null
  }
}
const zonesOf = zonesFor(fit)

const UT2 = "60' UT2"
const AT = "3 x 12' / 4'r AT"
const TR = "5 x 5' / 5'r TR"
const AN = "8 x 500m / 3'r AN"

function week(days: string[][], weeks = 1): BuilderPlan {
  const plan = emptyBuilderPlan('2027-01-04', weeks)
  days.forEach((d, i) => { plan.weeks[Math.floor(i / 7)].days[i % 7] = d })
  return plan
}

describe('plannedHardSessions', () => {
  it('sorts sessions into easy, threshold and high by the review rules', () => {
    const hard = plannedHardSessions(week([[UT2], [AT], ["2 x 20' / 5'r UT1"], [TR], ['Weights'], [AN, UT2], ["3 x 3' / 3'r AT"]]), zonesOf)
    expect(hard.map((h) => [h.day, h.kind])).toEqual([[1, 'threshold'], [3, 'high'], [5, 'high']])
  })
  it('counts a short fast finisher as high, and under three minutes as not', () => {
    const kinds = (text: string) => plannedHardSessions(week([[text]]), zonesOf).map((h) => h.kind)
    expect(kinds("2 x 20' / 5'r UT1 + 3 x 2' / 2'r TR")).toEqual(['high'])
    expect(kinds("2 x 20' / 5'r UT1 + 2 x 1' / 2'r TR")).toEqual([])
    expect(kinds('2k test')).toEqual(['high'])
  })
})

describe('checkPlan', () => {
  it('passes threshold then high a day apart, and high then hard two days apart', () => {
    expect(checkPlan(week([[AT], [TR], [UT2], [AN]]), zonesOf)).toEqual([])
  })

  it('flags a hard session the day after a high one', () => {
    const flags = checkPlan(week([[UT2], [TR], [AT]]), zonesOf)
    expect(flags).toHaveLength(1)
    expect(flags[0]).toMatchObject({ kind: 'spacing', week: 0, gapHours: 24, neededHours: 48 })
    expect(flags[0].kind === 'spacing' && [flags[0].first.text, flags[0].second.text]).toEqual([TR, AT])
  })

  it('flags two hard sessions on one day, whichever comes first', () => {
    expect(checkPlan(week([[AT, AN]]), zonesOf)[0]).toMatchObject({ kind: 'spacing', gapHours: 0, neededHours: 24 })
    expect(checkPlan(week([[UT2, UT2]]), zonesOf)).toEqual([])
  })

  it('sees across the week boundary, and shows the flag in the later week', () => {
    const days = Array.from({ length: 14 }, () => [] as string[])
    days[6] = [AN]
    days[7] = [TR]
    expect(checkPlan(week(days, 2), zonesOf)[0]).toMatchObject({ kind: 'spacing', week: 1, gapHours: 24, neededHours: 48 })
  })

  it('flags more than three hard sessions in seven days, once per week', () => {
    const flags = checkPlan(week([[AT], [AT], [AT], [AT], [AT]]), zonesOf)
    expect(flags).toEqual([{ kind: 'density', week: 0, count: 5, fromDay: 0, toDay: 4 }])
    // Three in a week, and a fourth exactly seven days after the first, is fine.
    const days = Array.from({ length: 14 }, () => [] as string[])
    days[1] = [AT]; days[3] = [TR]; days[5] = [AN]; days[8] = [AT]
    expect(checkPlan(week(days, 2), zonesOf)).toEqual([])
  })

  it("finds nothing to flag in the guide's own plans", () => {
    for (const [tier, twoKSeconds] of [['world-class', 360], ['competitive', 420], ['recreational', 510]] as const) {
      const z = zonesFor(fitProfile({ twoKSeconds, tier }))
      for (const finalDay of ['2k test', '6k test', '1k test', 'Race', '1k race'] as const) {
        for (const sessionsPerWeek of [3, 4, 5, 6, 7, 9]) {
          for (const [weeks, restDay, endDate] of [[10, 6, '2027-03-06'], [20, 6, '2027-03-06'], [4, 6, '2027-03-06'], [8, 0, '2027-03-07'], [6, 6, '2027-03-03']] as const) {
            const options = { endDate, weeks, sessionsPerWeek, restDay, finalDay }
            const label = `${tier} ${finalDay} ${sessionsPerWeek}/wk ${weeks}wk rest ${restDay} end ${endDate}`
            expect(checkPlan(generateAtrPlan(options), z), label).toEqual([])
            // And none once each week is fitted to its block's target.
            expect(checkPlan(generateAtrPlan(options, { targets: PHASE_TARGETS, zonesOf: z }), z), `fitted ${label}`).toEqual([])
          }
        }
      }
    }
  })
})
