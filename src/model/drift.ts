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

// Heart rate is still warming up for a good while after the start, more so
// at an easy pace, so the opening of a session is left out of every
// comparison. 15 minutes is the warm-up the usual heart-rate drift test asks
// for before its hour of steady work. Five was too short: on a real 4 x 20
// min UT2 row heart rate was 108 over minutes 5 to 10, 117 by minute 20 and
// then held within a few beats for an hour, and the whole warm-up was being
// read as drift.
export const DRIFT_SETTLE_SECONDS = 900
// After a rest inside a session, heart rate has dropped and needs time to
// climb back; those strokes are left out too. On the same row it was still
// 2 to 4 bpm short of its level three minutes after a one-minute rest, and
// back within a beat or two by five.
export const DRIFT_RESETTLE_SECONDS = 300
// A rest longer than this ends the session: the rower has recovered too much
// for the next interval to be compared with the last.
export const SESSION_MAX_REST_SECONDS = 300
// Live baseline: the rower's average heart rate over minutes 15 to 20.
export const DRIFT_BASELINE_END_SECONDS = 1200
// Live reading: average over the latest 90 s, not a single sample.
export const DRIFT_WINDOW_SECONDS = 90
// Percent rise over the baseline heart rate that triggers the live warning.
export const DRIFT_WARN_PCT = 5
// The warning is for heart rate that is still climbing. Once it is above the
// baseline, a straight line is fitted to the last 20 minutes of settled
// readings; a slope under this percent of the baseline per 10 minutes counts
// as level. A fitted line, not one stretch against another: the difference
// of two 5-minute averages moved by a couple of beats whenever one of them
// sat next to a rest.
export const DRIFT_TREND_WINDOW_SECONDS = 1200
// The fit needs readings spread over at least this long to mean anything.
export const DRIFT_TREND_MIN_SPAN_SECONDS = 480
export const DRIFT_RISING_PCT = 1.5
// A real heart does not move this many beats inside 15 seconds at a steady
// split. Steps like that come from the sensor (wrist watches are prone to
// them when rowing) or from an irregular rhythm, and either way the readings
// around them cannot be used to judge drift.
export const HR_JUMP_BEATS = 10
export const HR_JUMP_WINDOW_SECONDS = 15
// How long after a jump the live reading stays unjudged: long enough for the
// trend window to be clear of it.
export const HR_JUMP_MEMORY_SECONDS = 1200
// After the row, this many jumps in a session rule out a drift verdict.
export const ROW_DRIFT_MAX_JUMPS = 2

export type LiveDrift =
  | { state: 'no-hr' }
  | { state: 'settling'; hr: number }
  /** Heart rate jumped in the last 20 minutes; drift is not judged. */
  | { state: 'erratic'; hr: number }
  | {
      /** `level`: above the baseline but no longer climbing. */
      state: 'ok' | 'level' | 'warn'
      hr: number
      baseline: number
      /** Current minus baseline, in beats per minute. */
      deltaBeats: number
      /** Rise as a percent of the baseline heart rate. */
      pct: number
    }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
// Least-squares slope of heart rate against time, in beats per second.
function slope(samples: ReadonlyArray<HrSample>): number {
  const t0 = mean(samples.map((s) => s.t))
  const h0 = mean(samples.map((s) => s.hr))
  let num = 0
  let den = 0
  for (const s of samples) {
    num += (s.t - t0) * (s.hr - h0)
    den += (s.t - t0) ** 2
  }
  return den > 0 ? num / den : 0
}
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

// Times (work seconds) at which heart rate stepped by HR_JUMP_BEATS or more
// between one 15-second stretch and the next. Medians, so a single stray
// reading is not a jump. Only settled readings count: heart rate does move
// that fast at the start and just after a rest.
export function hrJumps(samples: ReadonlyArray<HrSample>): number[] {
  const v = samples.filter((s) => s.hr > 0 && !s.unsettled && s.t >= DRIFT_SETTLE_SECONDS)
  const out: number[] = []
  let a = 0 // first sample of the earlier stretch
  let b = 0 // first sample of the later stretch
  for (let i = 0; i < v.length; i++) {
    const t = v[i].t
    while (v[a].t <= t - 2 * HR_JUMP_WINDOW_SECONDS) a++
    while (v[b].t <= t - HR_JUMP_WINDOW_SECONDS) b++
    if (b - a < 3 || i - b + 1 < 3) continue
    const before = median(v.slice(a, b).map((s) => s.hr))
    const after = median(v.slice(b, i + 1).map((s) => s.hr))
    if (Math.abs(after - before) < HR_JUMP_BEATS) continue
    // One step is seen by several consecutive strokes; count it once.
    if (out.length === 0 || t - out[out.length - 1] > 3 * HR_JUMP_WINDOW_SECONDS) out.push(t)
    else out[out.length - 1] = t
  }
  return out
}

// The warning has to have held this long before it is shown. A reading that
// sits on the 5% line crosses it back and forth, and a single stray reading
// right after a rest can cross it alone; neither is worth a warning.
export const DRIFT_WARN_HOLD_SECONDS = 120

export function liveDrift(samples: HrSample[]): LiveDrift {
  const valid = samples.filter((s) => s.hr > 0)
  const d = driftAt(valid)
  if (d.state !== 'warn') return d
  const now = valid[valid.length - 1].t
  for (let back = 30; back <= DRIFT_WARN_HOLD_SECONDS; back += 30) {
    if (driftAt(valid.filter((s) => s.t <= now - back)).state !== 'warn') return { ...d, state: 'level' }
  }
  return d
}

// The rower's settled heart rate: the average over minutes 15 to 20 of the
// session's work time. Null until the session is 20 minutes in.
export function driftBaseline(samples: ReadonlyArray<HrSample>): number | null {
  const valid = samples.filter((s) => s.hr > 0)
  if (valid.length === 0 || valid[valid.length - 1].t < DRIFT_BASELINE_END_SECONDS) return null
  const base = valid
    .filter((s) => !s.unsettled && s.t >= DRIFT_SETTLE_SECONDS && s.t < DRIFT_BASELINE_END_SECONDS)
    .map((s) => s.hr)
  return base.length < 2 ? null : mean(base)
}

// The reading from these samples alone, with no memory of earlier readings.
function driftAt(valid: HrSample[]): LiveDrift {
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
  const baseline = driftBaseline(valid)
  if (last.unsettled || baseline === null) return { state: 'settling', hr }
  const jumps = hrJumps(valid)
  if (jumps.length > 0 && now - jumps[jumps.length - 1] < HR_JUMP_MEMORY_SECONDS) {
    return { state: 'erratic', hr }
  }
  const deltaBeats = hr - baseline
  const pct = (deltaBeats / baseline) * 100
  if (pct <= DRIFT_WARN_PCT) return { state: 'ok', hr, baseline, deltaBeats, pct }
  // Above the baseline. Still climbing, or has it levelled off? Until there
  // is enough settled rowing to fit a line to, assume it is still climbing.
  const trend = valid.filter(
    (s) => !s.unsettled && s.t >= DRIFT_SETTLE_SECONDS && s.t > now - DRIFT_TREND_WINDOW_SECONDS,
  )
  const judged =
    trend.length >= 3 && trend[trend.length - 1].t - trend[0].t >= DRIFT_TREND_MIN_SPAN_SECONDS
  const rising = !judged || ((slope(trend) * 600) / baseline) * 100 > DRIFT_RISING_PCT
  return { state: rising ? 'warn' : 'level', hr, baseline, deltaBeats, pct }
}

// ── Heart-rate trace ────────────────────────────────────────────────────────
// The raw readings as a line for the fullscreen display, so the rower can
// judge drift, and spot a bad sensor, by eye. Nothing is smoothed: a dropout
// or a jump should look like one.

// A silence this long between readings breaks the line (a rest, or the
// sensor dropping out).
export const HR_TRACE_GAP_SECONDS = 15
// The vertical scale never spans fewer beats than this, so ordinary
// beat-to-beat wobble does not fill the height.
export const HR_TRACE_MIN_SPAN = 20
const HR_TRACE_PAD = 3

export interface HrTrace {
  /** Unbroken runs of readings; x is seconds, y is 0 (bottom) to 1 (top). */
  segments: Array<Array<{ x: number; y: number }>>
  /** Heart rate at the bottom and top edges. */
  lo: number
  hi: number
}

/**
 * `readings` in time order; hr 0 means no reading. The scale follows the 5th
 * to 95th percentile, so one wild reading pins to an edge instead of
 * flattening everything else. `include` (the drift baseline) is kept in view.
 */
export function hrTrace(
  readings: ReadonlyArray<{ t: number; hr: number }>,
  include?: number,
): HrTrace | null {
  const hrs = readings.filter((r) => r.hr > 0).map((r) => r.hr).sort((a, b) => a - b)
  if (hrs.length < 2) return null
  let lo = hrs[Math.floor(0.05 * (hrs.length - 1))]
  let hi = hrs[Math.ceil(0.95 * (hrs.length - 1))]
  if (include !== undefined) {
    lo = Math.min(lo, include)
    hi = Math.max(hi, include)
  }
  const short = HR_TRACE_MIN_SPAN - 2 * HR_TRACE_PAD - (hi - lo)
  if (short > 0) {
    lo -= short / 2
    hi += short / 2
  }
  lo -= HR_TRACE_PAD
  hi += HR_TRACE_PAD
  const segments: HrTrace['segments'] = []
  let run: HrTrace['segments'][number] | null = null
  let lastT = -Infinity
  for (const r of readings) {
    if (r.hr <= 0) {
      run = null
      continue
    }
    if (!run || r.t - lastT > HR_TRACE_GAP_SECONDS) {
      run = []
      segments.push(run)
    }
    run.push({ x: r.t, y: Math.min(1, Math.max(0, (r.hr - lo) / (hi - lo))) })
    lastT = r.t
  }
  return { segments, lo, hi }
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
  /** Heart rate stepped up or down within seconds; `jumps` is how often. */
  | { qualifies: false; reason: 'erratic-hr'; jumps: number }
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

  const jumps = hrJumps(strokes).length
  if (jumps >= ROW_DRIFT_MAX_JUMPS) return { qualifies: false, reason: 'erratic-hr', jumps }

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
  if (!d.qualifies) {
    return d.reason === 'erratic-hr'
      ? `Heart rate jumped ${HR_JUMP_BEATS} bpm or more within seconds ${d.jumps} times at a steady split, so drift was not judged. Jumps like that usually come from the sensor; a wrist watch is prone to them when rowing.`
      : null
  }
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
