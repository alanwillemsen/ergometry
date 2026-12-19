import type { Workout } from '../../model/workouts'
import type { PM5Telemetry, PM5SplitRecord, PM5StrokeRecord, PM5WorkoutSummary } from '../pm5'
import type {
  Concept2HeartRate,
  Concept2IntervalRecord,
  Concept2ResultPayload,
  Concept2StrokeRecord,
  Concept2WorkoutType,
} from './types'

// 'yyyy-mm-dd hh:mm:ss' in local time — Concept2 Logbook expects a naive
// datetime string and treats it as the user's local time.
function formatLocalDateTime(d: Date): string {
  const pad = (n: number) => n.toString().padStart(2, '0')
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

// True iff every interval has the same work value AND the same rest value.
// "FixedTime/DistanceInterval" in Concept2's vocabulary requires uniform
// intervals; anything that varies across reps is VariableInterval.
function intervalsAreUniform(workout: Workout): boolean {
  const { intervals } = workout
  if (intervals.length <= 1) return true
  const first = intervals[0]
  return intervals.every(iv => {
    if (iv.work.kind !== first.work.kind) return false
    if (first.work.kind === 'distance' && iv.work.kind === 'distance' &&
        iv.work.meters !== first.work.meters) return false
    if (first.work.kind === 'duration' && iv.work.kind === 'duration' &&
        iv.work.seconds !== first.work.seconds) return false
    if (iv.rest.kind !== first.rest.kind) return false
    if (first.rest.kind === 'duration' && iv.rest.kind === 'duration' &&
        iv.rest.seconds !== first.rest.seconds) return false
    return true
  })
}

// Maps the app's workout shape to Concept2's workout_type string. The server
// accepts more values (Calorie/WattMinute variants) — we don't emit those.
//
// "rest.kind === 'duration' && seconds > 0" is the check for *actual* rest:
// our builder sometimes stores 'duration' with seconds=0 for "no rest", and
// that's functionally identical to 'none'.
function workoutTypeFor(workout: Workout): Concept2WorkoutType {
  const { intervals } = workout
  if (intervals.length === 0) return 'JustRow'
  const hasActualRest = intervals.some(iv =>
    iv.rest.kind === 'duration' && iv.rest.seconds > 0,
  )
  const allDistance = intervals.every(iv => iv.work.kind === 'distance')
  const allDuration = intervals.every(iv => iv.work.kind === 'duration')

  if (!hasActualRest) {
    if (allDistance) return 'FixedDistanceSplits'
    if (allDuration) return 'FixedTimeSplits'
    return 'VariableInterval'
  }
  if (!intervalsAreUniform(workout)) return 'VariableInterval'
  if (allDistance) return 'FixedDistanceInterval'
  if (allDuration) return 'FixedTimeInterval'
  return 'VariableInterval'
}

export interface BuildUploadArgs {
  workout: Workout
  telemetry: PM5Telemetry
  weightClass: 'H' | 'L'
  // Optional richer telemetry — when present, the upload includes the per-
  // stroke timeline and per-interval breakdown so the Logbook can render the
  // pace graph and intervals table (ErgData-parity view).
  strokes?: PM5StrokeRecord[]
  splits?: PM5SplitRecord[]
  // The PM5's own end-of-workout figures (0x0039 / 0x003A), when they arrived.
  summary?: PM5WorkoutSummary | null
  completedAt?: Date
}

// PM5 stroke → Concept2 stroke_data entry. SPM comes from the stroke's
// drive+recovery period. Pace comes from the time and distance covered since
// the previous stroke of the same interval: drive+recovery time over the
// per-stroke distance reads about 6% fast against the PM5's own interval pace.
// Pace is in tenths of a second per 500m, distance in tenths of a metre.
//
// The first record of an interval is usually a part stroke: about a second
// and 3 m, which reads as 60 to 70 spm at a slow pace and put a spike at the
// start of the Logbook graph. It takes its rate and pace from the stroke
// after it instead.
function strokeToPayload(s: PM5StrokeRecord, i: number, all: PM5StrokeRecord[]): Concept2StrokeRecord {
  const prev = i > 0 && all[i - 1].intervalIndex === s.intervalIndex ? all[i - 1] : null
  const next = i + 1 < all.length && all[i + 1].intervalIndex === s.intervalIndex ? all[i + 1] : null
  const rated = !prev && next ? next : s
  const periodSec = rated.driveTimeSec + rated.recoveryTimeSec
  const spm  = periodSec > 0 ? Math.round(60 / periodSec) : 0
  const from = prev ?? (next ? s : null)
  const to   = prev ? s : next
  const dt = from && to ? to.elapsedSeconds - from.elapsedSeconds : periodSec
  const dd = from && to ? to.distanceMeters - from.distanceMeters : s.strokeDistanceMeters
  const paceTenths = dt > 0 && dd > 0 ? Math.round((dt * 500 / dd) * 10) : 0
  return {
    t:   Math.max(0, Math.round(s.elapsedSeconds * 10)),
    d:   Math.max(0, Math.round(s.distanceMeters * 10)),
    p:   Math.max(0, paceTenths),
    spm: Math.max(0, spm),
    hr:  Math.max(0, Math.round(s.heartRate)),
  }
}

// Average rate of an interval from the strokes captured in it: the fallback
// when the PM5's own interval average (0x0038) did not arrive. It reads a
// little low, since strokes the capture drops are not counted.
// Strokes carry the intervalIndex we assigned when capturing them (bumped on
// each per-interval reset in the stroke characteristic).
function computeSpm(
  strokes: PM5StrokeRecord[],
  intervalIdx: number,
  splitTimeSec: number,
): number {
  if (splitTimeSec <= 0) return 0
  const count = strokes.filter(s => s.intervalIndex === intervalIdx).length
  return Math.round((count / splitTimeSec) * 60)
}

// A whole number above zero, or nothing: the Logbook rejects decimals, and a
// zero from the PM5 means "not measured", which is better left out.
function positive(n: number | undefined): number | undefined {
  if (n === undefined || !isFinite(n)) return undefined
  const r = Math.round(n)
  return r > 0 ? r : undefined
}

// Heart rates the PM5 did not measure come as 0 or 255.
function bpm(n: number | undefined): number | undefined {
  const r = positive(n)
  return r !== undefined && r < 255 ? r : undefined
}

// Drops the keys with no value; nothing at all when none are left.
function heartRate(hr: Concept2HeartRate): Concept2HeartRate | undefined {
  const out: Concept2HeartRate = {}
  for (const [k, v] of Object.entries(hr) as [keyof Concept2HeartRate, number | undefined][]) {
    if (v !== undefined) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function splitToInterval(
  s: PM5SplitRecord,
  strokeRate: number,
  type: 'time' | 'distance',
): Concept2IntervalRecord {
  const out: Concept2IntervalRecord = {
    type,
    distance:    Math.max(0, Math.round(s.splitDistanceMeters)),
    time:        Math.max(0, Math.round(s.splitTimeSec * 10)),
    stroke_rate: Math.max(0, Math.round(strokeRate)),
    rest_time:   Math.max(0, Math.round(s.splitRestTimeSec * 10)),
  }
  if (s.splitRestDistanceMeters > 0) {
    out.rest_distance = Math.round(s.splitRestDistanceMeters)
  }
  const calories = positive(s.calories)
  if (calories !== undefined) out.calories_total = calories
  const hr = heartRate({ average: bpm(s.workHeartRate), rest: bpm(s.restHeartRate) })
  if (hr) out.heart_rate = hr
  return out
}

// Concept2's /users/me may return weight_class as a code ('H'/'L') or a long
// form ('heavyweight'/'lightweight'). Returns null when neither matches so the
// caller can surface a clear "set this on your Logbook profile" error instead
// of guessing.
export function normalizeWeightClass(raw: string | undefined | null): 'H' | 'L' | null {
  if (!raw) return null
  const s = raw.trim().toLowerCase()
  if (s === 'h' || s === 'heavyweight') return 'H'
  if (s === 'l' || s === 'lightweight') return 'L'
  return null
}

export function buildUploadPayload({
  workout,
  telemetry,
  weightClass,
  strokes,
  splits,
  summary,
  completedAt = new Date(),
}: BuildUploadArgs): Concept2ResultPayload {
  // Prefer summing per-split totals when split data is available: the PM5's
  // elapsed counter includes pre-workout setup and any post-workout rowing,
  // which inflates the displayed time vs. what the user actually programmed
  // (e.g. a planned 20+20+30s workout was showing as 1:27 instead of 1:10).
  // Sum-of-splits exactly captures the structured workout and matches what
  // ErgData uploads.
  //
  // Top-level time/distance are *work only* — rest is carried separately on
  // each interval's rest_time/rest_distance. Including rest here causes the
  // Logbook to dilute the displayed average pace (time ÷ distance) with the
  // rest periods.
  const haveSplits = !!splits && splits.length > 0
  const totalTimeSec = haveSplits
    ? splits!.reduce((acc, s) => acc + s.splitTimeSec, 0)
    : telemetry.elapsedSeconds
  const totalDistanceM = haveSplits
    ? splits!.reduce((acc, s) => acc + s.splitDistanceMeters, 0)
    : telemetry.elapsedMeters

  const timeTenths = Math.max(0, Math.round(totalTimeSec * 10))
  const distanceM  = Math.max(0, Math.round(totalDistanceM))

  const payload: Concept2ResultPayload = {
    type: 'rower',
    date: formatLocalDateTime(completedAt),
    distance: distanceM,
    time: timeTenths,
    weight_class: weightClass,
    workout_type: workoutTypeFor(workout),
  }

  const name = workout.name?.trim()
  if (name) payload.comments = name

  // Stroke rate per interval: the PM5's own average when it sent one, else
  // counted from the captured strokes.
  const rates = (splits ?? []).map((s, i) =>
    positive(s.avgStrokeRate) ??
    (strokes && strokes.length > 0 ? computeSpm(strokes, i, s.splitTimeSec) : 0))

  if (splits && splits.length > 0) {
    const lastKind = workout.intervals[workout.intervals.length - 1]?.work.kind
    payload.workout = {
      intervals: splits.map((s, i) => {
        const kind = workout.intervals[i]?.work.kind ?? lastKind
        return splitToInterval(s, rates[i], kind === 'distance' ? 'distance' : 'time')
      }),
    }
    const restTime = splits.reduce((acc, s) => acc + s.splitRestTimeSec, 0)
    const restDistance = splits.reduce((acc, s) => acc + s.splitRestDistanceMeters, 0)
    if (restTime > 0) payload.rest_time = Math.round(restTime * 10)
    if (restDistance > 0) payload.rest_distance = Math.round(restDistance)
  }

  // Whole-workout figures. The PM5's end-of-workout summary wins; without it
  // they are put together from the intervals and strokes.
  const weighted = (value: (s: PM5SplitRecord, i: number) => number | undefined) => {
    let sum = 0, time = 0
    ;(splits ?? []).forEach((s, i) => {
      const v = value(s, i)
      if (v === undefined || s.splitTimeSec <= 0) return
      sum += v * s.splitTimeSec
      time += s.splitTimeSec
    })
    return time > 0 ? sum / time : undefined
  }
  const strokeRate = positive(summary?.avgStrokeRate) ?? positive(weighted((_, i) => positive(rates[i])))
  if (strokeRate !== undefined) payload.stroke_rate = strokeRate

  const splitCalories = (splits ?? []).reduce((acc, s) => acc + (positive(s.calories) ?? 0), 0)
  const calories = positive(summary?.totalCalories) ?? positive(splitCalories)
  if (calories !== undefined) payload.calories_total = calories

  const drag = positive(summary?.avgDragFactor) ?? positive(weighted(s => positive(s.avgDragFactor)))
  if (drag !== undefined) payload.drag_factor = drag

  const beats = (strokes ?? []).map(s => bpm(s.heartRate)).filter((b): b is number => b !== undefined)
  const hr = heartRate({
    average: bpm(summary?.avgHeartRate) ??
      bpm(beats.length > 0 ? beats.reduce((a, b) => a + b, 0) / beats.length : undefined),
    min: bpm(summary?.minHeartRate) ?? (beats.length > 0 ? Math.min(...beats) : undefined),
    max: bpm(summary?.maxHeartRate) ?? (beats.length > 0 ? Math.max(...beats) : undefined),
    ending: bpm(summary?.endingHeartRate) ?? beats[beats.length - 1],
    recovery: bpm(summary?.recoveryHeartRate),
  })
  if (hr) payload.heart_rate = hr

  if (strokes && strokes.length > 0) {
    // The PM5 numbers its strokes; the capture can drop a few, so its number
    // wins when it is the larger. The count of captured records covers
    // firmware that leaves the field empty.
    const counted = strokes.reduce((m, s) => Math.max(m, s.strokeCount), 0)
    payload.stroke_count = Math.max(counted, strokes.length)
  }

  if (strokes && strokes.length > 0) {
    payload.stroke_data = strokes.map(strokeToPayload)
  }
  return payload
}
