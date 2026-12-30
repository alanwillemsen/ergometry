export type Rep =
  | { kind: 'distance'; meters: number }
  | { kind: 'duration'; seconds: number }

// The PM5 only supports time-based or no rest; distance-based rest isn't a
// real option on the hardware.
export type Rest =
  | { kind: 'duration'; seconds: number }
  | { kind: 'none' }

// Traditional rowing training bands, ordered from lightest to hardest.
// Each band pins the work-power directly from the athlete's fitted profile
// (see bandPower in pacing.ts) rather than being solved from a W' target.
// "Auto" is a virtual selection in the UI (absence of any target — the solver
// picks one shared effort level so the workout peaks at its max Redline) and
// is not represented in the Band union.
export type Band = 'UT2' | 'UT1' | 'AT'
export const BANDS: Band[] = ['UT2', 'UT1', 'AT']

// The two zones above threshold. Unlike a band these are not a fixed power:
// the interval is paced as Best effort, but no faster than the zone's target
// (the middle of TR, or 2K power for AN). A short interval sits on the
// target; one too long to hold it is eased to what the workout allows.
export type ZoneCap = 'TR' | 'AN'

export interface WorkoutInterval {
  work: Rep
  rest: Rest
  // 0–100. When set, the solver fixes W' after this interval's work phase
  // at this percentage of W'_max. Previous intervals are paced to hit that
  // target; subsequent intervals start from the resulting (post-rest) state.
  lockedWbalPercent?: number
  // When set, pin this interval's work-power to the band's target (derived
  // from the fitted profile). Band overrides lockedWbalPercent.
  band?: Band
  // With a band: the piece is rowed at this percent of the band's target
  // power (95 → a little under, 105 → a little over). Unset means 100.
  bandPercent?: number
  // Best effort, capped at this zone's target power (see ZoneCap). Ignored
  // when a band or a pinned pace is set.
  zoneCap?: ZoneCap
  // Pinned sub-threshold pace as a percent of CP (e.g. 92 → 0.92·CP). Set
  // when the user types a split at or below AT pace. Profile-relative, so
  // the split rescales with the athlete.
  cpPercent?: number
  // Pinned above-threshold pace: percent of the way from CP to this
  // interval's solo all-out power (the power that would empty a full reserve
  // in exactly this interval). 100 = all-out from fresh; values above 100 are
  // kept (and are infeasible for everyone). Set when the user types a split
  // faster than AT pace.
  effortPercent?: number
  // Prescribed stroke rate (strokes per minute), a single value when
  // min === max. A constraint for the rower, not a model input: the predicted
  // split does not depend on it. With the split it fixes the work per stroke.
  rate?: { min: number; max: number }
  // Optional free-form coaching note for this interval (e.g. "sr22-24, neg
  // split rep 1"). Display-only — predictor and PM5 programming ignore it.
  // The rowing display scans this string for a stroke-rate pattern via
  // extractSpmRange so the live SPM colour-codes against the target.
  notes?: string
}

/** What a workout is called in the editor until it is given a name. */
export const NEW_WORKOUT_NAME = 'New workout'
/** What a workout built with no name is called. */
export const UNNAMED_WORKOUT_NAME = 'Custom workout'

// Pull a stroke-rate target out of a free-form notes string. Recognised
// shapes, in priority order:
//   1.  sr22  /  sr22-24  /  r22  /  rate 22-24     (explicit prefix)
//   2.  22 spm  /  22-24 spm                        (explicit suffix)
//   3.  22-24                                       (bare hyphenated range)
// Numbers outside the plausible SPM band [14, 50] are rejected so things
// like "5x1k" don't masquerade as a rate. Returns null when no pattern
// matches.
export function extractSpmRange(notes: string | undefined): { min: number; max: number } | null {
  const text = notes ?? ''
  if (!text) return null
  const tryMatch = (re: RegExp): { min: number; max: number } | null => {
    const m = text.match(re)
    if (!m) return null
    const lo = Number(m[1])
    const hi = m[2] ? Number(m[2]) : lo
    if (!isFinite(lo) || !isFinite(hi)) return null
    if (lo < 14 || lo > 50 || hi < 14 || hi > 50) return null
    if (lo > hi) return null
    return { min: lo, max: hi }
  }
  return (
    tryMatch(/\b(?:sr|r(?:ate)?)\s*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\b/i) ??
    tryMatch(/\b(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*spm\b/i) ??
    tryMatch(/\b(\d{1,2})\s*[-–]\s*(\d{1,2})\b/)
  )
}

// Parse a rate field: "20", "18-20", "sr20", "r20", "20 spm". Null when empty or not
// a plausible stroke rate.
export function parseRate(text: string | undefined): { min: number; max: number } | null {
  const t = (text ?? '').trim()
  if (!t) return null
  const m = t.match(/^(?:sr|r)?\s*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*(?:spm)?$/i)
  if (!m) return null
  const lo = Number(m[1])
  const hi = m[2] ? Number(m[2]) : lo
  if (lo < 14 || hi > 50 || lo > hi) return null
  return { min: lo, max: hi }
}

// The interval's stroke-rate target: the structured field when set, else a
// rate found in the notes (how rates were written before the field existed).
export function intervalRate(iv: {
  rate?: { min: number; max: number }
  notes?: string
}): { min: number; max: number } | null {
  return iv.rate ?? extractSpmRange(iv.notes)
}

export interface Workout {
  id: string
  name: string
  intervals: WorkoutInterval[]
  // Workout-level ceiling on Redline (0–100, default 100). Redline is the
  // share of W' spent: 0 = reserve untouched, 100 = empty (end of an all-out
  // race). Auto intervals are solved so the workout's peak lands on this.
  maxRedline?: number
}

/** Rest between the intervals, in seconds. The rest after the last interval
 *  is not part of the session and is left out. */
export function workoutRestSeconds(workout: Workout): number {
  return workout.intervals.reduce(
    (sum, iv, i) => sum + (iv.rest.kind === 'duration' && i < workout.intervals.length - 1 ? iv.rest.seconds : 0),
    0,
  )
}

// Time spent in one Redline band over the whole session, split into work and
// rest so the chart can show how much of the time was spent recovering.
export interface RedlineZone {
  label: string
  workSeconds: number
  restSeconds: number
}
export const REDLINE_ZONE_LABELS = ['0%', '1–25%', '25–50%', '50–75%', '75–100%', 'over 100%']

export interface WorkoutPrediction {
  avgSplitSeconds: number
  perIntervalSplitsSeconds: number[]
  totalWorkSeconds: number
  totalMeters: number
  finalWPrimeJoules: number
  perIntervalWbalPercent: number[]
  // Redline (100 − W'bal %) at the end of each interval's work phase. Not
  // clamped: above 100 means the typed pace is not physically achievable.
  perIntervalRedlinePercent: number[]
  // Redline at the start of each interval's work phase: 0 for the first,
  // then what the previous interval's rest leaves.
  perIntervalStartRedlinePercent: number[]
  // Highest Redline reached anywhere in the session.
  peakRedlinePercent: number
  // Parallel to REDLINE_ZONE_LABELS.
  redlineZones: RedlineZone[]
}
