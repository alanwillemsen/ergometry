import { powerFromSplit } from '../../model/pacing'
import type { LoggedResult, PowerSample, ResultDetail } from '../../model/review'
import { getResultStrokes, listResults } from './client'

// Reading results back out of the Logbook, and reducing each one to stretches
// of steady power for the training review.

/** A split or an interval as the Logbook returns it. Times are tenths of a second. */
export interface Concept2Piece {
  distance?: number
  time?: number
}

/** The parts of a Logbook result the review reads. */
export interface Concept2Result {
  id: number
  /** 'yyyy-mm-dd hh:mm:ss', in the rower's local time. */
  date: string
  distance: number
  /** Tenths of a second. */
  time: number
  type: string
  workout_type?: string
  stroke_data?: boolean
  /** Average strokes per minute. */
  stroke_rate?: number | null
  drag_factor?: number | null
  comments?: string | null
  workout?: {
    splits?: Concept2Piece[]
    intervals?: Concept2Piece[]
  }
}

/** One stroke: t in tenths of a second, p in tenths of a second per 500 m. */
export interface Concept2Stroke {
  t: number
  d: number
  p: number
  spm?: number
  hr?: number
}

// The rowing profile's watts only describe rowing. BikeErg and SkiErg results
// are counted as training time but not placed in a zone.
const ROWING_MACHINES = new Set(['rower', 'dynamic', 'slides'])

export function isRowingMachine(type: string): boolean {
  return ROWING_MACHINES.has(type)
}

/** The Logbook's date string, read as local wall-clock time. */
export function parseLogbookDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(s)
  if (!m) return null
  const [y, mo, d, h, mi, sec] = m.slice(1).map((v) => (v === undefined ? 0 : Number(v)))
  return new Date(y, mo - 1, d, h, mi, sec)
}

export function formatLogbookDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

// A gap this long between strokes is a stop, not a stroke.
const MAX_STROKE_SECONDS = 10
// Stroke-to-stroke pace jumps about by several watts either side of the
// rower's real output, which would smear a steady row across two zones. Each
// stroke takes the average power of the 30 s around it, the usual window for
// reading power files.
const SMOOTH_HALF_WINDOW_SECONDS = 15

// Stroke paces are trusted for the shape of a row, not its level: the level
// comes from the distance the Logbook recorded. A row whose strokes disagree
// with its distance by more than this is not read from strokes at all.
const MAX_STROKE_CORRECTION = 0.15

/**
 * Stroke data as stretches of power, one per stroke.
 *
 * Time restarts at 0 for each interval, which is how the intervals are told
 * apart. `pieces`, when it has one entry per interval, gives each interval's
 * work time and distance: strokes logged after the work time (paddling in the
 * rest) are dropped.
 *
 * The strokes' speeds are then scaled so the distance they add up to is the
 * distance actually rowed, interval by interval where that is known and over
 * the whole row (`totalMeters`) otherwise. Some uploads carry stroke paces
 * that run a steady few percent fast (this app's own did until December
 * 2026, by about 6%), which is a whole zone. Distance only builds while the
 * flywheel turns, so stops do not upset the comparison. Returns nothing when
 * the strokes are too far from the recorded distance to be believed.
 */
export function strokeSamples(
  strokes: ReadonlyArray<Concept2Stroke>,
  pieces?: ReadonlyArray<Concept2Piece>,
  totalMeters?: number,
): PowerSample[] {
  const segments: Concept2Stroke[][] = []
  for (const s of strokes) {
    const seg = segments[segments.length - 1]
    if (!seg || s.t < seg[seg.length - 1].t) segments.push([s])
    else seg.push(s)
  }
  const matched = pieces && pieces.length === segments.length ? pieces : undefined

  // Each kept stroke: when it ended, how long it took, its speed in m/s.
  const kept = segments.map((seg, si) => {
    const limit = Number(matched?.[si]?.time)
    const out: Array<{ t: number; seconds: number; speed: number }> = []
    let prevT = 0
    for (const s of seg) {
      const seconds = (s.t - prevT) / 10
      prevT = s.t
      if (limit > 0 && s.t > limit + 10) continue
      if (!(seconds > 0) || seconds > MAX_STROKE_SECONDS || !(s.p > 0)) continue
      out.push({ t: s.t / 10, seconds, speed: 500 / (s.p / 10) })
    }
    return out
  })
  const implied = kept.map((seg) => seg.reduce((sum, k) => sum + k.speed * k.seconds, 0))

  // Speed corrections, one per segment.
  let scale: number[]
  if (matched && matched.every((p) => Number(p.distance) > 0)) {
    scale = implied.map((m, si) => (m > 0 ? Number(matched[si].distance) / m : 1))
  } else if (totalMeters && totalMeters > 0) {
    const all = implied.reduce((sum, m) => sum + m, 0)
    scale = implied.map(() => (all > 0 ? totalMeters / all : 1))
  } else {
    scale = implied.map(() => 1)
  }
  if (scale.some((f) => Math.abs(f - 1) > MAX_STROKE_CORRECTION)) return []

  const out: PowerSample[] = []
  kept.forEach((seg, si) => {
    const watts = seg.map((k) => powerFromSplit(500 / (k.speed * scale[si])))
    let lo = 0
    let hi = 0
    let joules = 0
    let time = 0
    seg.forEach((k) => {
      while (hi < seg.length && seg[hi].t <= k.t + SMOOTH_HALF_WINDOW_SECONDS) {
        joules += watts[hi] * seg[hi].seconds
        time += seg[hi].seconds
        hi++
      }
      while (seg[lo].t < k.t - SMOOTH_HALF_WINDOW_SECONDS) {
        joules -= watts[lo] * seg[lo].seconds
        time -= seg[lo].seconds
        lo++
      }
      out.push({ seconds: k.seconds, watts: joules / time })
    })
  })
  return out
}

function pieceSample(p: Concept2Piece): PowerSample | null {
  const meters = Number(p.distance)
  const seconds = Number(p.time) / 10
  if (!(meters > 0) || !(seconds > 0)) return null
  return { seconds, watts: powerFromSplit(seconds / (meters / 500)) }
}

function piecesOf(result: Concept2Result): Concept2Piece[] {
  const w = result.workout
  if (Array.isArray(w?.intervals) && w.intervals.length > 0) return w.intervals
  if (Array.isArray(w?.splits) && w.splits.length > 0) return w.splits
  return []
}

/**
 * A Logbook result as the review reads it. Power comes from the finest data
 * the result has: strokes, else its splits or intervals, else its average pace.
 */
export function toLoggedResult(
  result: Concept2Result,
  strokes?: ReadonlyArray<Concept2Stroke> | null,
): LoggedResult | null {
  const date = parseLogbookDate(String(result.date ?? ''))
  const seconds = Number(result.time) / 10
  if (!date || !(seconds > 0)) return null
  const meters = Number(result.distance) > 0 ? Number(result.distance) : 0
  const base = {
    id: result.id,
    date,
    machine: String(result.type ?? ''),
    seconds,
    meters,
    comments: result.comments ?? undefined,
    ...(Number(result.stroke_rate) > 0 ? { strokeRate: Number(result.stroke_rate) } : {}),
    ...(Number(result.drag_factor) > 0 ? { dragFactor: Number(result.drag_factor) } : {}),
  }
  if (!isRowingMachine(base.machine)) return { ...base, samples: null, detail: 'average' }

  const pieces = piecesOf(result)
  let samples: PowerSample[] = []
  let detail: ResultDetail = 'strokes'
  if (strokes && strokes.length > 0) {
    const intervals = result.workout?.intervals
    samples = strokeSamples(strokes, Array.isArray(intervals) ? intervals : undefined, meters)
  }
  // Stroke data that covers under half the row, or disagrees with its distance,
  // is not trusted to stand for it.
  if (samples.reduce((sum, s) => sum + s.seconds, 0) < 0.5 * seconds) {
    samples = pieces.map(pieceSample).filter((s): s is PowerSample => s !== null)
    detail = 'pieces'
  }
  if (samples.length === 0) {
    const whole = pieceSample({ distance: meters, time: result.time })
    samples = whole ? [whole] : []
    detail = 'average'
  }
  return { ...base, samples, detail }
}

/**
 * Every result logged from `from` to `to`, with stroke data where the Logbook
 * has it. `onProgress` is called as results are read.
 */
export async function loadLoggedResults(
  from: Date,
  to: Date,
  onProgress?: (done: number, total: number) => void,
): Promise<LoggedResult[]> {
  const raw = await listResults(formatLogbookDate(from), formatLogbookDate(to))
  const out: Array<LoggedResult | null> = new Array(raw.length).fill(null)
  let done = 0
  let next = 0
  onProgress?.(0, raw.length)
  // A few at a time: the API has no stated rate limit, but asks not to be abused.
  const worker = async () => {
    while (next < raw.length) {
      const i = next++
      const r = raw[i]
      let strokes: Concept2Stroke[] | null = null
      if (r.stroke_data && isRowingMachine(String(r.type))) {
        // A result whose strokes cannot be read still counts, from its splits.
        strokes = await getResultStrokes(r.id).catch(() => null)
      }
      out[i] = toLoggedResult(r, strokes)
      onProgress?.(++done, raw.length)
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return out.filter((r): r is LoggedResult => r !== null)
}
