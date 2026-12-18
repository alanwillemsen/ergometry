import type { Workout } from './workouts'

// Time left in a workout in progress, for the rowing display's timeline.
//
// Everything on the clock is known exactly: timed work and rests. Only work
// set by distance depends on how fast it is rowed, and that is estimated:
//   The interval being rowed   the meters left, at this interval's average
//                              pace so far (once there is half a minute of
//                              it; before that, as for later intervals).
//   Later intervals            their target split, scaled by how the rower
//                              has gone against target so far in the session.
// A rower holding 2 s under target is assumed to keep doing so. The scaling
// is clamped, so a few paddling strokes cannot swing the estimate.

export interface EtaStroke {
  elapsedSeconds: number
  distanceMeters: number
  intervalIndex: number
}

export interface EtaInput {
  workout: Workout
  // Target split per interval, seconds per 500 m.
  targetSplits: ReadonlyArray<number>
  intervalIdx: number
  isResting: boolean
  // Seconds since this interval's work began. Null when not known (the
  // display was opened part-way through it).
  sinceIntervalStart: number | null
  // Seconds since the current rest began. Null when not resting or not known.
  sinceRestStart: number | null
  strokes: ReadonlyArray<EtaStroke>
}

export interface Eta {
  remainingSeconds: number
  // False when everything left is on the clock, so the figure is exact.
  estimated: boolean
  // Seconds from now until each later interval starts, in order.
  upcomingStarts: number[]
}

// Actual pace is believed only this far from target.
const MIN_RATIO = 0.85
const MAX_RATIO = 1.25
// Work needed before actual pace is used at all: per interval, and in total.
const MIN_INTERVAL_SECONDS = 20
const MIN_SESSION_SECONDS = 60
const MIN_CURRENT_SECONDS = 30

const clampRatio = (r: number) => Math.max(MIN_RATIO, Math.min(MAX_RATIO, r))

// Time and distance covered by the strokes recorded in each interval. Taken
// as last minus first, so it does not matter whether the monitor counts from
// the start of the interval or of the workout.
function spans(strokes: ReadonlyArray<EtaStroke>): Map<number, { seconds: number; meters: number }> {
  const ends = new Map<number, { first: EtaStroke; last: EtaStroke }>()
  for (const s of strokes) {
    const e = ends.get(s.intervalIndex)
    if (e) e.last = s
    else ends.set(s.intervalIndex, { first: s, last: s })
  }
  const out = new Map<number, { seconds: number; meters: number }>()
  for (const [i, { first, last }] of ends) {
    out.set(i, {
      seconds: Math.max(0, last.elapsedSeconds - first.elapsedSeconds),
      meters: Math.max(0, last.distanceMeters - first.distanceMeters),
    })
  }
  return out
}

export function estimateRemaining(input: EtaInput): Eta | null {
  const { workout, targetSplits, intervalIdx, isResting, sinceIntervalStart, sinceRestStart } = input
  const ivs = workout.intervals
  const cur = ivs[intervalIdx]
  if (!cur) return null
  const target = (i: number) => targetSplits[i]
  const usable = (s: number | undefined) => s !== undefined && isFinite(s) && s > 0
  // The rest after the last interval is never programmed.
  const restOf = (i: number) => {
    const r = ivs[i].rest
    return i < ivs.length - 1 && r.kind === 'duration' ? r.seconds : 0
  }

  const done = spans(input.strokes)
  // Session so far against target: time taken over time the targets allow.
  let actual = 0
  let planned = 0
  for (const [i, span] of done) {
    if (!usable(target(i)) || span.seconds < MIN_INTERVAL_SECONDS || span.meters <= 0) continue
    actual += span.seconds
    planned += (span.meters * target(i)) / 500
  }
  const ratio = actual >= MIN_SESSION_SECONDS && planned > 0 ? clampRatio(actual / planned) : 1

  let estimated = false
  let remaining = 0

  // What is left of the interval in progress.
  if (isResting) {
    const rest = restOf(intervalIdx)
    remaining += Math.max(0, rest - (sinceRestStart ?? 0))
  } else if (cur.work.kind === 'duration') {
    if (sinceIntervalStart === null) return null
    remaining += Math.max(0, cur.work.seconds - sinceIntervalStart) + restOf(intervalIdx)
  } else {
    if (!usable(target(intervalIdx))) return null
    const span = done.get(intervalIdx) ?? { seconds: 0, meters: 0 }
    const own =
      span.seconds >= MIN_CURRENT_SECONDS && span.meters > 0
        ? clampRatio((500 * span.seconds) / span.meters / target(intervalIdx))
        : ratio
    const metersLeft = Math.max(0, cur.work.meters - span.meters)
    remaining += (metersLeft * target(intervalIdx) * own) / 500 + restOf(intervalIdx)
    estimated = metersLeft > 0
  }

  const upcomingStarts: number[] = []
  for (let i = intervalIdx + 1; i < ivs.length; i++) {
    upcomingStarts.push(remaining)
    const work = ivs[i].work
    if (work.kind === 'duration') remaining += work.seconds
    else {
      if (!usable(target(i))) return null
      remaining += (work.meters * target(i) * ratio) / 500
      estimated = true
    }
    remaining += restOf(i)
  }

  return { remainingSeconds: remaining, estimated, upcomingStarts }
}

// ── When the current interval and rest began ────────────────────────────────
// The monitor reports session time and the interval number, not when each
// interval started, so that is noted as the reports arrive.

export interface TimingReport {
  elapsedSeconds: number
  intervalIndex: number
  isResting: boolean
}

export interface Timing {
  idx: number
  // Session time at which interval `idx` began. Not `known` when the display
  // was opened part-way through it with nothing to date it by.
  startAt: number
  known: boolean
  // Session time each interval began, where seen.
  starts: Array<number | undefined>
  // The rest in progress. `at` is null for one already running at the start.
  rest: { idx: number; at: number | null } | null
  lastElapsed: number
}

/** Timing from the first report. `strokeSeconds` is how far into the current
 *  interval its latest stroke was, when there is one: mid-work, that dates
 *  the interval's start. */
export function startTiming(r: TimingReport | null, strokeSeconds?: number): Timing {
  const elapsed = r?.elapsedSeconds ?? 0
  const idx = r?.intervalIndex ?? 0
  const resting = r?.isResting ?? false
  const startAt =
    elapsed < 1 ? elapsed : !resting && strokeSeconds !== undefined ? elapsed - strokeSeconds : null
  const starts: Array<number | undefined> = []
  if (startAt !== null) starts[idx] = startAt
  return {
    idx,
    startAt: startAt ?? elapsed,
    known: startAt !== null,
    starts,
    rest: resting ? { idx, at: null } : null,
    lastElapsed: elapsed,
  }
}

export function advanceTiming(prev: Timing, r: TimingReport): Timing {
  // The clock going backwards means the monitor started a new workout.
  if (r.elapsedSeconds < prev.lastElapsed - 1) return startTiming(r)
  const next: Timing = { ...prev, lastElapsed: r.elapsedSeconds }
  if (r.intervalIndex !== prev.idx) {
    next.idx = r.intervalIndex
    next.startAt = r.elapsedSeconds
    next.known = true
    next.starts = prev.starts.slice()
    next.starts[r.intervalIndex] = r.elapsedSeconds
  }
  if (!r.isResting) next.rest = null
  else if (prev.rest?.idx !== r.intervalIndex) next.rest = { idx: r.intervalIndex, at: r.elapsedSeconds }
  return next
}
