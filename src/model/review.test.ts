import { describe, expect, it } from 'vitest'
import { fitProfile, powerFromSplit, trainingZoneFloors } from './pacing'
import {
  areStartingTargets,
  PHASE_TARGETS,
  PHASE_VOLUMES,
  phaseTargetError,
  phaseVolumeError,
  resolvePhaseTargets,
  resolvePhaseVolumes,
  monthWindow,
  reviewPeriod,
  reviewTraining,
  sessionKind,
  zoneSecondsOf,
  type LoggedResult,
} from './review'
import { parseLogbookDate, strokeSamples, toLoggedResult, type Concept2Stroke } from '../lib/concept2/results'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const floors = trainingZoneFloors(fit)
const EASY = floors.UT1 * 0.8
const AT = (floors.AT + floors.TR) / 2
const HIGH = floors.AN * 1.05

const NOW = new Date(2026, 11, 18, 20, 0, 0)

let nextId = 1
function row(daysAgo: number, hour: number, pieces: Array<[number, number]>, machine = 'rower'): LoggedResult {
  const samples = pieces.map(([seconds, watts]) => ({ seconds, watts }))
  return {
    id: nextId++,
    date: new Date(2026, 11, 18 - daysAgo, hour, 0, 0),
    machine,
    seconds: samples.reduce((sum, s) => sum + s.seconds, 0),
    meters: 1000,
    samples: machine === 'rower' ? samples : null,
    detail: 'pieces',
  }
}
const easy = (daysAgo: number, hour = 7) => row(daysAgo, hour, [[3600, EASY]])
const threshold = (daysAgo: number, hour = 7) => row(daysAgo, hour, [[900, EASY], [1200, AT]])
const high = (daysAgo: number, hour = 7) => row(daysAgo, hour, [[900, EASY], [480, HIGH]])

describe('session kind', () => {
  it('needs three minutes above AT to be high, ten at AT or above to be threshold', () => {
    expect(sessionKind(zoneSecondsOf([{ seconds: 3600, watts: EASY }, { seconds: 120, watts: HIGH }], fit))).toBe('easy')
    expect(sessionKind(zoneSecondsOf([{ seconds: 180, watts: HIGH }], fit))).toBe('high')
    expect(sessionKind(zoneSecondsOf([{ seconds: 590, watts: AT }], fit))).toBe('easy')
    expect(sessionKind(zoneSecondsOf([{ seconds: 600, watts: AT }], fit))).toBe('threshold')
  })
})

describe('reviewTraining', () => {
  // NOW is Friday 18 December 2026, so the review starts on Monday 23 November.
  it('covers this week so far and the three weeks before, from a Monday', () => {
    const r = reviewTraining([easy(0), easy(25), easy(26)], fit, NOW)
    expect(r.from).toEqual(new Date(2026, 10, 23))
    expect(r.days).toHaveLength(26)
    expect(r.sessions).toHaveLength(2)
    expect(r.to).toEqual(new Date(2026, 11, 18))
  })

  it('reaches further back when more weeks are asked for', () => {
    const r = reviewTraining([easy(0), easy(40)], fit, NOW, { weeks: 8 })
    expect(r.from).toEqual(new Date(2026, 9, 26))
    expect(r.days).toHaveLength(54)
    expect(r.sessions).toHaveLength(2)
  })

  it('can look at one earlier month on its own', () => {
    // January 2024: the 1st is a Monday, the 31st a Wednesday, so five weeks.
    const jan = monthWindow(2024, 0, NOW)
    expect(jan).toMatchObject({ weeks: 5, first: new Date(2024, 0, 1), last: new Date(2024, 0, 31) })
    expect(reviewPeriod(NOW, jan.weeks, jan.end)).toEqual({ from: new Date(2024, 0, 1), to: new Date(2024, 1, 4) })
    // The month in progress stops at today.
    const dec = monthWindow(2026, 11, NOW)
    expect(dec).toMatchObject({ weeks: 3, last: new Date(2026, 11, 18) })
    expect(reviewPeriod(NOW, dec.weeks, dec.end)).toEqual({ from: new Date(2026, 10, 30), to: new Date(2026, 11, 18) })
    const r = reviewTraining([easy(0)], fit, NOW, { weeks: jan.weeks, end: jan.end })
    expect(r.days).toHaveLength(35)
    expect(r.sessions).toHaveLength(0)
  })

  it('narrows to a chosen run of days, flags included', () => {
    const all = [high(9), threshold(8), easy(6), high(3), threshold(2)]
    expect(reviewTraining(all, fit, NOW).flags).toHaveLength(2)
    const only = { from: new Date(2026, 11, 9), to: new Date(2026, 11, 12) }
    const r = reviewTraining(all, fit, NOW, { only })
    expect(r.days).toHaveLength(4)
    expect(r.sessions).toHaveLength(3)
    expect(r.hardSessions).toBe(2)
    expect(r.flags).toMatchObject([{ kind: 'spacing', gapHours: 24 }])
  })

  it('adds up time in zone and the three-band shares', () => {
    const r = reviewTraining([easy(1), threshold(3), high(6)], fit, NOW)
    expect(r.zoneSeconds.UT2).toBe(3600 + 900 + 900)
    expect(r.zoneSeconds.AT).toBe(1200)
    expect(r.zoneSeconds.AN).toBe(480)
    expect(r.lowShare + r.midShare + r.highShare).toBeCloseTo(1)
    expect(r.hardSessions).toBe(2)
    expect(r.flags).toEqual([])
  })

  it('merges results logged close together into one session', () => {
    const warmup = row(2, 7, [[600, EASY]])
    const main = row(2, 8, [[480, HIGH]])
    const evening = row(2, 18, [[1800, EASY]])
    const r = reviewTraining([main, warmup, evening], fit, NOW)
    expect(r.sessions).toHaveLength(2)
    expect(r.sessions[0].results).toHaveLength(2)
    expect(r.sessions[0].kind).toBe('high')
  })

  it('flags a hard session the day after a high-intensity one, but not two days after', () => {
    const close = reviewTraining([high(5), threshold(4)], fit, NOW)
    expect(close.flags).toHaveLength(1)
    expect(close.flags[0]).toMatchObject({ kind: 'spacing', neededHours: 48, gapHours: 24 })
    expect(reviewTraining([high(5), threshold(3)], fit, NOW).flags).toEqual([])
  })

  it('lets a hard session follow a threshold one the next day, but not the same day', () => {
    expect(reviewTraining([threshold(5), high(4)], fit, NOW).flags).toEqual([])
    const sameDay = reviewTraining([threshold(5, 7), high(5, 17)], fit, NOW)
    expect(sameDay.flags).toMatchObject([{ kind: 'spacing', neededHours: 24, gapHours: 10 }])
  })

  it('flags more than three hard sessions in seven days', () => {
    const r = reviewTraining([threshold(12), threshold(10), threshold(8), threshold(6), easy(5)], fit, NOW)
    expect(r.maxHardIn7Days).toBe(4)
    expect(r.flags).toMatchObject([{ kind: 'density', count: 4 }])
    expect(reviewTraining([threshold(13), threshold(10), threshold(8), threshold(6)], fit, NOW).maxHardIn7Days).toBe(3)
  })

  it('notes a month with no hard sessions once there are enough sessions to judge', () => {
    const eight = Array.from({ length: 8 }, (_, i) => easy(i * 3))
    expect(reviewTraining(eight, fit, NOW).flags).toEqual([{ kind: 'no-hard', sessions: 8 }])
    expect(reviewTraining(eight.slice(0, 7), fit, NOW).flags).toEqual([])
  })

  it('counts other machines as time but not in any zone', () => {
    const r = reviewTraining([easy(1), row(2, 7, [[1800, 400]], 'bike')], fit, NOW)
    expect(r.unzonedSeconds).toBe(1800)
    expect(r.zonedSeconds).toBe(3600)
    expect(r.zonedSessions).toBe(1)
    expect(r.sessions[0].kind).toBe('unzoned')
  })
})

describe('block targets', () => {
  it('uses a custom row only when it adds up to 100%', () => {
    const mine = { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2 }
    const t = resolvePhaseTargets({ accumulation: mine, transmutation: { ...mine, UT2: 70 }, realization: { ...mine, AN: NaN } })
    expect(t.accumulation).toEqual(mine)
    expect(t.transmutation).toEqual(PHASE_TARGETS.transmutation)
    expect(t.realization).toEqual(PHASE_TARGETS.realization)
    expect(resolvePhaseTargets(null)).toEqual(PHASE_TARGETS)
    expect(phaseTargetError({ ...mine, UT2: 70 })).toMatch(/90%/)
  })

  it('reads a volume from a saved row, and keeps the default where there is none it can use', () => {
    const mine = { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2 }
    const saved = { accumulation: { ...mine, volume: 90 }, transmutation: { ...mine, volume: 0 }, realization: mine }
    expect(resolvePhaseVolumes(saved)).toEqual({ ...PHASE_VOLUMES, accumulation: 90 })
    expect(resolvePhaseVolumes(null)).toEqual(PHASE_VOLUMES)
    // A row's zone mix is used whatever its volume, and the volume is no part of it.
    expect(resolvePhaseTargets({ accumulation: { ...mine, volume: NaN } }).accumulation).toEqual(mine)
    expect(phaseVolumeError(45)).toBeNull()
    expect(phaseVolumeError(NaN)).toMatch(/10 to 100/)
    // A block's weeks are a share of the plan's biggest week, so none is more than all of it.
    expect(phaseVolumeError(100)).toBeNull()
    expect(phaseVolumeError(105)).toMatch(/10 to 100/)
    // The taper keeps about half of the week before it: a cut inside the 41 to 60% of Bosquet et al. 2007.
    const cut = 1 - PHASE_VOLUMES.realization / PHASE_VOLUMES.transmutation
    expect(cut).toBeGreaterThan(0.41)
    expect(cut).toBeLessThan(0.6)
  })

  it('knows targets that are no different from the starting values', () => {
    expect(areStartingTargets(undefined)).toBe(true)
    expect(areStartingTargets({})).toBe(true)
    expect(areStartingTargets({ ...PHASE_TARGETS })).toBe(true)
    expect(areStartingTargets({ transmutation: { ...PHASE_TARGETS.transmutation, volume: 85 } })).toBe(true)
    expect(areStartingTargets({ transmutation: { ...PHASE_TARGETS.transmutation, volume: 80 } })).toBe(false)
    expect(areStartingTargets({ accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2 } })).toBe(false)
    // A row that cannot be used falls back to the starting values, so it changes nothing.
    expect(areStartingTargets({ accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 99 } })).toBe(true)
  })
})

describe('reading logbook results', () => {
  it('reads the date as local wall-clock time', () => {
    expect(parseLogbookDate('2026-12-03 06:15:30')).toEqual(new Date(2026, 11, 3, 6, 15, 30))
    expect(parseLogbookDate('nonsense')).toBeNull()
  })

  // One stroke every 2.5 s at a fixed pace, for `seconds`.
  const steady = (seconds: number, split: number): Concept2Stroke[] =>
    Array.from({ length: seconds / 2.5 }, (_, i) => ({ t: (i + 1) * 25, d: 0, p: split * 10 }))

  it('turns strokes into time at power, restarting at each interval', () => {
    const strokes = [...steady(300, 100), ...steady(300, 120)]
    const samples = strokeSamples(strokes)
    expect(samples.reduce((sum, s) => sum + s.seconds, 0)).toBeCloseTo(600)
    expect(samples[10].watts).toBeCloseTo(powerFromSplit(100))
    // The second interval is not blended into the first.
    expect(samples[119].watts).toBeCloseTo(powerFromSplit(100))
    expect(samples[120].watts).toBeCloseTo(powerFromSplit(120))
  })

  it('smooths stroke-to-stroke noise', () => {
    const noisy = steady(600, 120).map((s, i) => ({ ...s, p: s.p + (i % 2 ? 30 : -30) }))
    const watts = strokeSamples(noisy).slice(10, -10).map((s) => s.watts)
    expect(Math.max(...watts) / Math.min(...watts)).toBeLessThan(1.02)
  })

  it('drops stops and strokes paddled after an interval ends', () => {
    const strokes = [...steady(100, 110), { t: 3000, d: 0, p: 1100 }, ...steady(100, 110), { t: 1400, d: 0, p: 2400 }]
    const samples = strokeSamples(strokes, [{ time: 3000 }, { time: 1000 }])
    expect(samples.reduce((sum, s) => sum + s.seconds, 0)).toBeCloseTo(200)
  })

  it('takes the level of a row from its distance, not from the stroke paces', () => {
    // Logbook result 124290787: 3 x 20 min, uploaded with stroke paces about 6%
    // fast (2:12.4 on strokes against 2:21.1 for the interval).
    const strokes = steady(1200, 132.4)
    const samples = strokeSamples(strokes, [{ time: 12000, distance: 4252 }])
    expect(samples[100].watts).toBeCloseTo(powerFromSplit(141.1), 0)
    // Without intervals, the whole row's distance does the same job.
    expect(strokeSamples(strokes, undefined, 4252)[100].watts).toBeCloseTo(powerFromSplit(141.1), 0)
    // A stop in the middle adds neither strokes nor metres, so nothing is scaled.
    const stopped = [...steady(600, 120), ...steady(600, 120).map((st) => ({ ...st, t: st.t + 6000 + 1800 }))]
    expect(strokeSamples(stopped, undefined, 5000)[100].watts / powerFromSplit(120)).toBeCloseTo(1, 1)
    // Strokes far from the recorded distance are not used at all.
    expect(strokeSamples(strokes, undefined, 3000)).toEqual([])
    const fallback = toLoggedResult(
      { id: 1, date: '2026-12-01 07:00:00', distance: 3000, time: 12000, type: 'rower' },
      strokes,
    )
    expect(fallback?.detail).toBe('average')
  })

  it('falls back from strokes to intervals to the average', () => {
    const base = { id: 1, date: '2026-12-01 07:00:00', distance: 4000, time: 9000, type: 'rower' }
    const intervals = [{ distance: 2000, time: 4000 }, { distance: 2000, time: 5000 }]
    expect(toLoggedResult(base, steady(900, 112))?.detail).toBe('strokes')
    const byPiece = toLoggedResult({ ...base, workout: { intervals } }, [])
    expect(byPiece?.detail).toBe('pieces')
    expect(byPiece?.samples).toHaveLength(2)
    const whole = toLoggedResult(base)
    expect(whole?.detail).toBe('average')
    expect(whole?.samples?.[0].watts).toBeCloseTo(powerFromSplit(112.5))
    expect(toLoggedResult({ ...base, type: 'bike' })?.samples).toBeNull()
    // Rate and drag factor are carried when the Logbook has them.
    expect(whole?.strokeRate).toBeUndefined()
    const withDrag = toLoggedResult({ ...base, stroke_rate: 19, drag_factor: 104 })
    expect(withDrag?.strokeRate).toBe(19)
    expect(withDrag?.dragFactor).toBe(104)
  })
})
