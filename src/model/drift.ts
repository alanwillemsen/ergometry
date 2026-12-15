// Cardiac drift: heart rate rising during a steady piece while the split
// stays the same. Two readings of the same idea:
//
//   liveDrift  during the row, current heart rate against the rower's own
//              heart rate earlier in the same session.
//   rowDrift   after the row, second half against first half.
//
// Both read a "session": consecutive intervals in the same zone separated
// only by short rests. Long steady rows are commonly broken every 30 minutes
// or so to stand up; 3 x 30 minutes with a short rest is one 90-minute
// session, not three pieces. Time is counted in work seconds, rests removed.
//
// Neither needs a max heart rate. The percentage cutoffs are coaching
// heuristics, not validated thresholds.

/** One heart-rate reading. `t` is work seconds since the session began. */
export interface HrSample {
  t: number
  hr: number
  /** True just after a rest, while heart rate is still climbing back. */
  unsettled?: boolean
}

// Heart rate takes a few minutes to settle after the start, so the opening
// minutes are left out of every comparison.
export const DRIFT_SETTLE_SECONDS = 300
// After a rest inside a session, heart rate has dropped and needs a shorter
// time to climb back; those strokes are left out too.
export const DRIFT_RESETTLE_SECONDS = 120
// A rest longer than this ends the session: the rower has recovered too much
// for the next interval to be compared with the last.
export const SESSION_MAX_REST_SECONDS = 300
// Live baseline: the rower's average heart rate over minutes 5 to 10.
export const DRIFT_BASELINE_END_SECONDS = 600
// Live reading: average over the latest 90 s, not a single sample.
export const DRIFT_WINDOW_SECONDS = 90
// Percent rise over the baseline heart rate that triggers the live warning.
export const DRIFT_WARN_PCT = 5

export type LiveDrift =
  | { state: 'no-hr' }
  | { state: 'settling'; hr: number }
  | {
      state: 'ok' | 'warn'
      hr: number
      baseline: number
      /** Current minus baseline, in beats per minute. */
      deltaBeats: number
      /** Rise as a percent of the baseline heart rate. */
      pct: number
    }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

export function liveDrift(samples: HrSample[]): LiveDrift {
  const valid = samples.filter((s) => s.hr > 0)
  if (valid.length === 0) return { state: 'no-hr' }
  const last = valid[valid.length - 1]
  const now = last.t
  // The displayed rate never mixes strokes from either side of a rest: the
  // re-settle time is longer than the window, so matching the latest
  // stroke's flag keeps the window inside the current interval.
  const recent = valid
    .filter((s) => s.t > now - DRIFT_WINDOW_SECONDS && !!s.unsettled === !!last.unsettled)
    .map((s) => s.hr)
  const hr = mean(recent)
  const base = valid
    .filter((s) => !s.unsettled && s.t >= DRIFT_SETTLE_SECONDS && s.t < DRIFT_BASELINE_END_SECONDS)
    .map((s) => s.hr)
  if (last.unsettled || now < DRIFT_BASELINE_END_SECONDS || base.length < 2) {
    return { state: 'settling', hr }
  }
  const baseline = mean(base)
  const deltaBeats = hr - baseline
  const pct = (deltaBeats / baseline) * 100
  return { state: pct > DRIFT_WARN_PCT ? 'warn' : 'ok', hr, baseline, deltaBeats, pct }
}

// ── After the row ───────────────────────────────────────────────────────────

/** One stroke of a session. */
export interface PieceStroke {
  /** Work seconds since the session began, rests removed. */
  t: number
  /** Work metres at this stroke; only differences are used. */
  meters: number
  /** Heart rate in beats per minute, 0 when no strap was reporting. */
  hr: number
  /** True just after a rest, while heart rate is still climbing back. */
  unsettled?: boolean
}

// A session only says something about drift when it is long, steady and has
// heart rate throughout.
export const ROW_DRIFT_MIN_SECONDS = 40 * 60
export const ROW_DRIFT_MAX_PACE_CHANGE = 0.02
export const ROW_DRIFT_MIN_HR_COVERAGE = 0.9
// Percent rise of second-half over first-half heart rate.
export const ROW_DRIFT_STEADY_PCT = 3.5
export const ROW_DRIFT_HIGH_PCT = 5

export type RowDrift =
  | { qualifies: false; reason: 'too-short' | 'no-hr' | 'unsteady' }
  | {
      qualifies: true
      firstHalfHr: number
      secondHalfHr: number
      /** Second-half rise as a percent of first-half heart rate. */
      driftPct: number
      verdict: 'steady' | 'borderline' | 'high'
    }

export function rowDrift(strokes: PieceStroke[]): RowDrift {
  if (strokes.length < 4) return { qualifies: false, reason: 'too-short' }
  const end = strokes[strokes.length - 1].t
  if (end < ROW_DRIFT_MIN_SECONDS) return { qualifies: false, reason: 'too-short' }

  const settled = strokes.filter((s) => s.t >= DRIFT_SETTLE_SECONDS && !s.unsettled)
  const withHr = settled.filter((s) => s.hr > 0)
  if (withHr.length < settled.length * ROW_DRIFT_MIN_HR_COVERAGE) {
    return { qualifies: false, reason: 'no-hr' }
  }

  const mid = (DRIFT_SETTLE_SECONDS + end) / 2
  const first = settled.filter((s) => s.t < mid)
  const second = settled.filter((s) => s.t >= mid)
  if (first.length < 2 || second.length < 2) return { qualifies: false, reason: 'too-short' }

  // Seconds per metre over each half; the split must not have moved much.
  const pace = (xs: PieceStroke[]) =>
    (xs[xs.length - 1].t - xs[0].t) / (xs[xs.length - 1].meters - xs[0].meters)
  const p1 = pace(first)
  const p2 = pace(second)
  if (!isFinite(p1) || !isFinite(p2) || Math.abs(p2 - p1) / p1 > ROW_DRIFT_MAX_PACE_CHANGE) {
    return { qualifies: false, reason: 'unsteady' }
  }

  const firstHalfHr = mean(first.filter((s) => s.hr > 0).map((s) => s.hr))
  const secondHalfHr = mean(second.filter((s) => s.hr > 0).map((s) => s.hr))
  const driftPct = ((secondHalfHr - firstHalfHr) / firstHalfHr) * 100
  const verdict =
    driftPct < ROW_DRIFT_STEADY_PCT ? 'steady' : driftPct <= ROW_DRIFT_HIGH_PCT ? 'borderline' : 'high'
  return { qualifies: true, firstHalfHr, secondHalfHr, driftPct, verdict }
}

// Groups a workout's intervals into sessions: runs of consecutive intervals
// in the same UT2 or UT1 zone whose rests are short. Returns the interval
// indices of each session; intervals outside those zones are in none.
export function driftSessions(
  intervals: ReadonlyArray<{
    band?: string
    rest: { kind: string; seconds?: number }
  }>,
): number[][] {
  const out: number[][] = []
  let open: number[] | null = null
  intervals.forEach((iv, i) => {
    const zone = iv.band === 'UT2' || iv.band === 'UT1'
    if (!zone) {
      open = null
      return
    }
    if (open && intervals[i - 1].band === iv.band) open.push(i)
    else out.push((open = [i]))
    const shortRest =
      iv.rest.kind === 'none' ||
      (iv.rest.kind === 'duration' && (iv.rest.seconds ?? 0) <= SESSION_MAX_REST_SECONDS)
    if (!shortRest) open = null
  })
  return out
}

// The recorded strokes of one session on a single clock of work time. Stroke
// times from the PM5 restart at each interval, so each interval is shifted by
// the work time and metres of the session's intervals before it.
export function sessionStrokes(
  strokes: ReadonlyArray<{
    intervalIndex: number
    elapsedSeconds: number
    distanceMeters: number
    heartRate: number
  }>,
  session: ReadonlyArray<number>,
): PieceStroke[] {
  const out: PieceStroke[] = []
  let tOffset = 0
  let mOffset = 0
  session.forEach((idx, n) => {
    const own = strokes.filter((s) => s.intervalIndex === idx)
    if (own.length === 0) return
    const m0 = own[0].distanceMeters
    for (const s of own) {
      out.push({
        t: tOffset + s.elapsedSeconds,
        meters: mOffset + (s.distanceMeters - m0),
        hr: s.heartRate,
        unsettled: n > 0 && s.elapsedSeconds < DRIFT_RESETTLE_SECONDS,
      })
    }
    const last = own[own.length - 1]
    tOffset += last.elapsedSeconds
    mOffset += last.distanceMeters - m0
  })
  return out
}

// The drift reading for a finished workout: its longest session.
export function workoutDrift(
  strokes: Parameters<typeof sessionStrokes>[0],
  intervals: Parameters<typeof driftSessions>[0],
): RowDrift {
  let best: PieceStroke[] = []
  for (const session of driftSessions(intervals)) {
    const s = sessionStrokes(strokes, session)
    if (s.length && (!best.length || s[s.length - 1].t > best[best.length - 1].t)) best = s
  }
  return rowDrift(best)
}

export function rowDriftMessage(d: RowDrift): string | null {
  if (!d.qualifies) return null
  const from = Math.round(d.firstHalfHr)
  const to = Math.round(d.secondHalfHr)
  const nums =
    to > from
      ? `Heart rate rose ${to - from} bpm (${from} to ${to}) at a steady split.`
      : `Heart rate stayed level (${from} to ${to} bpm) at a steady split.`
  // Dehydration and heat raise heart rate exactly as a too-fast pace does, so
  // a single row cannot tell them apart; say so wherever the verdict is a caution.
  const heat = 'A warm room or not drinking gives the same result.'
  switch (d.verdict) {
    case 'steady':
      return `${nums} Steady: this pace is likely below your LT1 (the top of UT2).`
    case 'borderline':
      return `${nums} Borderline: this pace is close to your LT1 (the top of UT2). ${heat}`
    case 'high':
      return `${nums} High: this pace was probably above your LT1 (the top of UT2) today. ${heat}`
  }
}
