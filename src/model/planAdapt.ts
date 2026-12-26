import { TRAINING_ZONES, type TrainingZone } from './pacing'
import { addDays, todayIso, type PlanSession, type PlanWeek, type SessionLoad, type TrainingPlan } from './plan'
import { MAX_HARD_PER_7_DAYS, RECOVERY_HOURS, sessionKind, type ReviewedSession } from './review'
import { workoutFromShorthand } from './shorthand'

// The plan as one rower lives it. The coach's plan says what was meant; what
// the rower actually rowed, and how they feel on the day, are allowed to bend
// it. Two things here: a hard session swapped for an easy row, which is the
// rower's own call and is kept in their browser only, and a week of the plan
// set against the same week in the Logbook.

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
  return `${minutes}' UT2 r18-20`
}

/** The plan with the rower's swaps applied. Each swapped session remembers what it replaced. */
export function applySwaps(plan: TrainingPlan, swaps: Swaps): TrainingPlan {
  if (Object.keys(swaps).length === 0) return plan
  return {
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
