import type { TrainingZone } from './pacing'
import type { BuilderPlan } from './planBuilder'
import { MAX_HARD_PER_7_DAYS, RECOVERY_HOURS, sessionKind } from './review'

// The Review tab's two recovery rules, applied to a plan before it is rowed:
// enough time after a hard session before the next, and not too many hard
// sessions in a week. What counts as hard, and the hours, are the same
// conventions the review uses (see review.ts). A plan has days but no times
// of day, so sessions a day apart are taken as 24 hours apart.

export interface PlannedHard {
  /** Days from the plan's first Monday. */
  day: number
  kind: 'threshold' | 'high'
  text: string
}

export type PlanFlag =
  | {
      kind: 'spacing'
      /** The week (0 = first) the second session is in, where the flag is shown. */
      week: number
      first: PlannedHard
      second: PlannedHard
      gapHours: number
      neededHours: number
    }
  | {
      kind: 'density'
      /** The week the busiest seven days start in. */
      week: number
      count: number
      fromDay: number
      toDay: number
    }

/** The plan's hard sessions in order. `zonesOf` gives a session's work time by zone, or null for plain text. */
export function plannedHardSessions(
  plan: BuilderPlan,
  zonesOf: (text: string) => Record<TrainingZone, number> | null,
): PlannedHard[] {
  const hard: PlannedHard[] = []
  plan.weeks.forEach((week, w) => {
    week.days.forEach((sessions, d) => {
      for (const text of sessions) {
        if (text.trim() === '') continue
        const zones = zonesOf(text)
        if (!zones) continue
        const kind = sessionKind(zones)
        if (kind !== 'easy') hard.push({ day: w * 7 + d, kind, text: text.trim() })
      }
    })
  })
  return hard
}

export function checkPlan(
  plan: BuilderPlan,
  zonesOf: (text: string) => Record<TrainingZone, number> | null,
): PlanFlag[] {
  const hard = plannedHardSessions(plan, zonesOf)
  const flags: PlanFlag[] = []

  // A hard session planned before the one before it has had time to clear.
  for (let i = 1; i < hard.length; i++) {
    const [first, second] = [hard[i - 1], hard[i]]
    const neededHours = RECOVERY_HOURS[first.kind]
    const gapHours = (second.day - first.day) * 24
    if (gapHours < neededHours) {
      flags.push({ kind: 'spacing', week: Math.floor(second.day / 7), first, second, gapHours, neededHours })
    }
  }

  // Too many hard sessions in seven days: the busiest run starting in each week.
  const busiest = new Map<number, Extract<PlanFlag, { kind: 'density' }>>()
  hard.forEach((s, i) => {
    const run = hard.slice(i).filter((h) => h.day - s.day < 7)
    if (run.length <= MAX_HARD_PER_7_DAYS) return
    const week = Math.floor(s.day / 7)
    const seen = busiest.get(week)
    if (!seen || run.length > seen.count) {
      busiest.set(week, { kind: 'density', week, count: run.length, fromDay: s.day, toDay: run[run.length - 1].day })
    }
  })
  flags.push(...busiest.values())
  return flags
}
