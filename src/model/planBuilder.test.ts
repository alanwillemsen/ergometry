import { describe, expect, it } from 'vitest'
import {
  ATR_DEFAULT_SESSION_MINUTES,
  ATR_MAX_WEEKS,
  ergDays,
  atrBlocks,
  atrCycle,
  atrCycles,
  atrMidTests,
  atrRecommendedCycleWeeks,
  breakUpSteady,
  steadyPieces,
  builderFromPlan,
  fitWeekToTarget,
  builderToText,
  emptyBuilderPlan,
  atrSessionRoomMinutes,
  atrDefaultWeekMinutes,
  atrUnbrokenMinutes,
  atrWeekRoomMinutes,
  generateAtrPlan,
  metresAMinute,
  hasSessions,
  qualityCount,
  isPlainSteady,
  STEADY_DRILLS,
  STEADY_VARIATIONS,
  STEPPED_SHAPES,
  ratesForRaceRate,
  steppedSession,
  varySteady,
  type AtrOptions,
} from './planBuilder'
import { addDays, parsePlanText, planDayMap, planWeek, sessionLoad, weekLoad } from './plan'
import { parseShorthand, workoutFromShorthand } from './shorthand'
import { fitProfile, TRAINING_ZONES } from './pacing'
import { PHASE_TARGETS, PHASE_VOLUMES, resolvePhaseVolumes } from './review'

// The longest session is set to two hours, which holds the guide's own 90-minute rows with their breaks, so these plans are as it writes them.
const base: AtrOptions = { endDate: '2027-03-06', weeks: 10, sessionsPerWeek: 6, restDay: 6, finalDay: '2k test', maxSessionMinutes: 120 }

describe('ATR block lengths', () => {
  it('splits one cycle into accumulation, transmutation and realization', () => {
    expect(atrCycle(3)).toEqual({ accumulation: 1, transmutation: 1, realization: 1 })
    expect(atrCycle(4)).toEqual({ accumulation: 2, transmutation: 1, realization: 1 })
    expect(atrCycle(6)).toEqual({ accumulation: 3, transmutation: 2, realization: 1 })
    expect(atrCycle(8)).toEqual({ accumulation: 4, transmutation: 2, realization: 2 })
    expect(atrCycle(10)).toEqual({ accumulation: 5, transmutation: 3, realization: 2 })
    expect(atrCycle(12)).toEqual({ accumulation: 6, transmutation: 4, realization: 2 })
  })

  it('stays inside the usual block lengths from five weeks up', () => {
    for (let n = 5; n <= 12; n++) {
      const c = atrCycle(n)
      expect(c.accumulation + c.transmutation + c.realization).toBe(n)
      expect(c.accumulation, `A of ${n}`).toBeGreaterThanOrEqual(2)
      expect(c.accumulation).toBeLessThanOrEqual(6)
      expect(c.transmutation, `T of ${n}`).toBeGreaterThanOrEqual(1)
      expect(c.transmutation).toBeLessThanOrEqual(4)
      expect(c.realization).toBeLessThanOrEqual(2)
    }
  })

  it('uses several cycles for a long plan, covering every week', () => {
    expect(atrCycles(12)).toHaveLength(1)
    expect(atrCycles(13)).toHaveLength(2)
    expect(atrCycles(24)).toHaveLength(2)
    expect(atrCycles(26)).toHaveLength(3)
    for (let n = 3; n <= ATR_MAX_WEEKS; n++) expect(atrBlocks(n), `${n} weeks`).toHaveLength(n)
    const blocks = atrBlocks(20)
    expect(blocks[0]).toBe('accumulation')
    expect(blocks[9]).toBe('realization')
    expect(blocks[10]).toBe('accumulation')
    expect(blocks[19]).toBe('realization')
  })
})

describe('generateAtrPlan', () => {
  const plan = generateAtrPlan(base)

  it('ends in the week of the final day and starts on a Monday', () => {
    expect(plan.weeks).toHaveLength(10)
    expect(plan.start).toBe('2026-12-28')
    expect(plan.weeks.map((w) => w.block![0]).join('')).toBe('aaaaatttrr')
  })

  it('gives a full week the asked number of sessions, none on the rest day', () => {
    for (const week of plan.weeks.slice(0, 9)) {
      expect(week.days.flat()).toHaveLength(6)
      expect(week.days[6]).toEqual([])
    }
  })

  it('writes only sessions the app can read as workouts', () => {
    for (const s of plan.weeks.flatMap((w) => w.days.flat())) expect(parseShorthand(s), s).not.toBeNull()
  })

  it('puts the test on the final day, a short row before it and nothing after', () => {
    const last = plan.weeks[9]
    expect(last.days[5]).toEqual(['2k test']) // Saturday 6 March
    expect(last.days[4]).toEqual(["20' UT2 sr18-20"])
    expect(last.days[6]).toEqual([])
    const wed = generateAtrPlan({ ...base, endDate: '2027-03-03', finalDay: 'Race' }).weeks[9]
    expect(wed.days[2]).toEqual(['Race day'])
    expect(wed.days.slice(3).flat()).toEqual([])
  })

  it('keeps harder sessions apart and builds volume through accumulation', () => {
    const [w1, w2] = plan.weeks
    expect(w1.days.map((d) => d.length)).toEqual([1, 1, 1, 1, 1, 1, 0])
    expect(w1.days[1][0]).toBe("2 x 20' / 5'r UT1 sr20-22 + 3 x 2' / 2'r TR sr28-30")
    expect(w1.days[4][0]).toBe("3 x 10' / 4'r AT sr24-26 + 4 x 250m / 1'r AN sr34-36")
    expect(w1.days[0][0]).toBe("3 x 20' / 1'r UT2 sr18-20")
    // Written as 3 x 25', then broken up under the default limit of 20 minutes.
    expect(w2.days[0][0]).toBe("5 x 15' / 1'r UT2 sr18-20")
    const trans = plan.weeks[5]
    expect([trans.days[1][0], trans.days[3][0], trans.days[5][0]].map((s) => s.match(/AT|TR|AN/)![0])).toEqual(['AT', 'TR', 'AN'])
    // The days between the harder sessions are UT2; UT1 follows the rest day.
    expect([trans.days[0][0], trans.days[2][0], trans.days[4][0]].map((s) => s.match(/UT1|UT2/)![0])).toEqual(['UT1', 'UT2', 'UT2'])
  })

  it('copes with few sessions, doubles, and a different rest day', () => {
    const three = generateAtrPlan({ ...base, sessionsPerWeek: 3 })
    expect(three.weeks[0].days.flat()).toHaveLength(3)
    expect(qualityCount('accumulation', 3)).toBe(1)
    expect(qualityCount('transmutation', 3)).toBe(2)
    const nine = generateAtrPlan({ ...base, sessionsPerWeek: 9, restDay: 0 })
    expect(nine.weeks[0].days.flat()).toHaveLength(9)
    expect(nine.weeks[0].days[0]).toEqual([])
    expect(Math.max(...nine.weeks[0].days.map((d) => d.length))).toBe(2)
  })

  it('ends an earlier cycle on the other test distance', () => {
    const long = generateAtrPlan({ ...base, weeks: 20 })
    expect(long.weeks[9].days[5]).toEqual(['6k test'])
    expect(long.weeks[19].days[5]).toEqual(['2k test'])
    expect(generateAtrPlan({ ...base, weeks: 20, finalDay: '6k test' }).weeks[9].days[5]).toEqual(['2k test'])
  })

  it('splits a plan into shorter cycles when asked, none under three weeks', () => {
    expect(atrCycles(18, 6)).toHaveLength(3)
    expect(atrCycles(18, 6).map((c) => c.accumulation + c.transmutation + c.realization)).toEqual([6, 6, 6])
    expect(atrCycles(20, 6).map((c) => c.accumulation + c.transmutation + c.realization)).toEqual([5, 5, 5, 5])
    // Four weeks cannot be two cycles of three.
    expect(atrCycles(4, 3)).toHaveLength(1)
    for (let n = 3; n <= ATR_MAX_WEEKS; n++) {
      for (let c = 3; c <= 12; c++) expect(atrBlocks(n, c), `${n} weeks in ${c}s`).toHaveLength(n)
    }
  })

  it('suggests one cycle up to twelve weeks, then cycles of about eight', () => {
    expect([3, 10, 12].map(atrRecommendedCycleWeeks)).toEqual([3, 10, 12])
    expect([13, 16, 18, 20, 24, 36].map(atrRecommendedCycleWeeks)).toEqual([7, 8, 9, 7, 8, 8])
    const sizes = (n: number) =>
      atrCycles(n, atrRecommendedCycleWeeks(n)).map((c) => c.accumulation + c.transmutation + c.realization)
    expect(sizes(13)).toEqual([6, 7])
    expect(sizes(20)).toEqual([6, 7, 7])
    expect(sizes(36)).toEqual([7, 7, 7, 7, 8])
  })

  it('alternates the tests between cycles, counted back from the final day', () => {
    expect(atrMidTests(4, '2k test')).toEqual(['6k test', '2k test', '6k test'])
    expect(atrMidTests(3, '6k test')).toEqual(['6k test', '2k test'])
    expect(atrMidTests(3, '1k race')).toEqual(['2k test', '6k test'])
    expect(atrMidTests(3, '2k test', '2k test')).toEqual(['2k test', '2k test'])
    expect(atrMidTests(1, '2k test')).toEqual([])
    const plan = generateAtrPlan({ ...base, weeks: 18, cycleWeeks: 6 })
    expect([5, 11, 17].map((w) => plan.weeks[w].days[5])).toEqual([['2k test'], ['6k test'], ['2k test']])
  })

  it('ends an earlier cycle on a taper week when no test is asked for', () => {
    const plan = generateAtrPlan({ ...base, weeks: 18, cycleWeeks: 6, midTest: 'none' })
    for (const w of [5, 11]) {
      expect(plan.weeks[w].block).toBe('realization')
      expect(plan.weeks[w].days.flat().some((s) => /test/i.test(s))).toBe(false)
      expect(plan.weeks[w].days.flat().length).toBeGreaterThan(0)
    }
    expect(plan.weeks[17].days[5]).toEqual(['2k test'])
  })

  it('writes sessions that land in the zone they name, for fast and slow rowers of every tier', () => {
    // A session labelled AN that a rower cannot hold at 2K pace is paced
    // slower and counts as TR, which throws the week's zone check off.
    const texts = [...new Set(generateAtrPlan({ ...base, weeks: 24, sessionsPerWeek: 9 }).weeks.flatMap((w) => w.days.flat()))]
    for (const tier of ['world-class', 'competitive', 'recreational'] as const) {
      for (const twoKSeconds of [380, 420, 480, 540]) {
        const fit = fitProfile({ twoKSeconds, tier })
        for (const text of texts) {
          const named = [...new Set(text.match(/\b(UT2|UT1|AT|TR|AN)\b/g) ?? [])].sort()
          if (named.length === 0) continue
          const zones = sessionLoad(workoutFromShorthand(text)!, fit)!.zones
          const rowed = TRAINING_ZONES.filter((z) => zones[z] > 0).sort()
          expect(rowed, `${text} for ${tier} ${twoKSeconds}s`).toEqual(named)
        }
      }
    }
  })

  it('lands near the block targets for a typical rower', () => {
    // Not a promise, but the guide should not start a coach far from the
    // convention the review uses. Within 12 points of work time in every zone.
    const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
    const days = planDayMap(parsePlanText(builderToText(plan)).plan)
    for (let w = 0; w < plan.weeks.length; w++) {
      const week = planWeek(days, addDays(plan.start, w * 7))
      const load = weekLoad(week, (s) => sessionLoad(s.workout!, fit))
      for (const z of TRAINING_ZONES) {
        const share = (load.zones[z] / load.workSeconds) * 100
        expect(Math.abs(share - PHASE_TARGETS[week.block!][z]), `week ${w + 1} ${z}: ${share.toFixed(0)}%`).toBeLessThan(12)
      }
    }
  })
})

describe('rows', () => {
  it('writes the plan as rows and reads it back the same', () => {
    const plan = generateAtrPlan({ ...base, weeks: 4, sessionsPerWeek: 8 })
    plan.weeks[0].days[0].push('Weights')
    const text = builderToText(plan)
    expect(text.split('\n')[0]).toBe('Date\tBlock\tSession\tSession 2\tSession 3')
    expect(text.split('\n')[1]).toBe("2027-02-08\tAccumulation\t3 x 20' / 1'r UT2 sr18-20\t40' UT2 sr18-20\tWeights")
    const read = parsePlanText(text)
    expect(read.errors).toEqual([])
    expect(builderFromPlan(read.plan)).toEqual(plan)
  })

  it('writes the block only where it changes, and tidies cells', () => {
    const plan = emptyBuilderPlan('2027-01-06', 2)
    expect(plan.start).toBe('2027-01-04')
    plan.weeks[0].block = 'accumulation'
    plan.weeks[1].block = 'accumulation'
    plan.weeks[0].days[0] = ['  2k\ttest ', '', '"Quoted" note']
    const lines = builderToText(plan).split('\n')
    expect(lines[1]).toBe('2027-01-04\tAccumulation\t2k test\t"""Quoted"" note"')
    expect(lines[2]).toBe('2027-01-05')
    expect(lines[8]).toBe('2027-01-11')
    expect(parsePlanText(builderToText(plan)).plan.days[0].sessions.map((s) => s.text)).toEqual(['2k test', '"Quoted" note'])
  })

  it("writes a plan's own block targets above its rows, and reads them back", () => {
    const plan = emptyBuilderPlan('2027-01-04', 1)
    plan.weeks[0].block = 'accumulation'
    plan.weeks[0].days[0] = ["60' UT2 sr18-20"]
    // The starting values need no table.
    expect(builderToText(plan).split('\n')[0]).toBe('Date\tBlock\tSession')
    expect(builderToText({ ...plan, targets: { ...PHASE_TARGETS } }).split('\n')[0]).toBe('Date\tBlock\tSession')
    const mine = { ...plan, targets: { transmutation: { ...PHASE_TARGETS.transmutation, volume: 80 } } }
    // Every block is written, so the table says what the plan is checked against.
    expect(builderToText(mine).split('\n').slice(0, 6)).toEqual([
      'Targets\tUT2 %\tUT1 %\tAT %\tTR %\tAN %\tVolume %',
      'Accumulation\t75\t15\t7\t2\t1\t100',
      'Transmutation\t60\t15\t15\t7\t3\t80',
      'Realization\t65\t10\t10\t8\t7\t45',
      'Realization (1K)\t67\t12\t8\t3\t10\t45',
      'Date\tBlock\tSession',
    ])
    const back = builderFromPlan(parsePlanText(builderToText(mine)).plan)!
    expect(back.weeks).toEqual(plan.weeks)
    expect(resolvePhaseVolumes(back.targets).transmutation).toBe(80)
    expect(builderToText(back)).toBe(builderToText(mine))
    // A plan read without a table has none to write.
    expect(builderFromPlan(parsePlanText(builderToText(plan)).plan)!.targets).toBeUndefined()
  })

  it('knows an empty plan', () => {
    expect(hasSessions(emptyBuilderPlan('2027-01-04'))).toBe(false)
    expect(hasSessions(generateAtrPlan(base))).toBe(true)
    expect(builderFromPlan({ days: [] })).toBeNull()
  })
})

describe('1K final day', () => {
  it('ends on a 1K and sharpens the last realization block for it', () => {
    const plan = generateAtrPlan({ ...base, finalDay: '1k test' })
    expect(plan.weeks[9].days[5]).toEqual(['1k test'])
    expect(plan.weeks.map((w) => w.block).slice(7)).toEqual(['transmutation', 'realization1k', 'realization1k'])
    // The block survives being written out as rows and read back.
    expect(builderToText(plan)).toContain('\tRealization (1K)\t')
    expect(builderFromPlan(parsePlanText(builderToText(plan)).plan)?.weeks[9].block).toBe('realization1k')
    expect(plan.weeks[9].days[1]).toEqual(["4 x 500m / 4'r AN sr34-36"])
    expect(plan.weeks[8].days.flat()).toContain("6 x 500m / 3'r AN sr34-36")
    expect(plan.weeks[8].days.flat().some((s) => s.includes('x 1k'))).toBe(false)
    for (const text of plan.weeks.flatMap((w) => w.days.flat())) expect(parseShorthand(text), text).not.toBeNull()
  })

  it('writes a race day for a 1000 m race, and keeps earlier cycles on a 6K', () => {
    const plan = generateAtrPlan({ ...base, weeks: 20, finalDay: '1k race' })
    expect(plan.weeks[19].days[5]).toEqual(['Race day'])
    expect(plan.weeks[9].days[5]).toEqual(['6k test'])
    expect(plan.weeks[9].block).toBe('realization')
    expect(plan.weeks[19].block).toBe('realization1k')
    expect(plan.weeks[8].days.flat().some((s) => s.includes('x 1k'))).toBe(true)
  })
})

describe('fitting weeks to the block targets', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const seen = new Map<string, ReturnType<typeof sessionLoad>>()
  const zonesOf = (text: string) => {
    if (!seen.has(text)) {
      const workout = workoutFromShorthand(text)
      seen.set(text, workout ? sessionLoad(workout, fit) : null)
    }
    return seen.get(text)?.zones ?? null
  }
  const minutes = (text: string) => TRAINING_ZONES.reduce((sum, z) => sum + zonesOf(text)![z], 0) / 60
  // The rests between a session's pieces. The one after the last piece is not part of the session.
  const rests = (text: string) => {
    const intervals = parseShorthand(text) ?? []
    return intervals.reduce((sum, iv, i) => sum + (iv.rest.kind === 'duration' && i < intervals.length - 1 ? iv.rest.seconds : 0), 0) / 60
  }
  const hardShare = (week: { days: string[][] }) => {
    const texts = week.days.flat()
    const hard = texts.reduce((sum, t) => sum + zonesOf(t)!.AT + zonesOf(t)!.TR + zonesOf(t)!.AN, 0) / 60
    return (hard / texts.reduce((sum, t) => sum + minutes(t), 0)) * 100
  }
  const targetHard = (block: keyof typeof PHASE_TARGETS) => PHASE_TARGETS[block].AT + PHASE_TARGETS[block].TR + PHASE_TARGETS[block].AN
  const total = (week: { days: string[][] }) => week.days.flat().reduce((sum, t) => sum + (zonesOf(t) ? minutes(t) : 0), 0)
  const fitted = (sessionsPerWeek: number, maxSessionMinutes = 120, more: Partial<AtrOptions> = {}) =>
    generateAtrPlan({ ...base, sessionsPerWeek, maxSessionMinutes, ...more }, { targets: PHASE_TARGETS, zonesOf })

  it('counts the breaks in steady rowing against the longest session, and given no volume fits to nine tenths of what the first sessions hold', () => {
    // 70 minutes in pieces of up to 20 has three breaks, 73 minutes in all. 75 would have four.
    expect(atrSessionRoomMinutes(75)).toBe(70)
    // Under an hour a row is left whole, so it has no breaks.
    expect(atrSessionRoomMinutes(60)).toBe(55)
    // Pieces of ten take more breaks.
    expect(atrSessionRoomMinutes(75, 10)).toBe(65)
    expect(atrWeekRoomMinutes(6, 6, 75)).toBe(420)
    expect(atrDefaultWeekMinutes(6, 6, 75)).toBe(375)
    expect(atrDefaultWeekMinutes(6, 6, 60)).toBe(300)
    expect(atrDefaultWeekMinutes(6, 6, 90)).toBe(465)
    expect(atrDefaultWeekMinutes(4, 4, 75)).toBe(255)
    // Three second sessions are 40 minutes each, whatever the longest session.
    expect(atrWeekRoomMinutes(9, 6, 75)).toBe(540)
    expect(atrDefaultWeekMinutes(9, 6, 75)).toBe(495)
    // A number typed out of range is held to the limits the guide keeps, not looped over.
    expect(atrSessionRoomMinutes(100000)).toBe(115)
    expect(atrSessionRoomMinutes(NaN)).toBeNaN()
  })

  it("makes each week the biggest week's rowing times its block's volume, to within ten minutes", () => {
    for (const cap of [45, 60, 75, 90, 120]) {
      for (const n of [3, 4, 5, 6, 9]) {
        const days = Math.min(n, 6)
        const full = atrDefaultWeekMinutes(n, days, cap)
        // The last week is the test week, which is left as it is.
        fitted(n, cap).weeks.slice(0, 9).forEach((week, w) => {
          const size = (full * PHASE_VOLUMES[week.block!]) / 100
          expect(Math.abs(total(week) - size), `${n}/wk cap ${cap} week ${w + 1}: ${total(week).toFixed(0)} of ${size}`).toBeLessThanOrEqual(10)
        })
      }
    }
    // The usual week: 6 h 15 min, then 85% and 45% of it.
    expect(fitted(6, 75).weeks.slice(0, 9).map((week) => Math.round(total(week) / 5) * 5)).toEqual([375, 375, 375, 370, 370, 320, 320, 320, 170])
  })

  it("takes the coach's own biggest week and block volumes, and no more than the sessions hold", () => {
    const four = fitted(6, 75, { weekMinutes: 240 })
    expect([0, 5, 8].map((w) => Math.round(total(four.weeks[w]) / 5) * 5)).toEqual([240, 200, 110])
    // Six sessions of 75 minutes hold seven hours of steady rowing. The harder days have longer rests, so the week comes out under that.
    const most = fitted(6, 75, { weekMinutes: 900 })
    expect(total(most.weeks[0])).toBeGreaterThan(380)
    expect(total(most.weeks[0])).toBeLessThanOrEqual(420)
    const volumes = { ...PHASE_VOLUMES, transmutation: 100, realization: 60 }
    const mine = generateAtrPlan({ ...base, maxSessionMinutes: 75 }, { targets: PHASE_TARGETS, volumes, zonesOf })
    // A transmutation week of 6 h 15 min is out of reach: its harder sessions are mostly rests.
    expect([0, 5, 8].map((w) => Math.round(total(mine.weeks[w]) / 5) * 5)).toEqual([375, 360, 225])
  })

  it('brings the hard share to within four points of the target, from four to six sessions a week', () => {
    for (const cap of [60, 75]) {
      for (const n of [4, 5, 6]) {
        fitted(n, cap).weeks.slice(0, 9).forEach((week, w) => {
          const target = targetHard(week.block!)
          expect(Math.abs(hardShare(week) - target), `${n}/wk cap ${cap} week ${w + 1}: ${hardShare(week).toFixed(1)}% hard`).toBeLessThan(4)
        })
      }
    }
  })

  it('leaves a very big week short of its hard share before it writes more than half as many reps again', () => {
    // Nine sessions of up to two hours: a transmutation week of over ten hours, 15% of it AT, would be twelve 2ks.
    const week = fitted(9).weeks[5]
    expect(week.days.flat().find((s) => s.includes('2k'))).toContain("6 x 2k / 5'r AT sr24-26")
    expect(total(week)).toBeGreaterThan(600)
    expect(targetHard('transmutation') - hardShare(week)).toBeGreaterThan(4)
    expect(targetHard('transmutation') - hardShare(week)).toBeLessThan(10)
  })

  it('adds easy rowing to the easy rows and ahead of the main set, and before a UT1 session when nothing else has room', () => {
    const before = generateAtrPlan({ ...base, sessionsPerWeek: 3, maxSessionMinutes: 75 })
    const after = fitted(3, 75)
    // Three sessions in transmutation: two harder days with the UT1 session between them.
    expect(before.weeks[5].days.flat()).toEqual(["4 x 2k / 5'r AT sr24-26", "2 x 20' / 5'r UT1 sr20-22", "5 x 5' / 5'r TR sr28-30"])
    // AT, TR and UT1 come down to their shares, and the AN the week lacked is added. The harder days are then full,
    // rests counted, so the last of the steady rowing goes before the UT1.
    expect(after.weeks[5].days.flat()).toEqual([
      "20' / 1'r UT2 sr18-20 + 3 x 2k / 5'r AT sr24-26 + 15' UT2 sr18-20",
      "30' UT2 sr18-20 + 20' / 5'r UT1 sr20-22",
      "20' UT2 sr18-20 + 2 x 5' / 5'r TR sr28-30 + 3 x 500m / 3'r AN sr32-34 + 20' UT2 sr18-20",
    ])
    // The test week is left as written.
    expect(after.weeks[9]).toEqual(before.weeks[9])
  })

  it('takes easy rowing off the easy rows of a week written too big, and leaves its sets', () => {
    // The taper as written is about two and a half hours; at four hours a full week it is to be 1 h 50 min.
    const taper = fitted(6, 60, { weekMinutes: 240 }).weeks[8]
    expect(taper.days.flat()).toEqual([
      "35' UT2 sr18-20",
      "2 x 1k / 5'r TR sr30-32",
      "10' / 3'r UT1 sr20-22",
      "10' / 4'r AT sr26-28",
      "40' UT2 sr18-20",
      "9 x 250m / 2'r AN sr36-38",
    ])
    // No easy row is cut below twenty minutes.
    for (const n of [3, 4, 6, 9]) {
      for (const text of fitted(n, 45, { weekMinutes: 90 }).weeks.slice(0, 9).flatMap((w) => w.days.flat())) {
        const row = /^(\d+)' UT2 sr18-20$/.exec(text)
        if (row) expect(Number(row[1]), text).toBeGreaterThanOrEqual(20)
      }
    }
  })

  it('spreads the easy minutes of a big taper week over its short sessions before its rows', () => {
    expect(fitted(6, 90).weeks[8].days.flat()).toEqual([
      "50' UT2 sr18-20",
      "15' UT2 sr18-20 + 4 x 1k / 5'r TR sr30-32",
      "2 x 10' / 3'r UT1 sr20-22",
      "10' UT2 sr18-20 + 2 x 10' / 4'r AT sr26-28",
      "45' UT2 sr18-20",
      "25' UT2 sr18-20 + 9 x 250m / 2'r AN sr36-38",
    ])
  })

  it('keeps every session within the longest allowed with its rests counted, cutting its own rows and taking reps off when there is no room', () => {
    for (const cap of [45, 60, 75, 90, 120]) {
      for (const n of [3, 4, 6, 9]) {
        for (const maxPieceMinutes of [10, 20, 30]) {
          fitted(n, cap, { maxPieceMinutes }).weeks.forEach((week, w) => {
            for (const text of week.days.flat()) {
              if (!zonesOf(text)) continue
              expect(minutes(text) + rests(text), `${n}/wk cap ${cap} pieces ${maxPieceMinutes} week ${w + 1}: ${text}`).toBeLessThanOrEqual(cap + 0.5)
            }
          })
        }
      }
    }
    // Left out, the longest session is 75 minutes, with or without a profile to pace it.
    expect(ATR_DEFAULT_SESSION_MINUTES).toBe(75)
    const usual: AtrOptions = { ...base, maxSessionMinutes: undefined }
    const paced = generateAtrPlan(usual, { targets: PHASE_TARGETS, zonesOf })
    for (const text of paced.weeks.flatMap((w) => w.days.flat())) if (zonesOf(text)) expect(minutes(text) + rests(text), text).toBeLessThanOrEqual(75.5)
    const timed = (text: string) => (parseShorthand(text) ?? []).every((iv) => iv.work.kind === 'duration')
    for (const text of generateAtrPlan(usual).weeks.flatMap((w) => w.days.flat())) if (timed(text) && zonesOf(text)) expect(minutes(text) + rests(text), text).toBeLessThanOrEqual(75.5)
    // Easy rowing gives way before the hard reps do: a UT1 rep comes off, and the 90-minute rows are cut to fit with their breaks.
    expect(generateAtrPlan(usual).weeks[3].days.flat()).toEqual([
      "3 x 20' / 1'r UT2 sr18-20",
      "2 x 25' / 5'r UT1 sr20-22 + 3 x 2' / 2'r TR sr28-30",
      "2 x 20' / 1'r UT2 sr18-20 + 2 x 15' / 1'r UT2 sr18-20",
      "2 x 20' / 1'r UT2 sr18-20 + 2 x 15' / 1'r UT2 sr18-20",
      "3 x 15' / 5'r AT sr24-26 + 4 x 250m / 1'r AN sr34-36",
      "3 x 20' / 1'r UT2 sr18-20",
    ])
  })

  it('brings each of AT, TR and AN to within four points of its target, from four to six sessions a week', () => {
    for (const n of [4, 5, 6]) {
      fitted(n, 75).weeks.slice(0, 9).forEach((week, w) => {
        const texts = week.days.flat()
        const total = texts.reduce((sum, t) => sum + minutes(t), 0)
        for (const z of ['AT', 'TR', 'AN'] as const) {
          const share = (texts.reduce((sum, t) => sum + zonesOf(t)![z], 0) / 60 / total) * 100
          expect(Math.abs(share - PHASE_TARGETS[week.block!][z]), `${n}/wk week ${w + 1} ${z}: ${share.toFixed(1)}%`).toBeLessThan(4)
        }
      })
    }
  })

  it('writes sessions the app reads, that land in the zones they name', () => {
    const texts = [...new Set([3, 4, 6, 9].flatMap((n) => fitted(n).weeks.flatMap((w) => w.days.flat())))]
    for (const tier of ['world-class', 'competitive', 'recreational'] as const) {
      for (const twoKSeconds of [380, 420, 480, 540]) {
        const rower = fitProfile({ twoKSeconds, tier })
        for (const text of texts) {
          const workout = workoutFromShorthand(text)
          expect(workout, text).not.toBeNull()
          const named = [...new Set(text.match(/\b(UT2|UT1|AT|TR|AN)\b/g) ?? [])].sort()
          if (named.length === 0) continue
          const zones = sessionLoad(workout!, rower)!.zones
          expect(TRAINING_ZONES.filter((z) => zones[z] > 0).sort(), `${text} for ${tier} ${twoKSeconds}s`).toEqual(named)
        }
      }
    }
  })

  it('keeps every guide plan within the limit on unbroken steady rowing', () => {
    const continuous = (text: string) => {
      let run = 0
      let longest = 0
      for (const iv of parseShorthand(text) ?? []) {
        run += iv.work.kind === 'duration' ? iv.work.seconds : 0
        if (iv.band === 'UT2' || iv.band === 'UT1') longest = Math.max(longest, run)
        if (iv.rest.kind !== 'none') run = 0
      }
      return longest / 60
    }
    const work = (plan: { weeks: { days: string[][] }[] }) =>
      plan.weeks.flatMap((w) => w.days.flat()).reduce((sum, t) => sum + (zonesOf(t) ? minutes(t) : 0), 0)
    for (const n of [3, 6, 9]) {
      for (const limit of [10, 20, 30, 45]) {
        const plan = generateAtrPlan({ ...base, sessionsPerWeek: n, maxPieceMinutes: limit }, { targets: PHASE_TARGETS, zonesOf })
        for (const text of plan.weeks.flatMap((w) => w.days.flat())) {
          // A session shorter than an hour, or than three pieces, is left whole.
          if (!zonesOf(text) || minutes(text) < atrUnbrokenMinutes(limit)) continue
          expect(continuous(text), `${n}/wk limit ${limit}: ${text}`).toBeLessThanOrEqual(limit)
        }
        // As the guide writes them, with room for every break, the sessions hold the same work however they are broken up.
        const written = generateAtrPlan({ ...base, sessionsPerWeek: n, maxPieceMinutes: limit })
        const whole = generateAtrPlan({ ...base, sessionsPerWeek: n, maxPieceMinutes: 120 })
        expect(work(written)).toBeCloseTo(work(whole), 5)
      }
    }
  })

  it('turns rowing time into distance at the pace of each zone in the mix', () => {
    const speeds = { UT2: 240, UT1: 250, AT: 270, TR: 285, AN: 300 }
    expect(metresAMinute({ UT2: 100, UT1: 0, AT: 0, TR: 0, AN: 0 }, speeds)).toBe(240)
    expect(metresAMinute({ UT2: 50, UT1: 0, AT: 0, TR: 0, AN: 50 }, speeds)).toBe(270)
    // A block with more hard rowing covers more metres in the same time.
    expect(metresAMinute(PHASE_TARGETS.transmutation, speeds)).toBeGreaterThan(metresAMinute(PHASE_TARGETS.accumulation, speeds))
    expect(metresAMinute({ UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }, speeds)).toBe(0)
  })

  it("leaves a day's second session at its 40 minutes, and takes one off only when the taper is too big with it", () => {
    for (const sessionDays of [[2, 1, 0, 2, 1, 1, 0], [2, 1, 2, 1, 2, 1, 0], [2, 2, 2, 2, 2, 2, 0]]) {
      for (const maxSessionMinutes of [60, 90]) {
        const plan = generateAtrPlan(
          { ...base, sessionsPerWeek: undefined, restDay: undefined, sessionDays, maxSessionMinutes },
          { targets: PHASE_TARGETS, zonesOf },
        )
        const sessions = sessionDays.reduce((sum, n) => sum + n, 0)
        const full = atrDefaultWeekMinutes(sessions, sessionDays.filter((n) => n > 0).length, maxSessionMinutes)
        plan.weeks.slice(0, 9).forEach((week, w) => {
          const where = `${sessionDays} at ${maxSessionMinutes}' week ${w + 1}`
          const taper = week.block === 'realization'
          week.days.forEach((day, d) => {
            // Every day keeps its first session, and outside the taper its second.
            if (taper) expect(day.length, where).toBeGreaterThanOrEqual(Math.min(1, sessionDays[d]))
            else expect(day, where).toHaveLength(sessionDays[d])
            if (day.length > 1) expect(day[1], where).toBe("40' UT2 sr18-20")
          })
          expect(Math.abs(total(week) - (full * PHASE_VOLUMES[week.block!]) / 100), `${where}: ${total(week).toFixed(0)} min`).toBeLessThanOrEqual(10)
          expect(hardShare(week) - targetHard(week.block!), `${where}: ${hardShare(week).toFixed(1)}% hard`).toBeLessThan(3)
        })
      }
    }
    // Three second sessions fit a taper week of four and a half hours. Six do not fit one of 4 h 15 min: the harder days lose theirs.
    const count = (sessionDays: number[], maxSessionMinutes: number) =>
      generateAtrPlan({ ...base, sessionsPerWeek: undefined, restDay: undefined, sessionDays, maxSessionMinutes }, { targets: PHASE_TARGETS, zonesOf })
        .weeks[8].days.map((day) => day.length)
    expect(count([2, 1, 2, 1, 2, 1, 0], 90)).toEqual([2, 1, 2, 1, 2, 1, 0])
    expect(count([2, 2, 2, 2, 2, 2, 0], 60)).toEqual([2, 1, 2, 1, 2, 1, 0])
  })

  it('leaves a week alone when a session in it is not a workout', () => {
    const week = { block: 'transmutation' as const, days: [["4 x 2k / 5'r AT sr24-26"], ['Water'], ["40' UT2 sr18-20"], [], [], [], []] }
    expect(fitWeekToTarget(week, PHASE_TARGETS.transmutation, zonesOf, 120)).toBe(week)
  })
})

describe('breaks in steady rowing', () => {
  it('splits steady minutes into pieces no longer than the limit', () => {
    expect(steadyPieces(30, 30)).toEqual([30])
    expect(steadyPieces(40, 30)).toEqual([20, 20])
    expect(steadyPieces(45, 30)).toEqual([15, 15, 15])
    expect(steadyPieces(60, 30)).toEqual([30, 30])
    expect(steadyPieces(70, 30)).toEqual([25, 25, 20])
    expect(steadyPieces(90, 30)).toEqual([30, 30, 30])
    expect(steadyPieces(90, 45)).toEqual([45, 45])
    for (let m = 5; m <= 120; m += 5) {
      const pieces = steadyPieces(m, 30)
      expect(pieces.reduce((a, b) => a + b, 0)).toBe(m)
      expect(Math.max(...pieces)).toBeLessThanOrEqual(30)
    }
  })

  it('splits equal pieces already a minute apart as one stretch', () => {
    expect(breakUpSteady("3 x 25' / 1'r UT2 sr18-20")).toBe("5 x 15' / 1'r UT2 sr18-20")
    expect(breakUpSteady("3 x 20' / 1'r UT2 sr18-20")).toBe("3 x 20' / 1'r UT2 sr18-20")
    expect(breakUpSteady("60' UT2 sr18-20")).toBe("3 x 20' / 1'r UT2 sr18-20")
  })

  it('writes a long steady piece as shorter ones a minute apart', () => {
    expect(breakUpSteady("60' UT2 sr18-20", 30)).toBe("2 x 30' / 1'r UT2 sr18-20")
    expect(breakUpSteady("70' UT2 sr18-20", 30)).toBe("2 x 25' / 1'r UT2 sr18-20 + 20' UT2 sr18-20")
    expect(breakUpSteady("60' UT2 sr18-20 + 15' UT1 sr20-22", 30)).toBe("2 x 30' / 1'r UT2 sr18-20 + 15' UT1 sr20-22")
    expect(breakUpSteady("90' UT2 sr18-20", 45)).toBe("2 x 45' / 1'r UT2 sr18-20")
  })

  it('parts steady rowing from the next piece when the two would pass the limit', () => {
    expect(breakUpSteady("30' UT2 sr18-20 + 30' UT1 sr20-22", 30)).toBe("30' / 1'r UT2 sr18-20 + 30' UT1 sr20-22")
    expect(breakUpSteady("30' UT2 sr18-20 + 4 x 1500m / 5'r TR sr28-30", 30)).toBe("30' / 1'r UT2 sr18-20 + 4 x 1500m / 5'r TR sr28-30")
    expect(breakUpSteady("10' UT2 sr18-20 + 2 x 30' / 5'r UT1 sr20-22", 30)).toBe("10' / 1'r UT2 sr18-20 + 2 x 30' / 5'r UT1 sr20-22")
  })

  it('leaves a session of less than an hour as written', () => {
    for (const text of ["40' UT2 sr18-20", "55' UT2 sr18-20", "30' UT2 sr18-20 + 15' UT1 sr20-22", "45' UT2 sr18-20 + 4 x 250m / 2'r AN sr36-38"]) {
      expect(breakUpSteady(text, 30)).toBe(text)
    }
    expect(breakUpSteady("60' UT2 sr18-20", 30)).toBe("2 x 30' / 1'r UT2 sr18-20")
  })

  it('brings the breaks into shorter sessions at a limit under twenty minutes: any of three pieces or more', () => {
    expect([10, 15, 20, 45].map((limit) => atrUnbrokenMinutes(limit))).toEqual([30, 45, 60, 60])
    // World Rowing's own example: four tens in place of a 40.
    expect(breakUpSteady("40' UT2 sr18-20", 10)).toBe("4 x 10' / 1'r UT2 sr18-20")
    expect(breakUpSteady("25' UT2 sr18-20", 10)).toBe("25' UT2 sr18-20")
    expect(breakUpSteady("45' UT2 sr18-20", 15)).toBe("3 x 15' / 1'r UT2 sr18-20")
    expect(breakUpSteady("40' UT2 sr18-20", 15)).toBe("40' UT2 sr18-20")
    expect(breakUpSteady("40' UT2 sr18-20", 20)).toBe("40' UT2 sr18-20")
  })

  it('leaves alone what is short enough, a test, and text that is not a workout', () => {
    for (const text of ["30' UT2 sr18-20", "3 x 30' / 1'r UT2 sr18-20", "20' UT2 sr18-20 + 4 x 2k / 5'r AT sr24-26", '6k test', 'Race day', 'Water']) {
      expect(breakUpSteady(text, 30)).toBe(text)
    }
  })
})

describe('variety in steady rowing', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const seen = new Map<string, ReturnType<typeof sessionLoad>>()
  const zonesOf = (text: string) => {
    if (!seen.has(text)) {
      const workout = workoutFromShorthand(text)
      seen.set(text, workout ? sessionLoad(workout, fit) : null)
    }
    return seen.get(text)?.zones ?? null
  }
  const workSeconds = (text: string) => parseShorthand(text)!.reduce((sum, iv) => sum + (iv.work.kind === 'duration' ? iv.work.seconds : 0), 0)
  const restSeconds = (text: string) => parseShorthand(text)!.reduce((sum, iv) => sum + (iv.rest.kind === 'duration' ? iv.rest.seconds : 0), 0)

  it('steps the rate up through each ten minutes', () => {
    expect(varySteady("20' UT2 sr18-20", 'rate')).toBe("2 x (5' sr18 + 3' sr20 + 2' sr22) UT2")
    expect(varySteady("3 x 30' / 1'r UT2 sr18-20", 'rate')).toBe("3 x (3 x (5' sr18 + 3' sr20 + 2' sr22)) / 1'r UT2")
    expect(varySteady("3 x 25' / 1'r UT2 sr18-20", 'rate')).toBe("3 x (2 x (5' sr18 + 3' sr20 + 2' sr22) + 5' sr18) / 1'r UT2")
    expect(varySteady("2 x 25' / 1'r UT2 sr18-20 + 20' UT2 sr18-20", 'rate')).toBe(
      "2 x (2 x (5' sr18 + 3' sr20 + 2' sr22) + 5' sr18) / 1'r UT2 + 2 x (5' sr18 + 3' sr20 + 2' sr22) UT2",
    )
    expect(varySteady("30' UT2 sr18-20 + 15' UT1 sr20-22", 'rate')).toBe("3 x (5' sr18 + 3' sr20 + 2' sr22) UT2 + 15' UT1 sr20-22")
  })

  it('puts two minutes of a drill at every ten-minute mark of a piece', () => {
    expect(varySteady("20' UT2 sr18-20", 'drills')).toBe("(10' + 2' sr18 [pause at body over] + 8') UT2 sr18-20")
    expect(varySteady("2 x 30' / 1'r UT2 sr18-20", 'drills')).toBe(
      "(10' + 2' sr18 [pause at body over] + 8' + 2' sr18 [legs only] + 8' / 1'r + 10' + 2' sr18 [pause at half slide] + 8' + 2' sr18 [feet out] + 8' / 1'r) UT2 sr18-20",
    )
    // An hour in one piece has a drill at 10, 20, 30, 40 and 50 minutes: all five, in order.
    const hour = parseShorthand(varySteady("60' UT2 sr18-20", 'drills'))!
    let at = 0
    const marks: [number, string][] = []
    for (const iv of hour) {
      if (iv.notes) marks.push([at / 60, iv.notes])
      at += iv.work.kind === 'duration' ? iv.work.seconds : 0
    }
    expect(marks).toEqual(STEADY_DRILLS.map((d, i) => [10 * (i + 1), d]))
    for (const iv of hour) expect(iv.rate).toEqual(iv.notes ? { min: 18, max: 18 } : { min: 18, max: 20 })
    // The drills carry on from where the last session stopped.
    expect(varySteady("20' UT2 sr18-20", 'drills', { firstDrill: 3 })).toContain('[feet out]')
  })

  it('sets each piece by distance, the nearest 500 m that stays within the limit', () => {
    // 2:10 per 500 m: 25 minutes is 5769 m, and 30 minutes is 6923 m, but 7 km would take 30:20.
    expect(varySteady("3 x 25' / 1'r UT2 sr18-20", 'distance', { secondsPer500: 130 })).toBe("3 x 6k / 1'r UT2 sr18-20")
    expect(varySteady("3 x 30' / 1'r UT2 sr18-20", 'distance', { secondsPer500: 130, limitMinutes: 30 })).toBe("3 x 6.5k / 1'r UT2 sr18-20")
    expect(varySteady("3 x 30' / 1'r UT2 sr18-20", 'distance', { secondsPer500: 130, limitMinutes: 45 })).toBe("3 x 7k / 1'r UT2 sr18-20")
    expect(varySteady("45' UT2 sr18-20", 'distance', { secondsPer500: 130 })).toBe('10.5k UT2 sr18-20')
    expect(varySteady("45' UT2 sr18-20", 'distance')).toBe("45' UT2 sr18-20")
  })

  it('keeps the work, the rest and the zone of the row it changes', () => {
    for (const text of ["40' UT2 sr18-20", "3 x 20' / 1'r UT2 sr18-20", "2 x 25' / 1'r UT2 sr18-20 + 20' UT2 sr18-20", "2 x 30' / 1'r UT2 sr18-20 + 15' UT1 sr20-22", "45' UT2 sr18-20", "3 x 22' / 1'r UT2 sr18-20"]) {
      for (const kind of ['rate', 'drills'] as const) {
        const varied = varySteady(text, kind)
        expect(varied, text).not.toBe(text)
        expect(workSeconds(varied), varied).toBe(workSeconds(text))
        expect(restSeconds(varied), varied).toBe(restSeconds(text))
        expect(zonesOf(varied), varied).toEqual(zonesOf(text))
      }
    }
  })

  it('leaves alone a session with harder work in it, a test, and text that is not a workout', () => {
    for (const text of ["20' UT2 sr18-20 + 4 x 2k / 5'r AT sr24-26", "20' / 1'r UT2 sr18-20 + 5 x 500m / 3'r AN sr32-34 + 15' UT2 sr18-20", "2 x 20' / 5'r UT1 sr20-22", '2k test', 'Water', "60' UT2 sr18-20 + Weights"]) {
      expect(isPlainSteady(text), text).toBe(false)
      for (const kind of ['rate', 'drills', 'distance'] as const) expect(varySteady(text, kind, { secondsPer500: 130 })).toBe(text)
    }
  })

  it('writes one AT or TR session a week as a ladder, pyramid or castle when asked, the shapes in turn', () => {
    const plain = generateAtrPlan({ ...base, steadyVariety: [] }, { targets: PHASE_TARGETS, zonesOf })
    expect(generateAtrPlan({ ...base, steadyVariety: [], hardVariety: [] }, { targets: PHASE_TARGETS, zonesOf })).toEqual(plain)
    const plan = generateAtrPlan({ ...base, steadyVariety: [], hardVariety: ['ladder', 'pyramid', 'castle'] }, { targets: PHASE_TARGETS, zonesOf })
    const shapes: string[] = []
    plan.weeks.forEach((week, w) => {
      const changed: string[] = []
      week.days.forEach((day, d) =>
        day.forEach((text, i) => {
          expect(parseShorthand(text), text).not.toBeNull()
          expect(parseShorthand(text)!.length, text).toBeLessThanOrEqual(50)
          if (text !== plain.weeks[w].days[d][i]) changed.push(text)
        }),
      )
      // Only the accumulation and transmutation weeks, and one session in each.
      const steppedBlock = week.block === 'accumulation' || week.block === 'transmutation'
      expect(changed.length, `week ${w + 1}`).toBe(steppedBlock ? 1 : 0)
      if (changed[0]) shapes.push(/ (ladder|pyramid|castle)[ :]/.exec(changed[0])![1])
    })
    expect(shapes.slice(0, 4)).toEqual(['ladder', 'pyramid', 'castle', 'ladder'])
    // A castle leaves the week's time in each zone as it was fitted.
    const w = shapes.indexOf('castle')
    const zonesOfWeek = (week: (typeof plan.weeks)[number]) =>
      TRAINING_ZONES.map((z) => week.days.flat().reduce((sum, text) => sum + zonesOf(text)![z], 0))
    expect(zonesOfWeek(plan.weeks[w])).toEqual(zonesOfWeek(plain.weeks[w]))
  })

  it('changes nothing in a plan unless asked', () => {
    expect(generateAtrPlan({ ...base, steadyVariety: [] })).toEqual(generateAtrPlan(base))
    // Without a profile there is no pace to set a distance by.
    expect(generateAtrPlan({ ...base, steadyVariety: ['distance'] })).toEqual(generateAtrPlan(base))
  })

  it('takes the ways in turn through a plan, and leaves the hard sessions and the test week as they were', () => {
    const plain = generateAtrPlan(base, { targets: PHASE_TARGETS, zonesOf })
    const plan = generateAtrPlan({ ...base, steadyVariety: ['rate', 'drills', 'distance'] }, { targets: PHASE_TARGETS, zonesOf })
    const kindOf = (text: string) => (text.includes('[') ? 'drills' : text.includes('sr22') ? 'rate' : /\dk /.test(text) ? 'distance' : 'plain')
    expect(plan.weeks[9]).toEqual(plain.weeks[9])
    plan.weeks.slice(0, 9).forEach((week, w) => {
      const kinds: string[] = []
      week.days.forEach((day, d) =>
        day.forEach((text, i) => {
          const before = plain.weeks[w].days[d][i]
          expect(parseShorthand(text), text).not.toBeNull()
          // The PM5 takes no more than 50 intervals.
          expect(parseShorthand(text)!.length, text).toBeLessThanOrEqual(50)
          if (!isPlainSteady(before)) return expect(text).toBe(before)
          kinds.push(kindOf(text))
          const [was, is] = [zonesOf(before)!, zonesOf(text)!]
          for (const z of TRAINING_ZONES) {
            if (kindOf(text) === 'distance') expect(Math.abs(is[z] - was[z]), text).toBeLessThanOrEqual(was[z] * 0.08)
            else expect(is[z], text).toBe(was[z])
          }
        }),
      )
      // No row is left plain, and a week of three or more easy rows has all three ways in it.
      expect(kinds).not.toContain('plain')
      if (kinds.length >= 3) expect(new Set(kinds).size, `week ${w + 1}`).toBe(3)
    })
    // The drills run on from session to session, so every one of them is rowed.
    const all = plan.weeks.flatMap((w) => w.days.flat()).join(' ')
    for (const drill of STEADY_DRILLS) expect(all).toContain(`[${drill}]`)
    // The plan is still rows that read back the same.
    expect(builderFromPlan(parsePlanText(builderToText(plan)).plan)).toEqual(plan)
  })
})

describe('days off', () => {
  const D = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const named = (days: number[]) => days.map((d) => D[d]).join(' ')
  const ergOn = (week: { days: string[][] }) => named(week.days.flatMap((day, d) => (day.length > 0 ? [d] : [])))
  const hardOn = (week: { days: string[][] }) =>
    named(week.days.flatMap((day, d) => (day.some((t) => /\b(AT|TR|AN)\b/.test(t)) ? [d] : [])))
  const plan = (sessionsPerWeek: number, daysOff: number[]) => generateAtrPlan({ ...base, restDay: undefined, sessionsPerWeek, daysOff })

  it('trains on every day that is not off, or leaves free the days that spread the days off furthest apart', () => {
    expect(named(ergDays(6, [6]))).toBe('Mon Tue Wed Thu Fri Sat')
    // Fewer sessions than days: Thursday is as far from Sunday as a day can be.
    expect(named(ergDays(5, [6]))).toBe('Mon Tue Wed Fri Sat')
    expect(named(ergDays(4, [6]))).toBe('Mon Tue Thu Sat')
    expect(named(ergDays(3, [6]))).toBe('Mon Wed Fri')
    // The coach's own days off are kept, and nothing more is left free than has to be.
    expect(named(ergDays(5, [2, 6]))).toBe('Mon Tue Thu Fri Sat')
    expect(named(ergDays(5, [5, 6]))).toBe('Mon Tue Wed Thu Fri')
    expect(named(ergDays(8, [5, 6]))).toBe('Mon Tue Wed Thu Fri')
    // With no day marked off, six sessions leave Sunday free and seven leave none.
    expect(named(ergDays(6, []))).toBe('Mon Tue Wed Thu Fri Sat')
    expect(named(ergDays(7, []))).toBe('Mon Tue Wed Thu Fri Sat Sun')
  })

  it('keeps to the same days in every block, with the harder sessions apart', () => {
    for (const [sessions, off] of [[3, [6]], [4, [6]], [5, [6]], [5, [2, 6]], [5, [5, 6]], [6, [3]], [7, []]] as [number, number[]][]) {
      const days = named(ergDays(sessions, off))
      const made = plan(sessions, off)
      // Not the test week or the week before it, which are laid out back from the test.
      made.weeks.slice(0, 8).forEach((week, w) => {
        expect(ergOn(week), `${sessions} sessions, off ${named(off)}, week ${w + 1}`).toBe(days)
        // No two harder sessions on days next to each other, round the week.
        const hard = week.days.map((day) => day.some((t) => /\b(AT|TR|AN)\b/.test(t)))
        hard.forEach((isHard, d) => expect(isHard && hard[(d + 1) % 7], `week ${w + 1} day ${D[d]}`).toBe(false))
      })
    }
    // Six days with Sunday off are laid out as the guide always has.
    expect(hardOn(plan(6, [6]).weeks[0])).toBe('Tue Fri')
    expect(hardOn(plan(6, [6]).weeks[5])).toBe('Tue Thu Sat')
    expect(plan(6, [6])).toEqual(generateAtrPlan({ ...base, restDay: 6 }))
    // Five sessions: the days off the coach marks are the days off.
    expect(hardOn(plan(5, [2, 6]).weeks[0])).toBe('Tue Fri')
    expect(hardOn(plan(5, [2, 6]).weeks[5])).toBe('Tue Thu Sat')
  })

  it('gives a day a second, short row when there are more sessions than days, and never a third', () => {
    const count = (week: { days: string[][] }) => week.days.flat().length
    for (const [sessions, off] of [[7, [6]], [8, [5, 6]], [10, [6]], [10, [5, 6]]] as [number, number[]][]) {
      plan(sessions, off).weeks.slice(0, 8).forEach((week, w) => {
        expect(count(week), `${sessions} sessions week ${w + 1}`).toBe(sessions)
        for (const day of week.days) expect(day.length).toBeLessThanOrEqual(2)
      })
    }
    // The second row is on an easy day while there is one.
    const eight = plan(8, [5, 6]).weeks[0]
    eight.days.forEach((day) => {
      if (day.length === 2) expect(day.some((t) => /\b(AT|TR|AN)\b/.test(t))).toBe(false)
    })
  })

  it('puts nothing on a day off in a test week, and a cycle\'s own test on the last training day when Saturday is off', () => {
    const made = generateAtrPlan({ ...base, restDay: undefined, daysOff: [5, 6], weeks: 20, endDate: '2027-03-05', finalDay: '2k test' })
    for (const week of made.weeks) {
      expect(week.days[5], 'Saturday').toEqual([])
      expect(week.days[6], 'Sunday').toEqual([])
    }
    const tests = made.weeks.flatMap((week) => week.days.flatMap((day, d) => (day.some((t) => /test$/i.test(t)) ? [D[d]] : [])))
    expect(tests).toEqual(['Fri', 'Fri'])
  })
})

describe('erg session days', () => {
  const D = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const isHard = (text: string) => /\b(AT|TR|AN)\b/.test(text)
  const plan = (sessionDays: number[], more: Partial<AtrOptions> = {}) =>
    generateAtrPlan({ ...base, sessionsPerWeek: undefined, restDay: undefined, sessionDays, ...more })

  it('puts the sessions on the days picked, every week, and nowhere else', () => {
    for (const sessionDays of [[1, 0, 1, 0, 1, 0, 0], [1, 1, 0, 1, 1, 1, 0], [0, 1, 1, 1, 0, 1, 1], [1, 1, 1, 1, 1, 1, 1], [2, 1, 0, 2, 1, 1, 0], [2, 2, 2, 2, 2, 2, 2], [2, 0, 0, 2, 0, 0, 0]]) {
      // Not the test week or the week before it, which are laid out back from the test.
      plan(sessionDays).weeks.slice(0, 8).forEach((week, w) => {
        expect(week.days.map((day) => day.length), `${sessionDays} week ${w + 1}`).toEqual(sessionDays)
        // No two harder sessions on days next to each other, where there are days enough to part them.
        const hard = week.days.map((day) => day.some(isHard))
        if (sessionDays.filter((n) => n > 0).length >= 4) hard.forEach((h, d) => expect(h && hard[(d + 1) % 7], `${sessionDays} week ${w + 1} ${D[d]}`).toBe(false))
        // An easy day is kept.
        expect(week.days.some((day) => day.length > 0 && !day.some(isHard)), `${sessionDays} week ${w + 1}`).toBe(true)
      })
      // Nothing is ever put on a day that was not picked, bar the test on its own date.
      for (const week of plan(sessionDays).weeks) {
        week.days.forEach((day, d) => {
          if (sessionDays[d] === 0) expect(day.filter((t) => !/test$/i.test(t)), `${sessionDays} ${D[d]}`).toEqual([])
        })
      }
    }
  })

  it('gives a day with two sessions a short steady row as its second', () => {
    const week = plan([2, 1, 0, 2, 1, 1, 0]).weeks[0]
    expect(week.days[0][1]).toBe("40' UT2 sr18-20")
    expect(week.days[3][1]).toBe("40' UT2 sr18-20")
    expect(week.days.flat()).toHaveLength(7)
    // Seven sessions are counted as seven: two harder ones in accumulation, three after it.
    expect(week.days.filter((day) => day.some(isHard))).toHaveLength(2)
    expect(plan([2, 1, 0, 2, 1, 1, 0]).weeks[5].days.filter((day) => day.some(isHard))).toHaveLength(3)
  })

  it('is the plan the guide has always written for six days with Sunday off', () => {
    expect(plan([1, 1, 1, 1, 1, 1, 0])).toEqual(generateAtrPlan(base))
  })

  it('moves a test week\'s sharpening to the nearest earlier day that is picked', () => {
    // Monday, Wednesday and Friday, with the test on a Saturday.
    const week = plan([1, 0, 1, 0, 1, 0, 0]).weeks[9].days
    expect(week[5]).toEqual(['2k test'])
    expect(week[4]).toEqual(["20' UT2 sr18-20"])
    // The sharpening that belongs on the Thursday, two days before the test, is on the Wednesday.
    expect(week[2]).toEqual(["12' / 3'r AT sr26-28 + 4 x 250m / 2'r AN sr36-38"])
    expect(week[1]).toEqual([])
    expect(week[3]).toEqual([])
    expect(week[6]).toEqual([])
  })
})

describe('rates set from the 2K race rate', () => {
  it('moves AT, TR and AN rates by the difference from 32 and leaves UT2 and UT1 alone', () => {
    const hard = "20' UT2 sr18-20 + 3 x 10' / 4'r AT sr24-26 + 4 x 250m / 1'r AN sr34-36"
    expect(ratesForRaceRate(hard, 32)).toBe(hard)
    expect(ratesForRaceRate(hard, 36)).toBe("20' UT2 sr18-20 + 3 x 10' / 4'r AT sr28-30 + 4 x 250m / 1'r AN sr38-40")
    expect(ratesForRaceRate("2 x 20' / 5'r UT1 sr20-22 + 3 x 2' / 2'r TR sr28-30", 28)).toBe("2 x 20' / 5'r UT1 sr20-22 + 3 x 2' / 2'r TR sr24-26")
    expect(ratesForRaceRate("2' 96% AT sr24 + 2' 104% AT sr28", 34)).toBe("2' 96% AT sr26 + 2' 104% AT sr30")
  })

  it('keeps the hard zones above the steady ones at a low race rate, and inside what shorthand reads at a high one', () => {
    // UT1 tops out at 22: AT, TR and AN stay two beats apart above it.
    expect(ratesForRaceRate("3 x 10' / 4'r AT sr24-26 + 5 x 5' / 5'r TR sr28-30 + 6 x 500m / 3'r AN sr32-34", 24)).toBe(
      "3 x 10' / 4'r AT sr22-24 + 5 x 5' / 5'r TR sr24-26 + 6 x 500m / 3'r AN sr26-28",
    )
    expect(ratesForRaceRate("6 x 250m / 2'r AN sr38-40", 46)).toBe("6 x 250m / 2'r AN sr48-50")
  })

  it('gives a ladder, pyramid or castle its steps at the rower\'s rates', () => {
    const at = parseShorthand("3 x 10' / 4'r AT sr28-30")!
    expect(steppedSession(at, 'ladder', 36)).toBe("3 x 10' AT ladder: 3 x (4' UT1 sr22 + 4' AT sr30 + 2' TR sr34) / 4'r")
    expect(steppedSession(at, 'castle', 36)).toBe("3 x 10' AT castle: 3 x (2 x (2' 96% AT sr28 + 2' 104% AT sr32) + 2' 96% AT sr28) / 4'r")
    // Left out, the rates are those of a race rate of 32.
    expect(steppedSession(at, 'ladder')).toBe("3 x 10' AT ladder: 3 x (4' UT1 sr22 + 4' AT sr26 + 2' TR sr30) / 4'r")
  })

  it('builds the same plan for any race rate, with only the hard rates changed', () => {
    const options: AtrOptions = { ...base, steadyVariety: STEADY_VARIATIONS, hardVariety: STEPPED_SHAPES }
    const usual = generateAtrPlan(options)
    expect(generateAtrPlan({ ...options, raceRate: 32 })).toEqual(usual)
    const unrated = (text: string) => parseShorthand(text)!.map((iv) => ({ ...iv, rate: undefined }))
    for (const raceRate of [24, 28, 36, 46]) {
      const plan = generateAtrPlan({ ...options, raceRate })
      let changed = 0
      plan.weeks.forEach((week, w) =>
        week.days.forEach((day, d) =>
          day.forEach((text, i) => {
            const was = usual.weeks[w].days[d][i]
            expect(parseShorthand(text), `${raceRate}: ${text}`).not.toBeNull()
            // The work is the same, piece for piece.
            expect(unrated(text), `${raceRate}: ${text}`).toEqual(unrated(was))
            // Steady rowing is as it was.
            for (const [j, iv] of parseShorthand(text)!.entries()) {
              if (iv.band === 'UT2' || iv.band === 'UT1') expect(iv.rate, text).toEqual(parseShorthand(was)![j].rate)
              else if (iv.rate) expect(iv.rate.max, text).toBeLessThanOrEqual(50)
            }
            if (text !== was) changed++
          }),
        ),
      )
      expect(changed, `race rate ${raceRate}`).toBeGreaterThan(5)
    }
  })
})
