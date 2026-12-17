import { describe, it, expect } from 'vitest'
import { fitProfile, powerFromSplit, splitFromPower } from './pacing'
import { intervalLimits, pinFromPower, predictForFit, restPowerForFit } from './wprime'
import type { Workout, WorkoutInterval } from './workouts'

const fitA = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const fitB = fitProfile({ twoKSeconds: 480, tier: 'recreational' })

const dur = (seconds: number, rest = 0, extra: Partial<WorkoutInterval> = {}): WorkoutInterval => ({
  work: { kind: 'duration', seconds },
  rest: rest > 0 ? { kind: 'duration', seconds: rest } : { kind: 'none' },
  ...extra,
})
const wk = (intervals: WorkoutInterval[], maxRedline?: number): Workout => ({
  id: 't', name: 't', intervals, ...(maxRedline !== undefined ? { maxRedline } : {}),
})

describe('workout max Redline', () => {
  it('Auto intervals peak at 100% by default', () => {
    const p = predictForFit(wk(Array.from({ length: 5 }, () => dur(240, 120))), fitA)
    expect(p.peakRedlinePercent).toBeCloseTo(100, 0)
  })

  it('Auto intervals peak at the workout max and get slower', () => {
    const ivs = Array.from({ length: 5 }, () => dur(240, 120))
    const full = predictForFit(wk(ivs), fitA)
    const capped = predictForFit(wk(ivs, 60), fitA)
    expect(capped.peakRedlinePercent).toBeCloseTo(60, 0)
    expect(capped.avgSplitSeconds).toBeGreaterThan(full.avgSplitSeconds)
  })

  it('is inert for an all-band workout', () => {
    const ivs = [dur(1200, 0, { band: 'UT1' })]
    expect(predictForFit(wk(ivs, 40), fitA).avgSplitSeconds).toBeCloseTo(
      predictForFit(wk(ivs), fitA).avgSplitSeconds, 6,
    )
  })
})

describe('typed splits stored as relative pins', () => {
  it('round-trips a split faster than AT exactly', () => {
    const iv = dur(240, 120)
    const typed = splitFromPower(fitA.cpWatts) - 8
    const pin = pinFromPower(iv, powerFromSplit(typed), fitA)
    expect('effortPercent' in pin).toBe(true)
    const p = predictForFit(wk([{ ...iv, ...pin }, dur(240, 120)]), fitA)
    expect(p.perIntervalSplitsSeconds[0]).toBeCloseTo(typed, 2)
  })

  it('round-trips a split slower than AT as % of CP', () => {
    const iv = dur(600)
    const typed = splitFromPower(fitA.cpWatts) + 6
    const pin = pinFromPower(iv, powerFromSplit(typed), fitA)
    expect('cpPercent' in pin).toBe(true)
    const p = predictForFit(wk([{ ...iv, ...pin }]), fitA)
    expect(p.perIntervalSplitsSeconds[0]).toBeCloseTo(typed, 3)
  })

  // Effort is a share of each rower's own all-out power for that length. The
  // Morton ceiling caps that all-out power differently per profile, so the
  // Redline cost lands close but not identical.
  it('costs a different rower a similar share of their reserve', () => {
    const iv = dur(240)
    const pin = pinFromPower(iv, powerFromSplit(splitFromPower(fitA.cpWatts) - 8), fitA)
    const a = predictForFit(wk([{ ...iv, ...pin }]), fitA)
    const b = predictForFit(wk([{ ...iv, ...pin }]), fitB)
    expect(b.perIntervalSplitsSeconds[0]).toBeGreaterThan(a.perIntervalSplitsSeconds[0])
    expect(Math.abs(b.peakRedlinePercent - a.peakRedlinePercent)).toBeLessThan(5)
  })

  it('keeps an impossible split impossible', () => {
    const iv = dur(240)
    const p = predictForFit(wk([{ ...iv, effortPercent: 130 }]), fitA)
    expect(p.peakRedlinePercent).toBeGreaterThan(110)
    expect(p.redlineZones[5].workSeconds).toBeGreaterThan(0)
  })

  it('leaves earlier Auto intervals shared-paced around a pin', () => {
    const p = predictForFit(
      wk([dur(240, 120), dur(240, 120, { cpPercent: 90 }), dur(240, 120), dur(240, 120)]),
      fitA,
    )
    const s = p.perIntervalSplitsSeconds
    expect(s[0]).toBeCloseTo(s[2], 3)
    expect(s[0]).toBeCloseTo(s[3], 3)
    expect(s[1]).toBeGreaterThan(s[0])
    expect(p.peakRedlinePercent).toBeCloseTo(100, 0)
  })
})

describe('castles', () => {
  it('solves one hard split against banded easy segments, ending at the max', () => {
    const ivs: WorkoutInterval[] = []
    for (let i = 0; i < 6; i++) {
      ivs.push(dur(120))
      ivs.push(dur(120, 0, { band: 'UT1' }))
    }
    const p = predictForFit(wk(ivs), fitA)
    const hard = p.perIntervalSplitsSeconds.filter((_, i) => i % 2 === 0)
    const easy = p.perIntervalSplitsSeconds.filter((_, i) => i % 2 === 1)
    for (const s of hard) expect(s).toBeCloseTo(hard[0], 3)
    for (const s of easy) expect(s).toBeCloseTo(easy[0], 3)
    expect(hard[0]).toBeLessThan(splitFromPower(fitA.cpWatts))
    // Just short of empty: the session-average limit eases the hard segments a
    // touch, because recovery at UT1 is modelled slightly too generously.
    expect(p.peakRedlinePercent).toBeGreaterThan(95)
    expect(p.peakRedlinePercent).toBeLessThanOrEqual(100.5)
    // Sawtooth trending up: each hard segment ends higher than the last.
    const ends = p.perIntervalRedlinePercent.filter((_, i) => i % 2 === 0)
    for (let i = 1; i < ends.length; i++) expect(ends[i]).toBeGreaterThan(ends[i - 1])
  })
})

describe('time at each Redline level', () => {
  it('accounts for every second of the session', () => {
    const p = predictForFit(wk(Array.from({ length: 4 }, () => dur(300, 120))), fitA)
    const total = p.redlineZones.reduce((s, z) => s + z.workSeconds + z.restSeconds, 0)
    expect(total).toBeCloseTo(4 * 300 + 3 * 120, 3)
    expect(p.redlineZones[5].workSeconds + p.redlineZones[5].restSeconds).toBe(0)
  })

  it('puts a steady UT piece entirely in the 0% row', () => {
    const p = predictForFit(wk([dur(1200, 0, { band: 'UT2' })]), fitA)
    expect(p.redlineZones[0].workSeconds).toBeCloseTo(1200, 3)
    expect(p.peakRedlinePercent).toBeLessThan(1)
  })
})

describe('coach zones', () => {
  it('sets UT bands as a share of threshold and takes threshold from a lactate test', async () => {
    const { withZones, resolveZones, lactateError, splitFromPower: sfp } = await import('./pacing')
    // UT percentages only: AT stays at CP.
    const pct = withZones(fitA, { ut2Pct: 70, ut1Pct: 85 })
    const ut1 = wk([dur(1200, 0, { band: 'UT1' })])
    expect(predictForFit(ut1, pct).avgSplitSeconds).toBeCloseTo(sfp(0.85 * fitA.cpWatts), 3)
    expect(resolveZones(fitA, { ut2Pct: 70, ut1Pct: 85 }).lt1Source).toBe('guide')

    // Lactate test: AT and the UT bands follow the measured second threshold.
    const lt2 = fitA.cpWatts * 0.94
    const lac = withZones(fitA, { ut2Pct: 75, ut1Pct: 90, lt1Watts: lt2 * 0.8, lt2Watts: lt2 })
    const at = predictForFit(wk([dur(600, 0, { band: 'AT' })]), lac)
    expect(at.avgSplitSeconds).toBeCloseTo(sfp(lt2), 3)
    expect(predictForFit(ut1, lac).avgSplitSeconds).toBeCloseTo(sfp(0.9 * lt2), 3)
    // Redline still runs on the performance-fitted CP: AT below CP leaves it at 0.
    expect(at.peakRedlinePercent).toBeLessThan(1)
    // Auto intervals are untouched by zone settings.
    const auto = wk([dur(240, 120), dur(240, 120)])
    expect(predictForFit(auto, lac).avgSplitSeconds).toBeCloseTo(predictForFit(auto, fitA).avgSplitSeconds, 6)

    // A "threshold" faster than 2K pace is rejected and ignored.
    const bad = { ut2Pct: 75, ut1Pct: 90, lt2Watts: fitA.p2kWatts * 1.1 }
    expect(lactateError(bad, fitA.p2kWatts)).not.toBeNull()
    expect(resolveZones(fitA, bad).atSource).toBe('model')
  })
})

describe('reserve at the start of each interval', () => {
  it('is zero for the first interval and the post-rest level after that', () => {
    const p = predictForFit(wk(Array.from({ length: 3 }, () => dur(240, 120))), fitA)
    const start = p.perIntervalStartRedlinePercent
    const end = p.perIntervalRedlinePercent
    expect(start[0]).toBe(0)
    // The rest refills some, never all, of what the interval before spent.
    expect(start[1]).toBeGreaterThan(0)
    expect(start[1]).toBeLessThan(end[0])
    expect(start[2]).toBeLessThan(end[1])
  })

  it('equals the previous end when there is no rest', () => {
    const p = predictForFit(wk([dur(240, 0), dur(240, 0)]), fitA)
    expect(p.perIntervalStartRedlinePercent[1]).toBeCloseTo(p.perIntervalRedlinePercent[0], 6)
  })
})

describe('a lock below the starting level', () => {
  it('holds the starting level at critical power instead of recovering', () => {
    const hard: WorkoutInterval = { ...dur(600, 120), lockedWbalPercent: 40 }
    // Asks to end with 70% of the reserve left, though it starts with less.
    const low: WorkoutInterval = { ...dur(300, 0), lockedWbalPercent: 70 }
    const p = predictForFit(wk([hard, low]), fitA)
    const start = p.perIntervalStartRedlinePercent[1]
    expect(start).toBeGreaterThan(30)
    expect(p.perIntervalRedlinePercent[1]).toBeCloseTo(start, 0)
    expect(powerFromSplit(p.perIntervalSplitsSeconds[1])).toBeCloseTo(fitA.cpWatts, -1)
  })

  it('leaves a reachable lock alone', () => {
    const a: WorkoutInterval = { ...dur(600, 120), lockedWbalPercent: 40 }
    const b: WorkoutInterval = { ...dur(300, 0), lockedWbalPercent: 20 }
    const p = predictForFit(wk([a, b]), fitA)
    expect(p.perIntervalRedlinePercent[1]).toBeCloseTo(80, 0)
  })
})

describe('how much reserve an Anaerobic interval can use', () => {
  it('a long interval can use it all; a 20-second one cannot', () => {
    const long: WorkoutInterval = { ...dur(600, 120), lockedWbalPercent: 50 }
    const short: WorkoutInterval = { ...dur(20, 0), lockedWbalPercent: 50 }
    expect(intervalLimits(wk([long]), fitA)[0].maxRedline).toBeCloseTo(100, 0)
    const c = intervalLimits(wk([short]), fitA)[0].maxRedline
    expect(c).toBeGreaterThan(1)
    expect(c).toBeLessThan(60)
    // Asking for more than the ceiling ends at the ceiling.
    const p = predictForFit(wk([{ ...short, lockedWbalPercent: 0 }]), fitA)
    expect(p.perIntervalRedlinePercent[0]).toBeCloseTo(c, 6)
  })

  it('covers every interval, respects the workout max, and gives the fastest split', () => {
    const w = wk([{ ...dur(600, 60), band: 'UT2' }, { ...dur(600, 0), lockedWbalPercent: 50 }], 70)
    const c = intervalLimits(w, fitA)
    expect(c).toHaveLength(2)
    expect(c[1].maxRedline).toBeLessThanOrEqual(70)
    // The fastest split for the UT2 interval is far faster than its target.
    expect(c[0].fastestSplit).toBeLessThan(predictForFit(w, fitA).perIntervalSplitsSeconds[0] - 10)
    // A 20-second piece can be rowed faster than a 10-minute one.
    const short = intervalLimits(wk([dur(20, 0)]), fitA)[0].fastestSplit
    const long = intervalLimits(wk([dur(600, 0)]), fitA)[0].fastestSplit
    expect(short).toBeLessThan(long - 10)
  })
})

describe('a lock set higher than a short interval can reach', () => {
  it('does not mislead the pacing of the interval after it', () => {
    // 1 minute asked to use everything (it cannot), then 10 minutes asked to
    // end below where it starts, which should hold at critical power.
    const short: WorkoutInterval = { ...dur(60, 120), lockedWbalPercent: 0 }
    const hold: WorkoutInterval = { ...dur(600, 120), lockedWbalPercent: 80 }
    const p = predictForFit(wk([short, hold, dur(600, 0)]), fitA)
    expect(p.perIntervalRedlinePercent[0]).toBeLessThan(70)
    expect(p.perIntervalRedlinePercent[1]).toBeCloseTo(p.perIntervalStartRedlinePercent[1], 0)
    expect(powerFromSplit(p.perIntervalSplitsSeconds[1])).toBeCloseTo(fitA.cpWatts, -1)
    // The 10-minute interval can still use the whole reserve.
    expect(intervalLimits(wk([short, hold, dur(600, 0)]), fitA)[1].maxRedline).toBeGreaterThan(99)
  })
})

describe('short-rest intervals', () => {
  const session = (n: number, on: number, off: number) =>
    wk(Array.from({ length: n }, () => dur(on, off)))
  // Average power from the first stroke to the end of the last interval.
  const meanPower = (w: ReturnType<typeof wk>, p: ReturnType<typeof predictForFit>, fit: typeof fitA) => {
    let joules = 0
    let seconds = 0
    w.intervals.forEach((iv, i) => {
      const work = iv.work.kind === 'duration' ? iv.work.seconds : 0
      joules += powerFromSplit(p.perIntervalSplitsSeconds[i]) * work
      seconds += work
      if (i < w.intervals.length - 1 && iv.rest.kind === 'duration') {
        joules += restPowerForFit(fit) * iv.rest.seconds
        seconds += iv.rest.seconds
      }
    })
    return { mean: joules / seconds, seconds }
  }

  it('puts 20 × 40″/20″ within a few seconds of 2K split for every tier', () => {
    for (const tier of ['world-class', 'competitive', 'recreational'] as const) {
      for (const twoK of [360, 420, 480]) {
        const fit = fitProfile({ twoKSeconds: twoK, tier })
        const p = predictForFit(session(20, 40, 20), fit)
        expect(Math.abs(p.avgSplitSeconds - twoK / 4)).toBeLessThan(4.5)
      }
    }
  })

  it('never averages more over a session than the best continuous effort of that length', () => {
    for (const alpha of [0, 0.5, 1]) {
      const fit = fitProfile({ twoKSeconds: 360, tier: 'custom', customRecoveryAlpha: alpha })
      for (const w of [session(20, 40, 20), session(20, 60, 60), session(10, 100, 60), session(8, 30, 30)]) {
        const { mean, seconds } = meanPower(w, predictForFit(w, fit), fit)
        expect(mean).toBeLessThanOrEqual((fit.cpWatts + fit.wPrimeJoules / seconds) * 1.001)
      }
    }
  })

  it('leaves a session alone when it is already inside the limit', () => {
    const p = predictForFit(session(4, 600, 120), fitA)
    expect(p.peakRedlinePercent).toBeCloseTo(100, 0)
  })
})
