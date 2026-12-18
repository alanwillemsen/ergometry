import { describe, it, expect } from 'vitest'
import { advanceTiming, estimateRemaining, startTiming, type EtaStroke } from './eta'
import type { Workout, WorkoutInterval } from './workouts'

const timed = (seconds: number, rest = 0): WorkoutInterval => ({
  work: { kind: 'duration', seconds },
  rest: rest > 0 ? { kind: 'duration', seconds: rest } : { kind: 'none' },
})
const dist = (meters: number, rest = 0): WorkoutInterval => ({
  work: { kind: 'distance', meters },
  rest: rest > 0 ? { kind: 'duration', seconds: rest } : { kind: 'none' },
})
const wk = (...intervals: WorkoutInterval[]): Workout => ({ id: 't', name: 't', intervals })

// One stroke every 2.5 s at a steady split, counted from the interval start.
function row(intervalIndex: number, seconds: number, split: number): EtaStroke[] {
  const out: EtaStroke[] = []
  for (let t = 2.5; t <= seconds; t += 2.5) {
    out.push({ intervalIndex, elapsedSeconds: t, distanceMeters: (500 * t) / split })
  }
  return out
}

describe('estimateRemaining', () => {
  it('is exact for timed work, and skips the rest after the last interval', () => {
    const eta = estimateRemaining({
      workout: wk(timed(300, 60), timed(300, 60)),
      targetSplits: [120, 120],
      intervalIdx: 0,
      isResting: false,
      sinceIntervalStart: 100,
      sinceRestStart: null,
      strokes: [],
    })!
    expect(eta.remainingSeconds).toBe(200 + 60 + 300)
    expect(eta.estimated).toBe(false)
    expect(eta.upcomingStarts).toEqual([260])
  })

  it('counts down a rest', () => {
    const eta = estimateRemaining({
      workout: wk(timed(300, 60), timed(300)),
      targetSplits: [120, 120],
      intervalIdx: 0,
      isResting: true,
      sinceIntervalStart: 320,
      sinceRestStart: 20,
      strokes: [],
    })!
    expect(eta.remainingSeconds).toBe(40 + 300)
  })

  it('uses the target split before there is any rowing to go on', () => {
    const eta = estimateRemaining({
      workout: wk(dist(2000)),
      targetSplits: [120],
      intervalIdx: 0,
      isResting: false,
      sinceIntervalStart: 0,
      sinceRestStart: null,
      strokes: [],
    })!
    expect(eta.remainingSeconds).toBeCloseTo(480, 6)
    expect(eta.estimated).toBe(true)
  })

  it('uses the pace actually rowed for the rest of a distance piece', () => {
    // 2 minutes at 1:55 against a 2:00 target.
    const strokes = row(0, 120, 115)
    const rowed = strokes[strokes.length - 1].distanceMeters - strokes[0].distanceMeters
    const eta = estimateRemaining({
      workout: wk(dist(2000)),
      targetSplits: [120],
      intervalIdx: 0,
      isResting: false,
      sinceIntervalStart: 120,
      sinceRestStart: null,
      strokes,
    })!
    expect(eta.remainingSeconds).toBeCloseTo(((2000 - rowed) * 115) / 500, 3)
  })

  it('carries the session pace against target into later distance intervals', () => {
    // First 1000 m rowed 5% slower than target; now resting before the second.
    const eta = estimateRemaining({
      workout: wk(dist(1000, 120), dist(1000)),
      targetSplits: [100, 100],
      intervalIdx: 0,
      isResting: true,
      sinceIntervalStart: null,
      sinceRestStart: 0,
      strokes: row(0, 210, 105),
    })!
    expect(eta.remainingSeconds).toBeCloseTo(120 + 210, 3)
  })

  it('does not let a wild pace swing the estimate', () => {
    // Paddling at 4:00 against a 2:00 target: believed only up to 25% slow.
    const strokes = row(0, 120, 240)
    const rowed = strokes[strokes.length - 1].distanceMeters - strokes[0].distanceMeters
    const eta = estimateRemaining({
      workout: wk(dist(2000)),
      targetSplits: [120],
      intervalIdx: 0,
      isResting: false,
      sinceIntervalStart: 120,
      sinceRestStart: null,
      strokes,
    })!
    expect(eta.remainingSeconds).toBeCloseTo(((2000 - rowed) * 150) / 500, 3)
  })

  it('gives no estimate without a usable target for distance work', () => {
    expect(
      estimateRemaining({
        workout: wk(timed(300), dist(1000)),
        targetSplits: [120, NaN],
        intervalIdx: 0,
        isResting: false,
        sinceIntervalStart: 10,
        sinceRestStart: null,
        strokes: [],
      }),
    ).toBeNull()
  })
})

describe('interval timing', () => {
  const r = (elapsedSeconds: number, intervalIndex: number, isResting = false) => ({
    elapsedSeconds, intervalIndex, isResting,
  })

  it('notes when each interval and rest begins', () => {
    let t = startTiming(r(0, 0))
    t = advanceTiming(t, r(100, 0))
    t = advanceTiming(t, r(300, 0, true))
    expect(t.rest).toEqual({ idx: 0, at: 300 })
    t = advanceTiming(t, r(360, 1))
    expect(t.rest).toBeNull()
    expect(t.startAt).toBe(360)
    expect(t.starts).toEqual([0, 360])
  })

  it('dates an interval joined mid-work from its latest stroke', () => {
    const t = startTiming(r(500, 1), 80)
    expect(t.known).toBe(true)
    expect(t.startAt).toBe(420)
  })

  it('does not guess when joined mid-rest', () => {
    const t = startTiming(r(500, 1, true))
    expect(t.known).toBe(false)
    expect(t.rest).toEqual({ idx: 1, at: null })
  })

  it('starts over when the monitor clock goes back', () => {
    let t = startTiming(r(0, 0))
    t = advanceTiming(t, r(400, 0))
    t = advanceTiming(t, r(0.5, 0))
    expect(t.startAt).toBe(0.5)
    expect(t.starts).toEqual([0.5])
  })
})
