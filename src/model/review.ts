import { TRAINING_ZONES, trainingZoneOf, type FittedProfile, type TrainingZone } from './pacing'

// ── Training review ─────────────────────────────────────────────────────────
// Looks back over the last four weeks of logged training and sets it against
// the current profile's zones. Everything here is pure: the logbook fetch
// reduces each result to stretches of steady power, and the profile is applied
// afterwards, so changing the profile re-reads the same month.

export type ZoneSeconds = Record<TrainingZone, number>

/** A stretch of work at one power. */
export interface PowerSample {
  seconds: number
  watts: number
}

/** How finely a result's power is known. */
export type ResultDetail = 'strokes' | 'pieces' | 'average'

/** One logbook result, reduced to what the review needs. */
export interface LoggedResult {
  id: number
  /** The local wall-clock time the logbook files the result under. */
  date: Date
  machine: string
  /** Work time, rests excluded. */
  seconds: number
  meters: number
  /** Null when the rowing profile does not apply (BikeErg, SkiErg, …). */
  samples: PowerSample[] | null
  detail: ResultDetail
  comments?: string
  /** Average strokes per minute, where the logbook has it. */
  strokeRate?: number
  /** Average drag factor, where the logbook has it. */
  dragFactor?: number
}

// The review covers four calendar weeks, Monday to Sunday: this week so far
// and the three before it, so the calendar's rows are whole weeks. That is the
// default; the rower can load earlier weeks, four at a time, and review any run
// of days on the calendar (one block, or a whole ten-week cycle).
export const REVIEW_WEEKS = 4
export const REVIEW_DAYS = REVIEW_WEEKS * 7

// Results logged within this long of each other are one training session: a
// warm-up, the main set and a cool-down are often three logbook entries.
export const SAME_SESSION_GAP_HOURS = 3

// What makes a session hard. Both are conventions, shown to the rower:
//   high       at least 3 minutes above the AT zone (TR or AN)
//   threshold  at least 10 minutes in AT or above
// Small enough that 8 × 500 m or a 2K counts, large enough that a steady row
// with a few hard strokes, or a sprint finish, does not.
export const HIGH_MIN_SECONDS = 180
export const THRESHOLD_MIN_SECONDS = 600

// Time for the heart's autonomic control to return to baseline: up to 24 h
// after low-intensity work, 24–48 h after threshold work, at least 48 h after
// high-intensity work (Stanley, Peake & Buchheit 2013, Sports Med 43:1259).
// A marker of recovery, not proof that the next session would have gone badly.
export const RECOVERY_HOURS = { threshold: 24, high: 48 } as const
// Sessions are timed by when they were logged, and "the same time two days
// later" should pass, so a gap has to fall this far short before it is flagged.
export const RECOVERY_SLACK_HOURS = 4

// Seiler 2010 (IJSPP 5:276): athletes training daily typically do two, at
// most three, hard sessions a week.
export const MAX_HARD_PER_7_DAYS = 3

// ── Target time in zone, by training block ──────────────────────────────────
// Block periodization (Issurin's accumulation, transmutation, realization)
// names the blocks and what each is for; it does not fix a split of time
// between five zones. These percentages are a coaching convention chosen by
// the app's author for a university winter season, not a published standard.
// Each row adds up to 100% of rowing time.
// 'realization1k' is the taper before a 1000 m race or test (masters). A 1K
// is three to four minutes and more anaerobic than a 2K, so its taper swaps
// most of the TR share for AN. It is a block a plan can name; the Review tab
// compares logged rowing with the three core blocks only.
export type TrainingPhase = 'accumulation' | 'transmutation' | 'realization' | 'realization1k'
export const TRAINING_PHASES: TrainingPhase[] = ['accumulation', 'transmutation', 'realization', 'realization1k']
export const CORE_PHASES: TrainingPhase[] = ['accumulation', 'transmutation', 'realization']

export const PHASE_TARGETS: Record<TrainingPhase, Record<TrainingZone, number>> = {
  accumulation: { UT2: 75, UT1: 15, AT: 7, TR: 2, AN: 1 },
  transmutation: { UT2: 60, UT1: 15, AT: 15, TR: 7, AN: 3 },
  realization: { UT2: 65, UT1: 10, AT: 10, TR: 8, AN: 7 },
  realization1k: { UT2: 67, UT1: 12, AT: 8, TR: 3, AN: 10 },
}

export const PHASE_LABEL: Record<TrainingPhase, string> = {
  accumulation: 'Accumulation',
  transmutation: 'Transmutation',
  realization: 'Realization',
  realization1k: 'Realization (1K)',
}

// ── Volume by training block ────────────────────────────────────────────────
// A block's weekly rowing time, as a percentage of the plan's biggest week,
// which the plan guide is given. Block periodization says volume falls from accumulation to
// transmutation without putting a number on it, so 85% is a convention. The
// taper has evidence: Bosquet et al.'s meta-analysis (2007, Med Sci Sports
// Exerc 39:1358) found the largest gains from two weeks with volume cut by 41
// to 60% and intensity and frequency left alone. 45% of the full week is 53%
// of the transmutation week before it, a cut of 47%.
export const PHASE_VOLUMES: Record<TrainingPhase, number> = {
  accumulation: 100,
  transmutation: 85,
  realization: 45,
  realization1k: 45,
}
export const PHASE_VOLUME_MIN = 10
export const PHASE_VOLUME_MAX = 100

/** What each block is, for the explanation shown when its name is tapped. */
export const PHASE_ABOUT: Record<TrainingPhase, { length: string; aim: string }> = {
  accumulation: {
    length: 'The first block, 2 to 6 weeks',
    aim: 'Build the aerobic base and strength with volume: mostly long, easy rowing, and little hard work.',
  },
  transmutation: {
    length: 'The second block, 2 to 4 weeks',
    aim: 'Turn that base into race fitness: less volume, and more work at threshold and around 2K pace.',
  },
  realization: {
    length: 'The third block, 1 to 2 weeks',
    aim: 'Taper: much less volume and a little fast work, so you arrive fresh for a test or race.',
  },
  realization1k: {
    length: 'The third block before a 1000 m race or test, 1 to 2 weeks',
    aim: 'Taper for a 1K, the masters race distance: much less volume, and fast work that is shorter and quicker than before a 2K.',
  },
}

export type PhaseTargets = Record<TrainingPhase, Record<TrainingZone, number>>

/** Why a block's target cannot be used, or null when it can. */
export function phaseTargetError(target: Readonly<Record<TrainingZone, number>>): string | null {
  const values = TRAINING_ZONES.map((z) => target[z])
  if (!values.every((v) => Number.isFinite(v) && v >= 0)) return 'Each zone needs a percentage of 0 or more.'
  const total = values.reduce((sum, v) => sum + v, 0)
  if (Math.abs(total - 100) > 0.01) return `Adds up to ${Math.round(total * 10) / 10}%, not 100%.`
  return null
}

/**
 * The targets the review uses: the rower's own for each block where they are
 * usable, otherwise that block's default.
 */
export function resolvePhaseTargets(custom: unknown): PhaseTargets {
  const out = {} as PhaseTargets
  for (const p of TRAINING_PHASES) {
    const row = (custom as Partial<Record<TrainingPhase, unknown>> | null | undefined)?.[p]
    const ok =
      !!row && typeof row === 'object' && !phaseTargetError(row as Record<TrainingZone, number>)
    out[p] = ok
      ? (Object.fromEntries(TRAINING_ZONES.map((z) => [z, (row as Record<TrainingZone, number>)[z]])) as Record<TrainingZone, number>)
      : { ...PHASE_TARGETS[p] }
  }
  return out
}

export type PhaseVolumes = Record<TrainingPhase, number>

/**
 * Block targets a training plan sets for itself: for each block it names, the
 * zone mix and the volume. They belong to the plan, so that the coach who
 * writes it sets them once for everyone who follows it. A block left out, and
 * a row that cannot be used, take the starting values.
 */
export type PlanTargets = Partial<Record<TrainingPhase, Record<TrainingZone, number> & { volume?: number }>>

/** True when these targets come to the starting values, so a plan need not carry them. */
export function areStartingTargets(custom: PlanTargets | null | undefined): boolean {
  const targets = resolvePhaseTargets(custom)
  const volumes = resolvePhaseVolumes(custom)
  return TRAINING_PHASES.every((p) => volumes[p] === PHASE_VOLUMES[p] && TRAINING_ZONES.every((z) => targets[p][z] === PHASE_TARGETS[p][z]))
}

/** Why a block's volume cannot be used, or null when it can. */
export function phaseVolumeError(volume: number): string | null {
  return Number.isFinite(volume) && volume >= PHASE_VOLUME_MIN && volume <= PHASE_VOLUME_MAX
    ? null
    : `Volume needs a percentage from ${PHASE_VOLUME_MIN} to ${PHASE_VOLUME_MAX}.`
}

/**
 * The volumes the plan guide uses: the plan's own for each block where it is
 * usable, otherwise that block's default. `custom` is the plan's targets,
 * whose rows carry the volume beside the zones.
 */
export function resolvePhaseVolumes(custom: unknown): PhaseVolumes {
  const out = {} as PhaseVolumes
  for (const p of TRAINING_PHASES) {
    const row = (custom as Partial<Record<TrainingPhase, unknown>> | null | undefined)?.[p]
    const volume = row && typeof row === 'object' ? (row as { volume?: unknown }).volume : undefined
    out[p] = typeof volume === 'number' && !phaseVolumeError(volume) ? volume : PHASE_VOLUMES[p]
  }
  return out
}

export function isTrainingPhase(v: unknown): v is TrainingPhase {
  return TRAINING_PHASES.includes(v as TrainingPhase)
}

export type SessionKind = 'easy' | 'threshold' | 'high' | 'unzoned'

export interface ReviewedSession {
  results: LoggedResult[]
  date: Date
  seconds: number
  meters: number
  /** Null when none of the session's results could be zoned. */
  zoneSeconds: ZoneSeconds | null
  kind: SessionKind
  /** The coarsest detail among the zoned results. */
  detail: ResultDetail | null
}

export interface ReviewDay {
  date: Date
  sessions: ReviewedSession[]
  seconds: number
  /** The hardest kind of session that day, or null on a day off. */
  kind: SessionKind | null
}

export type ReviewFlag =
  | { kind: 'spacing'; first: ReviewedSession; second: ReviewedSession; gapHours: number; neededHours: number }
  | { kind: 'density'; count: number; from: Date; to: Date }
  | { kind: 'no-hard'; sessions: number }

export interface TrainingReview {
  from: Date
  /** The last day covered (today). */
  to: Date
  sessions: ReviewedSession[]
  days: ReviewDay[]
  /** Sessions with at least one zoned result. */
  zonedSessions: number
  hardSessions: number
  seconds: number
  meters: number
  zoneSeconds: ZoneSeconds
  zonedSeconds: number
  unzonedSeconds: number
  /** Shares of zoned time: below LT1, between the thresholds, above. */
  lowShare: number
  midShare: number
  highShare: number
  /** The most hard sessions in any 7 consecutive days. */
  maxHardIn7Days: number
  flags: ReviewFlag[]
}

const HOUR_MS = 3600_000

export function emptyZoneSeconds(): ZoneSeconds {
  return { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
}

export function zoneSecondsOf(samples: ReadonlyArray<PowerSample>, fit: FittedProfile): ZoneSeconds {
  const out = emptyZoneSeconds()
  for (const s of samples) {
    if (!(s.seconds > 0) || !(s.watts > 0)) continue
    out[trainingZoneOf(s.watts, fit)] += s.seconds
  }
  return out
}

export function sessionKind(z: ZoneSeconds): Exclude<SessionKind, 'unzoned'> {
  if (z.TR + z.AN >= HIGH_MIN_SECONDS) return 'high'
  if (z.AT + z.TR + z.AN >= THRESHOLD_MIN_SECONDS) return 'threshold'
  return 'easy'
}

export function isHard(s: ReviewedSession): boolean {
  return s.kind === 'threshold' || s.kind === 'high'
}

const DETAIL_ORDER: ResultDetail[] = ['average', 'pieces', 'strokes']

function buildSession(results: LoggedResult[], fit: FittedProfile): ReviewedSession {
  let zoneSeconds: ZoneSeconds | null = null
  let detail: ResultDetail | null = null
  for (const r of results) {
    if (!r.samples) continue
    const z = zoneSecondsOf(r.samples, fit)
    if (!zoneSeconds) zoneSeconds = emptyZoneSeconds()
    for (const zone of TRAINING_ZONES) zoneSeconds[zone] += z[zone]
    if (detail === null || DETAIL_ORDER.indexOf(r.detail) < DETAIL_ORDER.indexOf(detail)) detail = r.detail
  }
  return {
    results,
    date: results[0].date,
    seconds: results.reduce((sum, r) => sum + r.seconds, 0),
    meters: results.reduce((sum, r) => sum + r.meters, 0),
    zoneSeconds,
    kind: zoneSeconds ? sessionKind(zoneSeconds) : 'unzoned',
    detail,
  }
}

/** Results in time order, grouped into training sessions. */
export function groupSessions(results: ReadonlyArray<LoggedResult>, fit: FittedProfile): ReviewedSession[] {
  const sorted = [...results].sort((a, b) => a.date.getTime() - b.date.getTime())
  const groups: LoggedResult[][] = []
  for (const r of sorted) {
    const last = groups[groups.length - 1]
    const prev = last?.[last.length - 1]
    if (prev && r.date.getTime() - prev.date.getTime() < SAME_SESSION_GAP_HOURS * HOUR_MS) last.push(r)
    else groups.push([r])
  }
  return groups.map((g) => buildSession(g, fit))
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

/**
 * The first and last day a review made at `now` covers: a Monday, and today.
 * With `end`, the weeks are those up to the week `end` falls in instead (cut
 * off at today), which is how an earlier month is looked at on its own.
 */
export function reviewPeriod(now: Date, weeks: number = REVIEW_WEEKS, end?: Date): { from: Date; to: Date } {
  let to = startOfDay(now)
  if (end) {
    const e = startOfDay(end)
    const sunday = addDays(e, (7 - e.getDay()) % 7)
    if (sunday < to) to = sunday
  }
  const monday = addDays(to, -((to.getDay() + 6) % 7))
  return { from: addDays(monday, -(weeks - 1) * 7), to }
}

/**
 * What to show for one calendar month (`month` is 0 for January): the day to
 * end on, how many calendar weeks reach back to the week holding the 1st, and
 * the month's own first and last day, cut off at today.
 */
export function monthWindow(
  year: number,
  month: number,
  now: Date,
): { end: Date; weeks: number; first: Date; last: Date } {
  const today = startOfDay(now)
  const first = new Date(year, month, 1)
  const monthEnd = new Date(year, month + 1, 0)
  const last = monthEnd < today ? monthEnd : today
  const { to } = reviewPeriod(now, 1, last)
  const lastMonday = addDays(to, -((to.getDay() + 6) % 7))
  const firstMonday = addDays(first, -((first.getDay() + 6) % 7))
  const weeks = Math.round((lastMonday.getTime() - firstMonday.getTime()) / (7 * 24 * HOUR_MS)) + 1
  return { end: last, weeks, first, last }
}

// Whole days between two local dates. Rounded, so a daylight-saving change in
// between (a 23 or 25 hour day) does not shift the count.
function dayIndex(from: Date, d: Date): number {
  return Math.round((startOfDay(d).getTime() - from.getTime()) / (24 * HOUR_MS))
}

const KIND_RANK: Record<SessionKind, number> = { unzoned: 0, easy: 1, threshold: 2, high: 3 }

/**
 * The review for the `weeks` calendar weeks up to `now` (four unless said), or
 * for the days `only.from` to `only.to` (both included) when the rower has
 * picked a run of days.
 */
export function reviewTraining(
  results: ReadonlyArray<LoggedResult>,
  fit: FittedProfile,
  now: Date,
  { only, weeks, end }: { only?: { from: Date; to: Date }; weeks?: number; end?: Date } = {},
): TrainingReview {
  const { from, to } = only ? { from: startOfDay(only.from), to: startOfDay(only.to) } : reviewPeriod(now, weeks, end)
  const dayCount = dayIndex(from, to) + 1
  const inPeriod = results.filter((r) => {
    const i = dayIndex(from, r.date)
    return i >= 0 && i < dayCount
  })
  const sessions = groupSessions(inPeriod, fit)

  const days: ReviewDay[] = Array.from({ length: dayCount }, (_, i) => ({
    date: addDays(from, i),
    sessions: [],
    seconds: 0,
    kind: null,
  }))
  const zoneSeconds = emptyZoneSeconds()
  let seconds = 0
  let meters = 0
  let unzonedSeconds = 0
  let zonedSessions = 0
  for (const s of sessions) {
    const i = dayIndex(from, s.date)
    const day = days[i]
    day.sessions.push(s)
    day.seconds += s.seconds
    if (day.kind === null || KIND_RANK[s.kind] > KIND_RANK[day.kind]) day.kind = s.kind
    seconds += s.seconds
    meters += s.meters
    if (s.zoneSeconds) zonedSessions += 1
    // Time is split result by result, so a row followed by a BikeErg spin in
    // one session puts each part where it belongs.
    for (const r of s.results) {
      if (!r.samples) {
        unzonedSeconds += r.seconds
        continue
      }
      const z = zoneSecondsOf(r.samples, fit)
      for (const zone of TRAINING_ZONES) {
        zoneSeconds[zone] += z[zone]
      }
    }
  }

  const zonedSeconds = TRAINING_ZONES.reduce((sum, z) => sum + zoneSeconds[z], 0)
  const share = (v: number) => (zonedSeconds > 0 ? v / zonedSeconds : 0)

  const hard = sessions.filter(isHard)
  const flags: ReviewFlag[] = []

  // Too many hard sessions close together: the busiest 7 days.
  let maxHardIn7Days = 0
  let densest: { from: Date; to: Date } | null = null
  hard.forEach((s, i) => {
    const start = dayIndex(from, s.date)
    const inWindow = hard.slice(i).filter((h) => dayIndex(from, h.date) - start < 7)
    if (inWindow.length > maxHardIn7Days) {
      maxHardIn7Days = inWindow.length
      densest = { from: s.date, to: inWindow[inWindow.length - 1].date }
    }
  })
  if (maxHardIn7Days > MAX_HARD_PER_7_DAYS && densest) {
    flags.push({ kind: 'density', count: maxHardIn7Days, ...(densest as { from: Date; to: Date }) })
  }

  // A hard session begun before the last one had time to clear.
  for (let i = 1; i < hard.length; i++) {
    const first = hard[i - 1]
    const second = hard[i]
    const neededHours = RECOVERY_HOURS[first.kind as 'threshold' | 'high']
    const gapHours = (second.date.getTime() - first.date.getTime()) / HOUR_MS
    if (gapHours < neededHours - RECOVERY_SLACK_HOURS) {
      flags.push({ kind: 'spacing', first, second, gapHours, neededHours })
    }
  }

  // Two weeks or more of only easy rowing, for someone rowing at least twice a week.
  if (hard.length === 0 && dayCount >= 14 && zonedSessions >= (dayCount / 7) * 2) {
    flags.push({ kind: 'no-hard', sessions: zonedSessions })
  }

  return {
    from,
    to,
    sessions,
    days,
    zonedSessions,
    hardSessions: hard.length,
    seconds,
    meters,
    zoneSeconds,
    zonedSeconds,
    unzonedSeconds,
    lowShare: share(zoneSeconds.UT2),
    midShare: share(zoneSeconds.UT1 + zoneSeconds.AT),
    highShare: share(zoneSeconds.TR + zoneSeconds.AN),
    maxHardIn7Days,
    flags,
  }
}
