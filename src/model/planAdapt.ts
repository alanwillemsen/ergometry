import { TRAINING_ZONES, type TrainingZone } from './pacing'
import { addDays, todayIso, type PlanSession, type PlanWeek, type SessionLoad, type TrainingPlan } from './plan'
import { MAX_HARD_PER_7_DAYS, RECOVERY_HOURS, sessionKind, type ReviewedSession } from './review'
import { formatShorthand, parseShorthand, readShorthand, sessionName, splitTitle, withTitle, workoutFromShorthand } from './shorthand'
import { STEPPED_SHAPES, steppedSession, varySteady, type SteadyVariation, type SteppedShape } from './planBuilder'

export { CASTLE_OVER_PERCENT, CASTLE_UNDER_PERCENT, STEPPED_MIN_METERS, STEPPED_MIN_SECONDS, STEPPED_SHAPES, steppedSession, type SteppedShape } from './planBuilder'
import type { WorkoutInterval } from './workouts'

// The plan as one rower lives it. The coach's plan says what was meant; what
// the rower actually rowed, and how they feel on the day, are allowed to bend
// it. Two things here: a session the rower has changed (a hard one swapped for
// an easy row, one rowed another way, or one they have rewritten themselves),
// which is their own call and is kept in their browser only, and a week of the
// plan set against the same week in the Logbook.

// ── Swapping a hard session ─────────────────────────────────────────────────

/** One session the rower has replaced. */
export interface Swap {
  /** What is rowed in that slot now. */
  text: string
  /** The other half of a move: the slot the hard session went to, or came from. */
  pair?: string
  /** On the slot a hard session left: the day it moved to. */
  movedTo?: string
  /** On the slot a hard session landed in: the day it came from. */
  movedFrom?: string
  /**
   * The rower's choice of what to row there, not a hard session traded in:
   * another way to row the session (see steadyOptions and steppedOptions), or
   * their own edit of it (see editSwap).
   */
  same?: boolean
}

/** The rower's swaps by swapKey. */
export type Swaps = Readonly<Record<string, Swap>>

/** A swap belongs to one session as written on one day, so an edited plan drops it. */
export const swapKey = (date: string, index: number, text: string) => `${date}|${index}|${text}`

/** True for a session a rower may want to trade in: threshold work or harder, tests left out. */
export function isHardSession(load: SessionLoad | null | undefined): boolean {
  return !!load && load.category !== 'Test' && sessionKind(load.zones) !== 'easy'
}

/**
 * The easy row offered in place of a hard session: steady UT2 for about the
 * time the hard one's work would have taken, between 30 and 60 minutes.
 */
export function easySwapText(workSeconds: number): string {
  const minutes = Math.max(30, Math.min(60, Math.round(workSeconds / 300) * 5))
  return `${minutes}' UT2 sr18-20`
}

/** The plan with the rower's swaps applied. Each swapped session remembers what it replaced. */
export function applySwaps(plan: TrainingPlan, swaps: Swaps): TrainingPlan {
  if (Object.keys(swaps).length === 0) return plan
  return {
    ...plan,
    days: plan.days.map((day) => {
      if (!day.sessions.some((s, i) => swaps[swapKey(day.date, i, s.text)])) return day
      return {
        ...day,
        sessions: day.sessions.map((s, i): PlanSession => {
          const swap = swaps[swapKey(day.date, i, s.text)]
          if (!swap) return s
          return {
            text: swap.text,
            workout: workoutFromShorthand(swap.text),
            swappedFrom: s.text,
            ...(swap.movedTo ? { movedTo: swap.movedTo } : {}),
            ...(swap.movedFrom ? { movedFrom: swap.movedFrom } : {}),
            ...(swap.same ? { sameWork: true } : {}),
          }
        }),
      }
    }),
  }
}

/** How many days ahead a swapped hard session may be moved. */
export const MOVE_WITHIN_DAYS = 3

type HardKind = 'threshold' | 'high'

/**
 * Where a hard session being swapped out can go instead of being dropped: the
 * nearest of the next few days that has an easy row to trade places with and
 * leaves the plan's recovery rules intact. Those are the Review tab's: 24
 * hours after threshold work and 48 after harder work before the next hard
 * session, and no more than three hard sessions in any seven days. Null when
 * no day qualifies.
 *
 * `plan` is the plan as the rower sees it, earlier swaps included.
 */
export function moveTarget(
  plan: TrainingPlan,
  date: string,
  index: number,
  loadOf: (s: PlanSession) => SessionLoad | null,
): { date: string; index: number } | null {
  const kindOf = (s: PlanSession): HardKind | 'easy' | null => {
    const load = s.workout ? loadOf(s) : null
    if (!load) return null
    const kind = sessionKind(load.zones)
    // A test is at least as demanding as the hardest training.
    return load.category === 'Test' ? 'high' : kind
  }
  const moving = plan.days.find((d) => d.date === date)?.sessions[index]
  const movingKind = moving ? kindOf(moving) : null
  if (movingKind !== 'threshold' && movingKind !== 'high') return null

  // Every other hard session, by day.
  const others: { date: string; kind: HardKind }[] = []
  for (const day of plan.days) {
    day.sessions.forEach((s, i) => {
      if (day.date === date && i === index) return
      const kind = kindOf(s)
      if (kind === 'threshold' || kind === 'high') others.push({ date: day.date, kind })
    })
  }
  const gapDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

  for (let n = 1; n <= MOVE_WITHIN_DAYS; n++) {
    const to = addDays(date, n)
    const day = plan.days.find((d) => d.date === to)
    if (!day) continue
    // The day must have an easy row to hand back, and nothing hard of its own.
    if (day.sessions.some((s) => { const k = kindOf(s); return k === 'threshold' || k === 'high' })) continue
    const slot = day.sessions.findIndex((s) => !s.swappedFrom && kindOf(s) === 'easy')
    if (slot < 0) continue
    const spaced = others.every((o) => {
      const gap = gapDays(o.date, to)
      if (gap === 0) return false
      return gap > 0 ? gap * 24 >= RECOVERY_HOURS[o.kind] : -gap * 24 >= RECOVERY_HOURS[movingKind]
    })
    if (!spaced) continue
    // No seven days holding the new day may end up with more than the limit.
    const days = [...others.map((o) => o.date), to]
    const crowded = days.some((start) => days.filter((d) => { const g = gapDays(start, d); return g >= 0 && g < 7 }).length > MAX_HARD_PER_7_DAYS)
    if (crowded) continue
    return { date: to, index: slot }
  }
  return null
}

/**
 * The swaps that take a hard session out of a day. Where a later day can take
 * it (see moveTarget), the two trade places, so the week keeps its work. If
 * none can, the session becomes an easy row and the hard work is dropped.
 */
export function swapOut(
  plan: TrainingPlan,
  date: string,
  index: number,
  loadOf: (s: PlanSession) => SessionLoad | null,
): Record<string, Swap> {
  const session = plan.days.find((d) => d.date === date)?.sessions[index]
  if (!session) return {}
  const from = swapKey(date, index, session.text)
  const target = moveTarget(plan, date, index, loadOf)
  if (!target) return { [from]: { text: easySwapText(loadOf(session)?.workSeconds ?? 0) } }
  const easy = plan.days.find((d) => d.date === target.date)!.sessions[target.index]
  const to = swapKey(target.date, target.index, easy.text)
  return {
    [from]: { text: easy.text, pair: to, movedTo: target.date },
    [to]: { text: session.text, pair: from, movedFrom: date },
  }
}

// ── Another way to row a steady session ─────────────────────────────────────
// A UT2 row can be rowed several ways without changing what it is for: plain,
// with the rate stepping, with drills, or set by distance (see varySteady in
// planBuilder), or as one of the rower's own saved UT2 workouts of about the
// same length. Which one is the rower's call on the day. Only sessions that
// are UT2 from start to finish are offered, and only UT2 is offered in their
// place, so the week's time in each zone stays what the coach planned.

export type SteadyKind = 'plain' | SteadyVariation | 'saved'

export interface SteadyOption {
  kind: SteadyKind
  text: string
  load: SessionLoad
}

/** A saved workout is offered when its work time is within this share of the session's. */
export const SAME_WORK_TOLERANCE = 0.1
/** A session shorter than this is not worth changing up. */
export const STEADY_OPTION_MIN_MINUTES = 20

/**
 * A session that is all UT2, written the plain way: its pieces and the rests
 * between them, at rate 18 to 20. A piece set by distance is given the
 * nearest five minutes at `secondsPer500`. Null when the session is anything
 * else, or its times are not whole minutes.
 */
export function plainSteady(intervals: ReadonlyArray<WorkoutInterval>, secondsPer500: number): string | null {
  const pieces: { minutes: number; rest: number }[] = []
  let run = 0
  let byDistance = false
  for (let i = 0; i < intervals.length; i++) {
    const iv = intervals[i]
    if (iv.band !== 'UT2') return null
    if (iv.work.kind === 'distance') {
      if (!(secondsPer500 > 0)) return null
      byDistance = true
      run += (iv.work.meters / 500) * secondsPer500
    } else run += iv.work.seconds
    if (iv.rest.kind === 'none' && i < intervals.length - 1) continue
    const minutes = byDistance ? Math.max(5, Math.round(run / 300) * 5) : run / 60
    const rest = iv.rest.kind === 'duration' ? iv.rest.seconds / 60 : 0
    if (!Number.isInteger(minutes) || !Number.isInteger(rest)) return null
    pieces.push({ minutes, rest })
    run = 0
    byDistance = false
  }
  if (pieces.reduce((sum, p) => sum + p.minutes, 0) < STEADY_OPTION_MIN_MINUTES) return null
  const sets: string[] = []
  for (let i = 0; i < pieces.length; ) {
    const { minutes, rest } = pieces[i]
    let count = 1
    while (pieces[i + count]?.minutes === minutes && pieces[i + count]?.rest === rest) count++
    sets.push(`${count > 1 ? `${count} x ` : ''}${minutes}'${rest > 0 ? ` / ${rest}'r` : ''} UT2 sr18-20`)
    i += count
  }
  return sets.join(' + ')
}

/** Which way a steady session is written now. */
function steadyKindOf(intervals: ReadonlyArray<WorkoutInterval>): Exclude<SteadyKind, 'saved'> {
  if (intervals.some((iv) => (iv.notes ?? '').trim() !== '')) return 'drills'
  if (intervals.some((iv) => iv.work.kind === 'distance')) return 'distance'
  const rate = (iv: WorkoutInterval) => `${iv.rate?.min}-${iv.rate?.max}`
  return intervals.some((iv) => rate(iv) !== rate(intervals[0])) ? 'rate' : 'plain'
}

/**
 * Other ways to row a steady session: the ways it is not written already,
 * then the rower's saved workouts that are all UT2 and about as long. Empty
 * when the session is not UT2 throughout. `loadOf` paces a session text for
 * this rower, or gives null when it is not a workout.
 */
export function steadyOptions(text: string, library: ReadonlyArray<string>, loadOf: (text: string) => SessionLoad | null): SteadyOption[] {
  const intervals = parseShorthand(text)
  const load = loadOf(text)
  if (!intervals || !load) return []
  const tenK = loadOf('10k UT2 sr18-20')
  const secondsPer500 = tenK ? tenK.workSeconds / 20 : 0
  const plain = plainSteady(intervals, secondsPer500)
  if (!plain) return []
  const now = steadyKindOf(intervals)
  const out: SteadyOption[] = []
  const offer = (kind: SteadyKind, written: string) => {
    const l = written === text || out.some((o) => o.text === written) ? null : loadOf(written)
    if (l) out.push({ kind, text: written, load: l })
  }
  // The pieces are the plan's own, so a distance is the nearest to each one: no limit on length is applied.
  for (const kind of ['plain', 'rate', 'drills', 'distance'] as const) {
    if (kind === now) continue
    const written: string = kind === 'plain' ? plain : varySteady(plain, kind, { secondsPer500, limitMinutes: 0 })
    if (kind === 'plain' || written !== plain) offer(kind, written)
  }
  for (const saved of library) {
    const l = loadOf(saved)
    if (!l || l.zones.UT2 <= 0 || TRAINING_ZONES.some((z) => z !== 'UT2' && l.zones[z] > 0)) continue
    if (Math.abs(l.workSeconds - load.workSeconds) > load.workSeconds * SAME_WORK_TOLERANCE) continue
    offer('saved', saved.replace(/\s+/g, ' ').trim())
  }
  return out
}

// ── Another way to row an AT or TR session ──────────────────────────────────
// Ladders, pyramids and castles (see steppedSession in planBuilder), offered
// to the rower with each one's time in zone.

export interface SteppedOption {
  kind: SteppedShape
  text: string
  load: SessionLoad
}

/**
 * The stepped ways to row a session with AT or TR pieces in it, each paced
 * for this rower so its time in each zone can be shown. Empty when there is
 * nothing in the session to step.
 */
export function steppedOptions(text: string, loadOf: (text: string) => SessionLoad | null, raceRate?: number): SteppedOption[] {
  const intervals = parseShorthand(text)
  if (!intervals) return []
  const out: SteppedOption[] = []
  for (const kind of STEPPED_SHAPES) {
    const written = steppedSession(intervals, kind, raceRate)
    const load = written && !out.some((o) => o.text === written) ? loadOf(written) : null
    if (written && load) out.push({ kind, text: written, load })
  }
  return out
}

// ── Everything on offer in place of one session ─────────────────────────────
// Shown when the rower opens a session and asks to change it: other ways to
// row the same work, their own saved workouts of the same kind, and, for a
// hard session, trading it for an easy row. Editing it themselves is always
// on offer as well (see editSwap).

/** A saved workout is offered in place of a hard session when its work time is within this share of the session's. */
export const SIMILAR_HARD_TOLERANCE = 0.25

export type AlternativeKind = SteadyKind | SteppedShape
export interface Alternative {
  kind: AlternativeKind
  text: string
  load: SessionLoad
}

export interface SessionAlternatives {
  /** The session as it stands on the rower's plan, with any change of theirs applied. */
  session: PlanSession
  load: SessionLoad | null
  /** True when the session is threshold work or harder. */
  hard: boolean
  /** Similar workouts to row in its place. Empty for a session already changed, or one gone by. */
  similar: Alternative[]
  /** For a hard session still to come: the easy day it would trade places with, or null when it would be dropped for `easyText`. */
  swap: { to: { date: string; index: number; session: PlanSession } | null; easyText: string } | null
}

/**
 * What can be offered in place of the session at `date` and `index` of `plan`
 * (the plan with the rower's swaps applied). Null when there is no workout there.
 */
export function sessionAlternatives(
  plan: TrainingPlan,
  date: string,
  index: number,
  library: ReadonlyArray<string>,
  loadOf: (text: string) => SessionLoad | null,
  today: string,
  /** The rower's 2K race stroke rate, which a ladder, pyramid or castle takes its rates from. */
  raceRate?: number,
): SessionAlternatives | null {
  const session = plan.days.find((d) => d.date === date)?.sessions[index]
  if (!session?.workout) return null
  const load = loadOf(session.text)
  const hard = isHardSession(load)
  const out: SessionAlternatives = { session, load, hard, similar: [], swap: null }
  if (session.swappedFrom || date < today || !load) return out
  if (!hard) {
    out.similar = steadyOptions(session.text, library, loadOf)
    return out
  }
  out.similar = steppedOptions(session.text, loadOf, raceRate)
  // Saved workouts of the same kind (threshold, or high intensity) and about as much work.
  const kind = sessionKind(load.zones)
  for (const saved of library) {
    const text = saved.replace(/\s+/g, ' ').trim()
    const l = loadOf(text)
    if (!l || l.category === 'Test' || sessionKind(l.zones) !== kind) continue
    if (Math.abs(l.workSeconds - load.workSeconds) > load.workSeconds * SIMILAR_HARD_TOLERANCE) continue
    if (text === session.text || out.similar.some((o) => o.text === text)) continue
    out.similar.push({ kind: 'saved', text, load: l })
  }
  const sessionLoadOf = (s: PlanSession) => (s.workout ? loadOf(s.text) : null)
  const target = moveTarget(plan, date, index, sessionLoadOf)
  const to = target ? plan.days.find((d) => d.date === target.date)?.sessions[target.index] : undefined
  out.swap = { to: target && to ? { ...target, session: to } : null, easyText: easySwapText(load.workSeconds) }
  return out
}

/** The rower's swaps with those for days gone by dropped, as is done whenever a new one is made. */
export const liveSwaps = (swaps: Swaps, today: string): Swaps =>
  Object.fromEntries(Object.entries(swaps).filter(([k]) => k.slice(0, 10) >= today))

/** The swaps without the one on this changed session, and without the other half of a move. */
export function undoSwap(swaps: Swaps, date: string, index: number, session: PlanSession): Swaps {
  if (!session.swappedFrom) return swaps
  const key = swapKey(date, index, session.swappedFrom)
  const pair = swaps[key]?.pair
  return Object.fromEntries(Object.entries(swaps).filter(([k]) => k !== key && k !== pair))
}

// ── The rower's own edit of a session ───────────────────────────────────────
// What is on offer keeps the work about as planned. The rower can also rewrite
// a session themselves: a rep fewer, longer rests, another target. Nothing
// stops them, so the editor says how far the edit is from what was planned
// (see againstPlanned). It is kept as a swap like any other, and put back the
// same way.

/**
 * What the coach planned to be rowed in this place, which an edit is set
 * against. For a session the rower has not changed that is the session. For
 * one of two that traded days it is the session that came from the other day,
 * whatever has been done to it since.
 */
export function plannedText(swaps: Swaps, date: string, index: number, session: PlanSession): string {
  if (!session.swappedFrom) return session.text
  const pair = swaps[swapKey(date, index, session.swappedFrom)]?.pair
  // The other slot's key ends in what the coach wrote there.
  return pair ? pair.split('|').slice(2).join('|') : session.swappedFrom
}

/** A session written the one way the app writes it, so two spellings of the same workout compare equal. */
function canonical(text: string): string {
  const read = readShorthand(text)
  const line = read ? formatShorthand(read) : null
  return read && line ? withTitle(read.title ?? '', line) : text.replace(/\s+/g, ' ').trim()
}

/**
 * The swaps with the rower's own version of this session written in. A session
 * that has traded days keeps its move. Writing the coach's session back in
 * takes the change off, as putting it back would.
 */
export function editSwap(swaps: Swaps, date: string, index: number, session: PlanSession, text: string): Swaps {
  const written = text.replace(/\s+/g, ' ').trim()
  const coach = session.swappedFrom ?? session.text
  const key = swapKey(date, index, coach)
  const was = swaps[key]
  if (!was?.pair && canonical(written) === canonical(coach)) {
    return Object.fromEntries(Object.entries(swaps).filter(([k]) => k !== key))
  }
  return { ...swaps, [key]: was ? { ...was, text: written } : { text: written, same: true } }
}

/**
 * What a changed session and the one it replaced are called where they are
 * shown side by side: their names, or their lines when the names are the same,
 * as when an edit keeps the session's heading.
 */
export function changedNames(session: PlanSession): { now: string; was: string } {
  const was = session.swappedFrom ?? session.text
  const names = { now: sessionName(session.text), was: sessionName(was) }
  return names.now === names.was ? { now: splitTitle(session.text).body, was: splitTitle(was).body } : names
}

/** A session's time in each zone it has any of: "12 min UT1, 12 min AT, 6 min TR". */
export function zoneMinutes(zones: Record<TrainingZone, number>): string {
  return TRAINING_ZONES.filter((z) => Math.round(zones[z] / 60) > 0)
    .map((z) => `${Math.round(zones[z] / 60)} min ${z}`)
    .join(', ')
}

/**
 * How a session the rower has written differs from the planned one, in work
 * time and in where the minutes go: "9 min shorter than planned · 35 min AT;
 * planned 44 min AT". The difference is between the two whole-minute totals,
 * so it agrees with the minutes shown beside it.
 */
export function againstPlanned(load: SessionLoad, planned: SessionLoad): string {
  const diff = Math.round(load.workSeconds / 60) - Math.round(planned.workSeconds / 60)
  const time = diff === 0 ? 'Same rowing time as planned' : `${Math.abs(diff)} min ${diff < 0 ? 'shorter' : 'longer'} than planned`
  const now = zoneMinutes(load.zones)
  const was = zoneMinutes(planned.zones)
  return now && was ? `${time} · ${now}; planned ${was}` : time
}

// ── Planned against rowed ───────────────────────────────────────────────────

export interface WeekProgress {
  /** Erg work the plan sets for the days that have come round (the whole week, once it is over). */
  plannedSeconds: number
  plannedZones: Record<TrainingZone, number>
  plannedHard: number
  /** Rowing in the Logbook on those days that could be placed in zones. */
  rowedSeconds: number
  rowedZones: Record<TrainingZone, number>
  rowedHard: number
  /** Logbook sessions that could not be zoned (another machine, or no pace data). */
  unzoned: number
  /** False while the week is still going. */
  complete: boolean
}

const noZones = (): Record<TrainingZone, number> => ({ UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 })

/**
 * One week of the plan against the Logbook, up to and including `today`.
 * Both sides are work time with rests left out. The Logbook side counts every
 * row that day, warm-ups included, so a little over the plan is normal.
 */
export function weekProgress(
  week: PlanWeek,
  loadOf: (s: PlanSession) => SessionLoad | null,
  rowed: ReadonlyArray<ReviewedSession>,
  today: string,
): WeekProgress {
  const sunday = addDays(week.monday, 6)
  const last = today < sunday ? today : sunday
  const out: WeekProgress = {
    plannedSeconds: 0, plannedZones: noZones(), plannedHard: 0,
    rowedSeconds: 0, rowedZones: noZones(), rowedHard: 0,
    unzoned: 0, complete: today > sunday,
  }
  week.days.forEach((day, i) => {
    if (!day || addDays(week.monday, i) > last) return
    for (const s of day.sessions) {
      const load = s.workout ? loadOf(s) : null
      if (!load) continue
      for (const z of TRAINING_ZONES) {
        out.plannedZones[z] += load.zones[z]
        out.plannedSeconds += load.zones[z]
      }
      if (load.category === 'Test' || sessionKind(load.zones) !== 'easy') out.plannedHard++
    }
  })
  for (const s of rowed) {
    const date = todayIso(s.date)
    if (date < week.monday || date > last) continue
    if (!s.zoneSeconds) {
      out.unzoned++
      continue
    }
    for (const z of TRAINING_ZONES) {
      out.rowedZones[z] += s.zoneSeconds[z]
      out.rowedSeconds += s.zoneSeconds[z]
    }
    if (s.kind === 'threshold' || s.kind === 'high') out.rowedHard++
  }
  return out
}

/** Rowed work time as a share of planned, above which a week counts as more than the plan. */
export const OVER_PLAN_RATIO = 1.15
/** Below this share the week was short of the plan; below WELL_UNDER, mostly missed. */
export const UNDER_PLAN_RATIO = 0.85
export const WELL_UNDER_PLAN_RATIO = 0.5

export type WeekVerdict = 'over' | 'on' | 'under' | 'well-under'

/**
 * How a finished week went against its plan, to shape the week after. More
 * than planned, in time or in hard sessions, is the case for trading a hard
 * session in. Null when the plan set no erg work that week.
 */
export function weekVerdict(p: WeekProgress): WeekVerdict | null {
  if (p.plannedSeconds <= 0) return null
  const ratio = p.rowedSeconds / p.plannedSeconds
  if (ratio >= OVER_PLAN_RATIO || p.rowedHard > p.plannedHard) return 'over'
  if (ratio < WELL_UNDER_PLAN_RATIO) return 'well-under'
  if (ratio < UNDER_PLAN_RATIO) return 'under'
  return 'on'
}
