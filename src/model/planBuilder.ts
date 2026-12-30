import { addDays, daysBetween, mondayOf, planDayMap, planWeek, type TrainingPlan } from './plan'
import { TRAINING_ZONES, type TrainingZone } from './pacing'
import {
  areStartingTargets,
  PHASE_LABEL,
  PHASE_VOLUMES,
  resolvePhaseTargets,
  resolvePhaseVolumes,
  TRAINING_PHASES,
  type PhaseTargets,
  type PhaseVolumes,
  type PlanTargets,
  type TrainingPhase,
} from './review'
import { formatShorthand, lengthText, parseShorthand, withTitle } from './shorthand'
import { groupIntervals } from './cardGrouping'
import type { Rep, WorkoutInterval } from './workouts'
import { DEFAULT_RACE_RATE } from './strokeRate'

// Building a plan in the app. The builder's plan is whole weeks, Monday to
// Sunday, each with one block and a list of session texts for every day. It
// is written out as the same rows a coach would keep in a spreadsheet, so a
// plan made here and a plan typed in a sheet are the same thing.

export interface BuilderWeek {
  block: TrainingPhase | null
  /** Seven days, Monday first; each a list of sessions as written. */
  days: string[][]
}

export interface BuilderPlan {
  /** The Monday the first week starts on. */
  start: string
  weeks: BuilderWeek[]
  /** The plan's own block targets, as typed. Left out = the starting values. */
  targets?: PlanTargets
}

export function emptyWeek(block: TrainingPhase | null = null): BuilderWeek {
  return { block, days: Array.from({ length: 7 }, () => []) }
}

export function emptyBuilderPlan(start: string, weeks = 4): BuilderPlan {
  return { start: mondayOf(start), weeks: Array.from({ length: weeks }, () => emptyWeek()) }
}

const clean = (text: string) => text.replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()

/** A plan's own block targets as the table that opens its rows: every block, with the starting values where it has none. */
function targetRows(custom: PlanTargets): string[][] {
  const targets = resolvePhaseTargets(custom)
  const volumes = resolvePhaseVolumes(custom)
  return [
    ['Targets', ...TRAINING_ZONES.map((z) => `${z} %`), 'Volume %'],
    ...TRAINING_PHASES.map((p) => [PHASE_LABEL[p], ...TRAINING_ZONES.map((z) => String(targets[p][z])), String(volumes[p])]),
  ]
}

/**
 * The plan as rows: Date, Block, then one column per session. A plan with
 * block targets of its own has them in a table above that (see parsePlanText).
 */
export function builderToRows(plan: BuilderPlan): string[][] {
  const width = Math.max(1, ...plan.weeks.flatMap((w) => w.days.map((d) => d.map(clean).filter(Boolean).length)))
  const head = ['Date', 'Block', ...Array.from({ length: width }, (_, i) => (i === 0 ? 'Session' : `Session ${i + 1}`))]
  const rows: string[][] = [...(areStartingTargets(plan.targets) ? [] : targetRows(plan.targets!)), head]
  let last: TrainingPhase | null = null
  plan.weeks.forEach((week, w) => {
    week.days.forEach((sessions, d) => {
      // The block is written where it changes, as in a hand-kept sheet.
      const block = week.block && week.block !== last ? PHASE_LABEL[week.block] : ''
      if (week.block) last = week.block
      const cells = sessions.map(clean).filter(Boolean)
      rows.push([addDays(plan.start, w * 7 + d), block, ...cells, ...Array.from({ length: width - cells.length }, () => '')])
    })
  })
  return rows
}

/** Rows as tab-separated text, with a cell quoted only when it has to be. */
export function builderToText(plan: BuilderPlan): string {
  return builderToRows(plan)
    .map((row) => row.map((c) => (/^\s*"/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join('\t').replace(/\t+$/, ''))
    .join('\n')
}

/**
 * A plan that was read from rows, laid out for the builder. A week takes the
 * block most of its days are in, so a block that changes mid-week moves to
 * the nearer Monday.
 */
export function builderFromPlan(plan: TrainingPlan): BuilderPlan | null {
  if (plan.days.length === 0) return null
  const start = mondayOf(plan.days[0].date)
  const count = Math.floor(daysBetween(start, plan.days[plan.days.length - 1].date) / 7) + 1
  const days = planDayMap(plan)
  const weeks: BuilderWeek[] = []
  for (let w = 0; w < count; w++) {
    const week = planWeek(days, addDays(start, w * 7))
    weeks.push({ block: week.block, days: week.days.map((d) => d?.sessions.map((s) => s.text) ?? []) })
  }
  return plan.targets ? { start, weeks, targets: plan.targets } : { start, weeks }
}

export function hasSessions(plan: BuilderPlan): boolean {
  return plan.weeks.some((w) => w.days.some((d) => d.some((s) => s.trim() !== '')))
}

// ── The ATR guide ───────────────────────────────────────────────────────────
// Block periodization in its ATR form: accumulation, then transmutation, then
// realization, ending on a test or race. The guide lays out the blocks and
// fills each week with sessions typical of its block. What it writes is a
// starting point drawn from common rowing practice, not a published
// programme: the coach is expected to change it, and the weekly check against
// the block targets shows where a week stands.

// '1k test' and '1k race' are for masters, who race over 1000 m.
export type FinalDay = '2k test' | '6k test' | '1k test' | 'Race' | '1k race'

const isOneK = (finalDay: FinalDay) => finalDay === '1k test' || finalDay === '1k race'

/**
 * What ends a cycle that is not the last. 'alternate' swaps between a 2K and
 * a 6K, counted back from the final day so the test before it is the other
 * distance. 'none' ends the cycle on its taper week with no test.
 */
export type MidTest = 'alternate' | '2k test' | '6k test' | 'none'

export interface AtrOptions {
  /** The day of the test or race the plan builds to. */
  endDate: string
  /** Whole weeks, counting the one the end date is in. */
  weeks: number
  /**
   * Erg sessions on each day of the week, Monday first: 0, 1 or 2. Every week
   * keeps to these days, and a day with two gets a short steady row as its
   * second. This is what the guide's form sets.
   */
  sessionDays?: number[]
  /**
   * Erg sessions in a full week, when `sessionDays` is left out: the guide
   * then picks the days itself (see ergDays). Left out as well = 6.
   */
  sessionsPerWeek?: number
  /** With `sessionsPerWeek`: the one day off, when `daysOff` is left out. 0 = Monday … 6 = Sunday. Left out as well = Sunday. */
  restDay?: number
  /** With `sessionsPerWeek`: the days with nothing planned. Every week keeps to the days that are left (see ergDays). */
  daysOff?: number[]
  finalDay: FinalDay
  /** The longest one cycle may run, in weeks. Left out = ATR_MAX_CYCLE_WEEKS. */
  cycleWeeks?: number
  /** The test that ends each earlier cycle. Left out = 'alternate'. */
  midTest?: MidTest
  /**
   * The longest a session may take, from its first stroke to its last with the
   * rests between pieces counted: the time to book. A session the guide writes
   * longer is cut to it, and fitting a week to its targets adds nothing past it.
   */
  maxSessionMinutes?: number
  /**
   * Rowing minutes in the plan's biggest week, rests not counted. Each week is
   * fitted to this much times its block's volume (see AtrFit), so it takes a
   * profile to have any effect. No more than the week's sessions hold (see
   * atrWeekRoomMinutes). Left out = atrDefaultWeekMinutes.
   */
  weekMinutes?: number
  /** The longest the guide has a rower row steadily without a break. Left out = ATR_DEFAULT_PIECE_MINUTES. */
  maxPieceMinutes?: number
  /** Ways the guide may change up its plain UT2 rows, taken in turn. Left out or empty = every row plain. */
  steadyVariety?: SteadyVariation[]
  /** Shapes the guide may write one AT or TR session a week in, taken in turn. Left out or empty = every one plain. */
  hardVariety?: SteppedShape[]
  /** The rower's 2K race stroke rate, which the AT, TR and AN rates are set from. Left out = DEFAULT_RACE_RATE. */
  raceRate?: number
}

// ── Rates for this rower ────────────────────────────────────────────────────
// The sessions below are written with the rates of a rower who races a 2K at
// 32: AT at 24 to 26, TR at 28 to 30, AN at the race rate and above. Rate at
// these paces goes with the race rate, so for another rower every AT, TR and
// AN rate is moved by the difference between their race rate and 32. UT2 and
// UT1 rates are not: steady rowing is rated low whatever the rower races at.
//
// A low race rate would bring the hard zones down onto the steady ones, so
// the top of each zone's rate has a floor, two beats apart from UT1's 22 up.
// The ceiling is the highest rate shorthand reads.

const RATE_FLOOR: Record<'AT' | 'TR' | 'AN', number> = { AT: 24, TR: 26, AN: 28 }
const RATE_CEILING = 50

/** One AT, TR or AN rate, or range of rates, moved for a race rate. `high` is the top of the range. */
function rateShift(zone: 'AT' | 'TR' | 'AN', high: number, raceRate: number): number {
  const wanted = Math.round(raceRate) - DEFAULT_RACE_RATE
  return Math.min(Math.max(wanted, Math.min(0, RATE_FLOOR[zone] - high)), Math.max(0, RATE_CEILING - high))
}

/**
 * A session with its AT, TR and AN rates moved for a rower's 2K race rate.
 * The text is the guide's own, where a rate follows its zone ("AT sr24-26").
 */
export function ratesForRaceRate(text: string, raceRate: number = DEFAULT_RACE_RATE): string {
  if (Math.round(raceRate) === DEFAULT_RACE_RATE) return text
  return text.replace(/\b(AT|TR|AN) sr(\d{2})(?:-(\d{2}))?(?!\d)/g, (_, zone: 'AT' | 'TR' | 'AN', low: string, high?: string) => {
    const by = rateShift(zone, Number(high ?? low), raceRate)
    return `${zone} sr${Number(low) + by}${high ? `-${Number(high) + by}` : ''}`
  })
}

/** What the guide needs to fit each week to its block's size and target time in zone. */
export interface AtrFit {
  targets: PhaseTargets
  /** Each block's week as a percentage of the biggest week's rowing time. Left out = PHASE_VOLUMES. */
  volumes?: PhaseVolumes
  /** Work seconds in each zone for a session as written, for this rower; null when it is not a workout. */
  zonesOf: (text: string) => Record<TrainingZone, number> | null
}

export const ATR_MIN_SESSION_MINUTES = 45
export const ATR_MAX_SESSION_MINUTES = 120
export const ATR_DEFAULT_SESSION_MINUTES = 75

export const ATR_MIN_PIECE_MINUTES = 10
export const ATR_MAX_PIECE_MINUTES = ATR_MAX_SESSION_MINUTES
export const ATR_DEFAULT_PIECE_MINUTES = 20
/** The piece length World Rowing's 2021 consensus ties to more back pain when rowed without a break. */
export const ATR_BACK_PAIN_PIECE_MINUTES = 30

export const ATR_MIN_WEEKS = 3
export const ATR_MAX_WEEKS = 36
export const ATR_MIN_SESSIONS = 3
export const ATR_MAX_SESSIONS = 10
/** No day is given more sessions than this. */
export const ATR_MAX_SESSIONS_A_DAY = 2
/** One accumulation, transmutation and realization run no longer than this. */
export const ATR_MAX_CYCLE_WEEKS = 12

// ── The size of a week ──────────────────────────────────────────────────────
// The coach says how much rowing the plan's biggest week holds. The guide
// keeps it in minutes of work with the rests left out: the block targets are
// shares of rowing time, and the form turns kilometres into minutes at the
// rower's paces. Each block's weeks are a percentage of that week (see
// PHASE_VOLUMES), which with the block's zone mix settles the minutes in
// every zone.
//
// How long a session takes is a different thing: the work and the rests
// between its pieces, which is what a coach books a room for. The longest
// session is counted that way, so it holds less work than its minutes.

/** The least rowing the guide takes for the biggest week. */
export const ATR_MIN_WEEK_MINUTES = 90
/** The biggest week the guide fits to when it is given none, as a share of what the week's sessions hold. */
const ATR_FULL_WEEK_SHARE = 0.9

/**
 * The most steady rowing one session holds, in whole five minutes: what fits
 * the longest session with a minute's break between its pieces.
 */
export function atrSessionRoomMinutes(maxSessionMinutes: number, maxPieceMinutes: number = ATR_DEFAULT_PIECE_MINUTES): number {
  if (!Number.isFinite(maxSessionMinutes) || !Number.isFinite(maxPieceMinutes)) return NaN
  // The same limits the guide keeps to, whatever was typed.
  const slot = Math.min(ATR_MAX_SESSION_MINUTES, maxSessionMinutes)
  const piece = Math.max(ATR_MIN_PIECE_MINUTES, Math.min(ATR_MAX_PIECE_MINUTES, maxPieceMinutes))
  let minutes = 0
  while (minutes + 5 + restMinutes(breakUpSteady(`${minutes + 5}' UT2 sr18-20`, piece)) <= slot) minutes += 5
  return minutes
}

/**
 * The most rowing a week holds: each day's first session as full of steady
 * rowing as the longest session allows, and each second session at its 40 minutes.
 */
export function atrWeekRoomMinutes(sessions: number, days: number, maxSessionMinutes: number, maxPieceMinutes: number = ATR_DEFAULT_PIECE_MINUTES): number {
  const first = Math.min(sessions, days)
  return first * atrSessionRoomMinutes(maxSessionMinutes, maxPieceMinutes) + (sessions - first) * ATR_SECOND_SESSION_MINUTES
}

/**
 * The biggest week the guide fits to when it is given none: nine tenths of
 * what the first sessions hold, since a harder session has longer rests than
 * a steady one, and the second sessions as they are. To the quarter hour.
 * It says what fits the sessions, not what a rower should do, so the form
 * does not offer it: the coach sets the volume there.
 */
export function atrDefaultWeekMinutes(sessions: number, days: number, maxSessionMinutes: number, maxPieceMinutes: number = ATR_DEFAULT_PIECE_MINUTES): number {
  const first = Math.min(sessions, days)
  const minutes = first * atrSessionRoomMinutes(maxSessionMinutes, maxPieceMinutes) * ATR_FULL_WEEK_SHARE + (sessions - first) * ATR_SECOND_SESSION_MINUTES
  return Math.max(ATR_MIN_WEEK_MINUTES, Math.round(minutes / 15) * 15)
}

// A coach may think of a week in kilometres. Rowing time and distance are
// tied by the rower's pace in each zone and the share of the week rowed in it,
// so the same hours are more kilometres in a block with more hard rowing.

/** A piece of each zone as the guide writes it, to take a rower's pace in that zone from. */
export const ZONE_SAMPLE_PIECE: Record<TrainingZone, string> = {
  UT2: "20' UT2 sr18-20",
  UT1: "20' UT1 sr20-22",
  AT: "8' AT sr24-26",
  TR: "2' TR sr28-30",
  AN: '250m AN sr34-36',
}

/**
 * Metres rowed in a minute of work that is split between the zones as `mix`
 * (shares of rowing time), at `speeds` metres a minute in each zone.
 */
export function metresAMinute(mix: Record<TrainingZone, number>, speeds: Record<TrainingZone, number>): number {
  const total = TRAINING_ZONES.reduce((sum, z) => sum + mix[z], 0)
  return total > 0 ? TRAINING_ZONES.reduce((sum, z) => sum + mix[z] * speeds[z], 0) / total : 0
}

export interface AtrCycle {
  accumulation: number
  transmutation: number
  realization: number
}

/**
 * Block lengths for one cycle of `weeks` weeks (3 to 12). Realization is one
 * week, or two from seven weeks up; transmutation is about a third of the
 * rest; accumulation is what remains. Within the usual ranges of 2 to 6, 2 to
 * 4 and 1 to 2 weeks wherever the cycle is long enough to allow it.
 */
export function atrCycle(weeks: number): AtrCycle {
  const n = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_CYCLE_WEEKS, Math.round(weeks)))
  const realization = n >= 7 ? 2 : 1
  const transmutation = Math.max(1, Math.min(4, Math.round((n - realization) * 0.35)))
  return { accumulation: n - realization - transmutation, transmutation, realization }
}

/** The cycle length the guide suggests aiming for when a plan needs more than one. */
export const ATR_USUAL_CYCLE_WEEKS = 8

/**
 * The longest cycle to suggest for a plan of `weeks` weeks. A plan that fits
 * in one cycle is one cycle. A longer one is split into cycles as near eight
 * weeks as its length allows: long enough for each block to do its work,
 * short enough to test and re-set the targets every couple of months.
 */
export function atrRecommendedCycleWeeks(weeks: number): number {
  const n = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_WEEKS, Math.round(weeks)))
  if (n <= ATR_MAX_CYCLE_WEEKS) return n
  return Math.ceil(n / Math.round(n / ATR_USUAL_CYCLE_WEEKS))
}

/**
 * The cycles a plan of `weeks` weeks is split into: as few as fit within
 * `cycleWeeks` each, near-equal, the longer ones last. No cycle is shorter
 * than the three weeks its blocks need, so a plan that does not divide may
 * run a cycle a week or two over.
 */
export function atrCycles(weeks: number, cycleWeeks: number = ATR_MAX_CYCLE_WEEKS): AtrCycle[] {
  const n = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_WEEKS, Math.round(weeks)))
  const longest = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_CYCLE_WEEKS, Math.round(cycleWeeks) || ATR_MAX_CYCLE_WEEKS))
  const count = Math.max(1, Math.min(Math.ceil(n / longest), Math.floor(n / ATR_MIN_WEEKS)))
  const base = Math.floor(n / count)
  const extra = n - base * count
  return Array.from({ length: count }, (_, i) => atrCycle(base + (i >= count - extra ? 1 : 0)))
}

/**
 * The test that ends each cycle but the last, in order; null where the cycle
 * ends without one. Alternating is counted back from the final day: a 6K
 * comes before a final 2K, 1K or race, and a 2K before a final 6K.
 */
export function atrMidTests(cycles: number, finalDay: FinalDay, midTest: MidTest = 'alternate'): ('2k test' | '6k test' | null)[] {
  return Array.from({ length: Math.max(0, cycles - 1) }, (_, i) => {
    if (midTest === 'none') return null
    if (midTest !== 'alternate') return midTest
    const back = cycles - 1 - i
    const finalIs6k = finalDay === '6k test'
    return (back % 2 === 1) !== finalIs6k ? '6k test' : '2k test'
  })
}

/** The block of each week of the plan, in order. */
export function atrBlocks(weeks: number, cycleWeeks?: number): TrainingPhase[] {
  return atrCycles(weeks, cycleWeeks).flatMap((c) => [
    ...Array<TrainingPhase>(c.accumulation).fill('accumulation'),
    ...Array<TrainingPhase>(c.transmutation).fill('transmutation'),
    ...Array<TrainingPhase>(c.realization).fill('realization'),
  ])
}

// Sessions by block. Each list is a progression: week 1 of the block takes
// the first entry, week 2 the second, and a block longer than the list stays
// on the last.
const at = <T,>(list: T[], i: number): T => list[Math.min(i, list.length - 1)]

const UT2_STEADY = ["3 x 20' / 1'r UT2 sr18-20", "3 x 25' / 1'r UT2 sr18-20", "3 x 30' / 1'r UT2 sr18-20"]
const UT2_LONG = ["60' UT2 sr18-20", "70' UT2 sr18-20", "80' UT2 sr18-20", "90' UT2 sr18-20"]
/** A day's second session is this much steady rowing, and fitting a week leaves it at that. */
export const ATR_SECOND_SESSION_MINUTES = 40
const UT2_SECOND = `${ATR_SECOND_SESSION_MINUTES}' UT2 sr18-20`

const REALIZATION_AT = ["2 x 10' / 4'r AT sr26-28", "2 x 8' / 4'r AT sr26-28"]

const QUALITY: Record<TrainingPhase, string[][]> = {
  // Each harder session ends with a few minutes of faster rowing, so the
  // base block keeps a touch of speed: about 2% of the week in TR and 1% in AN.
  accumulation: [
    ["2 x 20' / 5'r UT1 sr20-22", "3 x 20' / 5'r UT1 sr20-22", "2 x 30' / 5'r UT1 sr20-22", "3 x 25' / 5'r UT1 sr20-22"].map(
      (s) => `${s} + 3 x 2' / 2'r TR sr28-30`,
    ),
    ["3 x 10' / 4'r AT sr24-26", "3 x 12' / 4'r AT sr24-26", "4 x 10' / 3'r AT sr24-26", "3 x 15' / 5'r AT sr24-26"].map(
      (s) => `${s} + 4 x 250m / 1'r AN sr34-36`,
    ),
  ],
  transmutation: [
    ["4 x 2k / 5'r AT sr24-26", "3 x 3k / 6'r AT sr24-26", "5 x 2k / 5'r AT sr24-26", "4 x 3k / 6'r AT sr24-26"],
    ["5 x 5' / 5'r TR sr28-30", "4 x 1500m / 5'r TR sr28-30", "6 x 1k / 4'r TR sr28-30", "5 x 1500m / 5'r TR sr28-30"],
    // Three minutes of rest: with two, slower and less trained rowers cannot
    // hold 2K pace across the set, and the session is no longer AN for them.
    ["6 x 500m / 3'r AN sr32-34", "8 x 500m / 3'r AN sr32-34", "10 x 500m / 3'r AN sr32-34"],
  ],
  // Short and sharp. In the final week the third of these gives way to the test.
  realization: [
    ["4 x 1k / 5'r TR sr30-32", "3 x 1k / 5'r TR sr30-32"],
    REALIZATION_AT,
    ["6 x 250m / 2'r AN sr36-38", "4 x 250m / 2'r AN sr36-38"],
  ],
  // Before a 1K. The event is about half the length of a 2K and more
  // anaerobic, so the race-pace session is 500s at AN in place of 1ks at TR.
  realization1k: [
    ["6 x 500m / 3'r AN sr34-36", "4 x 500m / 3'r AN sr34-36"],
    REALIZATION_AT,
    ["6 x 250m / 2'r AN sr38-40", "4 x 250m / 2'r AN sr38-40"],
  ],
}

const taperEasy = (i: number, slot: number) =>
  at(
    i === 0
      ? ["50' UT2 sr18-20", "2 x 10' / 3'r UT1 sr20-22", "45' UT2 sr18-20"]
      : ["45' UT2 sr18-20", "15' UT1 sr20-22", "30' UT2 sr18-20"],
    slot,
  )

const EASY: Record<TrainingPhase, (i: number, slot: number) => string> = {
  // Alternating steady intervals and one long piece, both growing through the block.
  accumulation: (i, slot) => (slot % 2 === 0 ? at(UT2_STEADY, i) : at(UT2_LONG, i)),
  // One of the easier days is UT1, which the harder sessions here do not
  // cover. It goes first, on the day after the rest day: UT1 is above LT1, so
  // it is not recovery, and the days between the harder sessions stay UT2.
  transmutation: (_, slot) => at(["2 x 20' / 5'r UT1 sr20-22", "3 x 25' / 1'r UT2 sr18-20", "70' UT2 sr18-20"], slot),
  realization: taperEasy,
  realization1k: taperEasy,
}

/** How many of a week's sessions are the block's harder ones. */
export function qualityCount(block: TrainingPhase, sessionsPerWeek: number): number {
  const wanted = block === 'accumulation' ? (sessionsPerWeek >= 4 ? 2 : 1) : sessionsPerWeek >= 5 ? 3 : 2
  return Math.max(1, Math.min(wanted, sessionsPerWeek - 1, QUALITY[block].length))
}

// ── The days of the week ────────────────────────────────────────────────────
// The coach marks the days off. A plan then keeps to the same days every
// week, whatever the block, so a squad knows which days it ergs on.
//
// With fewer sessions than days to train on, some of those days are left free
// as well. They are the ones that put the days off furthest apart round the
// week: five sessions with Sunday off leave Thursday free, and three leave
// Monday, Wednesday and Friday to train on. With more sessions than days, a
// day gets a second, short steady row.

const WEEK = [0, 1, 2, 3, 4, 5, 6]

/** The gaps in days from each of these days of the week round to the next, the smallest first. */
function gapsBetween(days: number[]): number[] {
  const sorted = [...days].sort((a, b) => a - b)
  return sorted.map((d, i) => (i + 1 < sorted.length ? sorted[i + 1] - d : sorted[0] + 7 - d)).sort((a, b) => a - b)
}

/** Above zero when `a` is spread more evenly round the week than `b`: its smallest gap is the larger, then its next. */
function spreadOver(a: number[], b: number[]): number {
  const ga = gapsBetween(a)
  const gb = gapsBetween(b)
  for (let i = 0; i < ga.length; i++) if (ga[i] !== gb[i]) return ga[i] - gb[i]
  return 0
}

/** Every way to take `k` of these days, the earliest days first. */
function choose(from: number[], k: number): number[][] {
  if (k === 0) return [[]]
  return from.flatMap((day, i) => choose(from.slice(i + 1), k - 1).map((rest) => [day, ...rest]))
}

const validDays = (days: ReadonlyArray<number>) => WEEK.filter((d) => days.some((x) => Math.round(x) === d))

/**
 * The days of the week a plan trains on, 0 = Monday … 6 = Sunday: every day
 * that is not off, or as many of them as there are sessions.
 */
export function ergDays(sessionsPerWeek: number, daysOff: ReadonlyArray<number>): number[] {
  const off = validDays(daysOff)
  const open = WEEK.filter((d) => !off.includes(d))
  const spare = open.length - Math.max(1, Math.round(sessionsPerWeek))
  if (spare <= 0) return open
  let free: number[] | null = null
  // On a tie the later days are left free, which the list reaches last.
  for (const pick of choose(open, spare)) if (!free || spreadOver([...off, ...pick], [...off, ...free]) >= 0) free = pick
  return open.filter((d) => !free!.includes(d))
}

/**
 * Which of the training days take the harder sessions: spread as far apart
 * round the week as the days allow, so that an easy day or a day off sits
 * between them. On a tie a harder session is kept off the first day back
 * after a day off, and then the earlier days are taken.
 */
function hardDays(days: number[], count: number): number[] {
  if (count >= days.length) return days
  if (count === 1) return [days[Math.floor((days.length - 1) / 2)]]
  const firstBack = (pick: number[]) => pick.filter((d) => !days.includes((d + 6) % 7)).length
  let best: number[] | null = null
  for (const pick of choose(days, count)) {
    const spread = best ? spreadOver(pick, best) : 1
    if (spread > 0 || (spread === 0 && firstBack(pick) < firstBack(best!))) best = pick
  }
  return best!
}

/**
 * One week of a block on these training days. `seconds` are the days the
 * coach gave a second session. Left out, the sessions beyond one a day go on
 * the easy days first.
 */
function atrWeek(block: TrainingPhase, weekOfBlock: number, sessionsPerWeek: number, days: number[], seconds?: number[]): BuilderWeek {
  const week = emptyWeek(block)
  // One of the training days stays easy.
  const hard = hardDays(days, Math.max(1, Math.min(qualityCount(block, sessionsPerWeek), days.length - 1)))
  hard.forEach((day, i) => week.days[day].push(at(QUALITY[block][i], weekOfBlock)))
  // Easy sessions take the other days: every second training day from the first, then back through the rest.
  const easyDays = [...days.filter((_, i) => i % 2 === 0), ...days.filter((_, i) => i % 2 === 1).reverse()].filter((d) => !hard.includes(d))
  let left = sessionsPerWeek - hard.length
  let easy = 0
  for (const day of easyDays) {
    if (left === 0) break
    week.days[day].push(EASY[block](weekOfBlock, easy++))
    left--
  }
  // More sessions than days: a second, short steady row.
  for (const day of seconds ?? [...easyDays, ...hard]) {
    if (left === 0) break
    week.days[day].push(UT2_SECOND)
    left--
  }
  return week
}

// ── Fitting a week to its block's target ────────────────────────────────────
// The size of the week is given: the biggest week's rowing the coach set,
// times the block's volume. The harder sessions get the target's share of that
// size by a change in their reps (see fitMix), and easy rowing makes up the rest.
// A week written smaller than its size has easy minutes added: to the easy
// rows first, then to the harder days as steady rowing around the main set,
// and last before a session of UT1, never taking a session, with its rests,
// past the longest the coach allows.
// A week written
// larger has them taken off its easy rows, the longest first, down to twenty
// minutes a row. A day's second session stays as short as it was written: when
// the week is still too big with its rows at their shortest, a second session
// comes off and the sum is done again.

const HARD_ZONES: TrainingZone[] = ['AT', 'TR', 'AN']
const UT2_RATE = 'UT2 sr18-20'
const UT1_RATE = 'UT1 sr20-22'
// Minutes over its size at which a week gives up a second session.
const FIT_TOLERANCE_MINUTES = 10
// An easy row is not cut shorter than this, the shortest the guide writes.
const MIN_ROW_MINUTES = 20
const LEAD_MAX_MINUTES = 30
const LEAD_SPLIT_MINUTES = 20

const UT2_SINGLE = /^(\d+)' UT2 sr18-20$/
// Pieces a minute apart, or the one piece left of them when the longest session allows no more.
const UT2_PIECES = /^(?:(\d+) x )?(\d+)' \/ 1'r UT2 sr18-20$/

/** Minutes of rest between the pieces of a session as it will be rowed, which count toward how long it takes. */
type RestsOf = (text: string) => number

/** Minutes of rest between a session's pieces as written. The rest after the last piece is not part of the session. */
function restMinutes(text: string): number {
  const intervals = parseShorthand(text)
  if (!intervals) return 0
  return intervals.reduce((sum, iv, i) => sum + (iv.rest.kind === 'duration' && i < intervals.length - 1 ? iv.rest.seconds : 0), 0) / 60
}

// Half a minute over is a distance that does not come out even, not a longer session.
const SLOT_SLACK_MINUTES = 0.5

/** A session of the week being fitted. `second` is a day's second session, which is not lengthened. */
interface FitText {
  day: number
  text: string
  second?: boolean
}

interface FitSession {
  day: number
  text: string
  /** Work minutes as written. */
  minutes: number
  hard: boolean
  /** A day's second session, which stays as written. */
  second: boolean
  /** For a plain UT2 row: how many pieces it was written in, and its minutes now. */
  pieces: number | null
  ut2: number
  addedUt1: number
  /** Steady minutes put before a harder session. */
  lead: number
}

function layOut(
  texts: FitText[],
  block: TrainingPhase | null,
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  cap: number,
  /** The week's work minutes when fitted. */
  size: number,
  restsOf: RestsOf,
): { sessions: FitSession[]; over: number } | null {
  const total: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  const sessions: FitSession[] = []
  for (const { day, text, second } of texts) {
    const zones = zonesOf(text)
    if (!zones) return null
    for (const z of TRAINING_ZONES) total[z] += zones[z] / 60
    const single = second ? null : UT2_SINGLE.exec(text)
    const pieces = second ? null : UT2_PIECES.exec(text)
    sessions.push({
      day,
      text,
      minutes: TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60,
      hard: HARD_ZONES.some((z) => zones[z] > 0),
      second: !!second,
      pieces: single ? 1 : pieces ? Number(pieces[1] ?? 1) : null,
      ut2: single ? Number(single[1]) : pieces ? Number(pieces[1] ?? 1) * Number(pieces[2]) : 0,
      addedUt1: 0,
      lead: 0,
    })
  }
  const five = (m: number) => Math.round(m / 5) * 5
  const length = (s: FitSession) => (s.pieces ? s.ut2 : s.minutes) + s.addedUt1 + s.lead
  const pick = (list: FitSession[], longest = false) =>
    list.reduce<FitSession | null>((a, b) => (!a || (longest ? length(b) > length(a) : length(b) < length(a)) ? b : a), null)
  const rows = sessions.filter((s) => s.pieces)
  // True when the session as it would be written, rests and all, is no longer than a session may be.
  const within = (s: FitSession) => length(s) + restsOf(fittedText(s)) <= cap + SLOT_SLACK_MINUTES
  // Easy minutes still to find, or below zero, to lose.
  const owed = size - TRAINING_ZONES.reduce((sum, z) => sum + total[z], 0)
  if (owed < 0) {
    let over = -owed
    while (five(over) >= 5) {
      const row = pick(rows.filter((s) => s.ut2 - 5 >= MIN_ROW_MINUTES), true)
      if (!row) break
      row.ut2 -= 5
      over -= 5
    }
    return { sessions, over }
  }
  // UT1 gets its own share first, and the rest is UT2.
  let ut1 = five(Math.max(0, (size * target.UT1) / 100 - total.UT1))
  // Less than ten minutes of UT1 is not worth a change of pace: row it as UT2.
  if (ut1 < 10) ut1 = 0
  let ut2 = five(owed) - ut1
  if (ut1 > 0) {
    // It ends an easy row: one with room for it, or else the longest, in place of as much of its UT2.
    const row = pick(rows.filter((s) => within({ ...s, addedUt1: ut1 }))) ?? pick(rows.filter((s) => s.ut2 - ut1 >= MIN_ROW_MINUTES), true)
    if (row) {
      row.addedUt1 = ut1
      while (!within(row) && row.ut2 - 5 >= MIN_ROW_MINUTES) {
        row.ut2 -= 5
        ut2 += 5
      }
    } else ut2 += ut1
  }
  // A week with less UT1 owed than easy minutes in all has UT2 to lose instead: off the longest row.
  while (ut2 <= -5) {
    const row = pick(rows.filter((s) => s.ut2 - 5 >= MIN_ROW_MINUTES), true)
    if (!row) break
    row.ut2 -= 5
    ut2 += 5
  }
  const harder = sessions.filter((s) => s.hard)
  // A session of UT1 alone, which takes steady rowing before it only when nothing else has room.
  const ut1Only = sessions.filter((s) => !s.hard && !s.pieces && !s.second)
  // Steady rowing goes ahead of the main set of a harder day ten minutes at first, then five at a time.
  const step = (s: FitSession) => (s.pieces ? 5 : s.lead === 0 ? 10 : 5)
  const longer = (s: FitSession): FitSession => (s.pieces ? { ...s, ut2: s.ut2 + step(s) } : { ...s, lead: s.lead + step(s) })
  const add = (list: FitSession[]) => {
    while (ut2 >= 5) {
      const s = pick(list.filter((x) => (step(x) <= ut2 || ut2 >= 8) && within(longer(x))))
      if (!s) break
      const by = step(s)
      if (s.pieces) s.ut2 += by
      else s.lead += by
      ut2 = Math.max(0, ut2 - by)
    }
  }
  if (block === 'realization' || block === 'realization1k') {
    // In a taper the minutes go to the shortest session first, harder or easy,
    // so the easy rows are not built up while a short set stands alone.
    add([...rows, ...harder])
  } else {
    // Otherwise to the easy rows, and then around the main set on the harder days.
    add(rows)
    add(harder)
  }
  add(ut1Only)
  return { sessions, over: 0 }
}

const fittedText = (s: FitSession): string => {
  if (s.pieces) {
    // A row keeps the pieces it was written in while they stay equal and it is
    // an hour or more. A shorter one is rowed whole (see breakUpSteady).
    const each = s.ut2 / s.pieces
    const inPieces = s.pieces > 1 && each % 5 === 0 && (s.ut2 >= ATR_UNBROKEN_SESSION_MINUTES || s.text === `${s.pieces} x ${each}' / 1'r ${UT2_RATE}`)
    const row = inPieces ? `${s.pieces} x ${each}' / 1'r ${UT2_RATE}` : `${s.ut2}' ${UT2_RATE}`
    return s.addedUt1 > 0 ? `${row} + ${s.addedUt1}' ${UT1_RATE}` : row
  }
  if (s.lead === 0) return s.text
  // Before a session of UT1 it all goes first, easiest to hardest.
  if (!s.hard) return `${s.lead}' ${UT2_RATE} + ${s.text}`
  // Up to half an hour of steady rowing goes before the main set. More than
  // that is split: twenty minutes before, so the hard work is done fresh, and
  // the rest after.
  if (s.lead <= LEAD_MAX_MINUTES) return `${s.lead}' ${UT2_RATE} + ${s.text}`
  return `${LEAD_SPLIT_MINUTES}' ${UT2_RATE} + ${s.text} + ${s.lead - LEAD_SPLIT_MINUTES}' ${UT2_RATE}`
}

// The mix of UT1, AT, TR and AN. Each is given its share of the week's size
// by changing the number of reps, between one rep and half as many again as
// written. A zone the week has none of is added to the harder session with
// the least hard work in it, when its share is worth a set.

interface FitPart {
  zone: TrainingZone | null
  reps: number
  /** One rep, with its rest and rate. */
  body: string
  written: number
}

const ZONE_WORD = /\b(UT2|UT1|AT|TR|AN)\b/
const readPart = (text: string): FitPart => {
  const m = /^(\d+) x (.+)$/.exec(text)
  const reps = m ? Number(m[1]) : 1
  return { zone: (ZONE_WORD.exec(text)?.[1] as TrainingZone | undefined) ?? null, reps, body: m ? m[2] : text, written: reps }
}
const partText = (p: FitPart) => (p.reps === 1 ? p.body : `${p.reps} x ${p.body}`)

// One rep of a set added for a zone the week lacks, and the least minutes worth adding.
const ADDED_REP: Record<'AT' | 'TR' | 'AN', string> = { AT: "8' / 3'r AT sr24-26", TR: "2' / 2'r TR sr28-30", AN: "250m / 1'r AN sr34-36" }
const ADDED_REP_LONG_AN = "500m / 3'r AN sr32-34"
const MIN_ADDED_MINUTES: Record<'AT' | 'TR' | 'AN', number> = { AT: 8, TR: 4, AN: 3 }
const MAX_ADDED_REPS = 8

function fitMix(
  texts: FitText[],
  block: TrainingPhase | null,
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  cap: number,
  weekMinutes: number,
  restsOf: RestsOf,
): FitText[] | null {
  const total: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  const sessions: { day: number; second?: boolean; parts: FitPart[]; minutes: number; hard: number; fixed: boolean }[] = []
  for (const { day, text, second } of texts) {
    const zones = zonesOf(text)
    if (!zones) return null
    for (const z of TRAINING_ZONES) total[z] += zones[z] / 60
    const hard = HARD_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60
    sessions.push({
      day,
      second,
      parts: text.split(' + ').map(readPart),
      minutes: TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60,
      hard,
      // A day's second session is not lengthened, so it holds what it holds.
      fixed: !!second,
    })
  }
  const hard = HARD_ZONES.reduce((sum, z) => sum + total[z], 0)
  const hardShare = HARD_ZONES.reduce((sum, z) => sum + target[z], 0) / 100
  if (hard === 0 || hardShare <= 0 || hardShare >= 1) return null
  // No week is fitted to more than its sessions can hold.
  const room = sessions.reduce((sum, s) => sum + (s.fixed ? s.minutes : Math.max(cap, s.minutes)), 0)
  const size = Math.min(weekMinutes, room)
  const perRep = (body: string, zone: TrainingZone) => (zonesOf(`2 x ${body}`)?.[zone] ?? 0) / 120
  // Within a session the work goes from easiest to hardest.
  const order = (p: FitPart) => (p.zone ? TRAINING_ZONES.indexOf(p.zone) : TRAINING_ZONES.length)
  const textOf = (parts: FitPart[]) =>
    parts
      .map((part, i) => ({ part, i }))
      .sort((a, b) => order(a.part) - order(b.part) || a.i - b.i)
      .map(({ part }) => partText(part))
      .join(' + ')
  // True when these parts, with this much work and the rests between them, are no longer than a session may be.
  const within = (parts: FitPart[], minutes: number) => minutes + restsOf(textOf(parts)) <= cap + SLOT_SLACK_MINUTES

  // UT1 sets are fitted the same way, so that a long UT1 set does not take the
  // room the week's UT2 needs. UT1 is never added here: laying out the easy
  // rowing does that.
  for (const zone of ['UT1', ...HARD_ZONES] as ('UT1' | 'AT' | 'TR' | 'AN')[]) {
    const want = (size * target[zone]) / 100
    const isHard = zone !== 'UT1'
    // A single piece written without a rest cannot be made into reps.
    const parts = sessions
      .flatMap((s) => s.parts.map((part) => ({ s, part })))
      .filter(({ part }) => part.zone === zone && (part.written > 1 || part.body.includes(' / ')))
    if (parts.length > 0) {
      const each = parts.map(({ part }) => perRep(part.body, zone))
      const have = parts.reduce((sum, { part }, i) => sum + each[i] * part.reps, 0)
      if (have <= 0) continue
      parts.forEach(({ s, part }, i) => {
        if (each[i] <= 0) return
        const ideal = (want * part.reps) / have
        // A set keeps the reps it was written with unless another number is nearer its share by more than a quarter of a rep.
        const nearest = Math.abs(part.reps - ideal) <= Math.abs(Math.round(ideal) - ideal) + 0.25 ? part.reps : Math.round(ideal)
        let reps = Math.max(1, Math.min(Math.ceil(part.written * 1.5), nearest))
        // Reps are added only while the session, rests and all, stays within the longest allowed.
        let fits = part.reps
        const withReps = (n: number) => s.parts.map((other) => (other === part ? { ...part, reps: n } : other))
        while (fits < reps && within(withReps(fits + 1), s.minutes + (fits + 1 - part.reps) * each[i])) fits++
        if (reps > part.reps) reps = fits
        s.minutes += (reps - part.reps) * each[i]
        if (isHard) s.hard += (reps - part.reps) * each[i]
        part.reps = reps
      })
      continue
    }
    if (!isHard || sessions.some((s) => s.parts.some((part) => part.zone === zone))) continue
    if (want < MIN_ADDED_MINUTES[zone]) continue
    const body = zone === 'AN' && (block === 'transmutation' || block === 'realization1k') ? ADDED_REP_LONG_AN : ADDED_REP[zone]
    const each = perRep(body, zone)
    if (each <= 0) continue
    const reps = Math.max(1, Math.min(MAX_ADDED_REPS, Math.round(want / each)))
    const host = sessions
      .filter((s) => s.hard > 0 && within([...s.parts, { zone, reps, body, written: reps }], s.minutes + reps * each))
      .reduce<(typeof sessions)[number] | null>((a, b) => (!a || b.hard < a.hard ? b : a), null)
    if (!host) continue
    host.parts.push({ zone, reps, body, written: reps })
    host.minutes += reps * each
    host.hard += reps * each
  }
  return sessions.map((s) => ({ day: s.day, second: s.second, text: textOf(s.parts) }))
}

/**
 * A week fitted to `weekMinutes` of work and to the target: its reps changed
 * to the target's mix of UT1, AT, TR and AN at that size, then easy rowing
 * added or taken off to make up the rest. No session is made longer than
 * `maxSessionMinutes`, rests counted. A week with a session that is not a
 * workout comes back as it is.
 */
export function fitWeekToTarget(
  week: BuilderWeek,
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  weekMinutes: number,
  maxSessionMinutes = ATR_DEFAULT_SESSION_MINUTES,
  /** Left out = the rests each session has once its steady rowing is broken up at the usual piece length. */
  restsOf: RestsOf = (text) => restMinutes(breakUpSteady(text)),
): BuilderWeek {
  let texts: FitText[] = week.days.flatMap((sessions, day) => sessions.map((text, i) => ({ day, text, second: i > 0 })))
  if (texts.some(({ text }) => !zonesOf(text))) return week
  for (;;) {
    const mixed = fitMix(texts, week.block, target, zonesOf, maxSessionMinutes, weekMinutes, restsOf) ?? texts
    const laid = layOut(mixed, week.block, target, zonesOf, maxSessionMinutes, weekMinutes, restsOf)
    if (!laid) return week
    // Still too big with the easy rows at their shortest: a second session
    // comes off, from a harder day before an easy one, and the later first.
    const isHard = (day: number) => laid.sessions.some((s) => s.day === day && s.hard)
    const spare =
      laid.over > FIT_TOLERANCE_MINUTES
        ? texts.reduce((best, t, i) => (t.second && (best < 0 || isHard(t.day) || !isHard(texts[best].day)) ? i : best), -1)
        : -1
    if (spare < 0) {
      const days: string[][] = week.days.map(() => [])
      for (const s of laid.sessions) days[s.day].push(fittedText(s))
      return { block: week.block, days }
    }
    texts = texts.filter((_, i) => i !== spare)
  }
}

// ── The longest session ─────────────────────────────────────────────────────
// The sessions above are written for a squad with more than an hour and a
// half to train in: the steady rows run to 90 minutes of work. A coach with
// less time sets the longest session, rests counted, and a session written
// longer is cut to it before the week is fitted. Easy rowing gives way first, UT2 then UT1, and hard reps only
// when there is no easy rowing left to take: a rep off a set, or five minutes
// at a time off a single piece.

const CAP_ORDER: (TrainingZone | null)[] = ['UT2', 'UT1', 'AT', 'TR', 'AN', null]
/** A single piece is not cut shorter than this. */
const CAP_MIN_PIECE_MINUTES = 10

/** Work minutes of a session with no profile to pace it: a distance takes the assumed pace. */
function writtenMinutes(text: string): number | null {
  const intervals = parseShorthand(text)
  if (!intervals) return null
  return intervals.reduce((sum, iv) => sum + (iv.work.kind === 'duration' ? iv.work.seconds : (iv.work.meters / 500) * ASSUMED_SECONDS_PER_500M), 0) / 60
}

/** A session cut to the longest allowed. Text that is not a workout, or has nothing left to cut, comes back as it is. */
function capSession(text: string, cap: number, minutesOf: (text: string) => number | null, restsOf: RestsOf): string {
  const parts = text.split(' + ').map(readPart)
  const write = () => parts.map(partText).join(' + ')
  for (let guard = 0; guard < 60; guard++) {
    const work = minutesOf(write())
    if (work === null) break
    const minutes = work + restsOf(write())
    if (minutes <= cap + SLOT_SLACK_MINUTES) break
    let cut = false
    for (const zone of CAP_ORDER) {
      for (const part of parts.filter((p) => p.zone === zone).sort((a, b) => (minutesOf(partText(b)) ?? 0) - (minutesOf(partText(a)) ?? 0))) {
        if (part.reps > 1) {
          part.reps--
          cut = true
          break
        }
        const single = /^(\d+)'(.*)$/.exec(part.body)
        const was = single ? Number(single[1]) : 0
        const now = Math.max(CAP_MIN_PIECE_MINUTES, was - Math.ceil((minutes - cap) / 5) * 5)
        if (single && now < was) {
          part.body = `${now}'${single[2]}`
          cut = true
          break
        }
      }
      if (cut) break
    }
    if (!cut) break
  }
  return write()
}

// ── Breaks in steady rowing ─────────────────────────────────────────────────
// World Rowing's 2021 consensus on low back pain links ergometer sessions "of
// more than 30 minutes without a break" to a higher risk of back pain: over a
// long piece the lower back tires and flexes further at the catch. The figure
// is an association from surveys of rowers, not a tested cut-off, and no
// guideline gives a length for the break. The guide follows the common
// practice of a minute off the seat: no steady piece it writes is longer than
// the limit, and steady rowing joined to a set is parted from it by a minute
// where the two together would run past the limit. A session of less than an
// hour's work in all is left as written: the advice is about long sessions,
// and a single 40 or 45 minutes is not one. A coach who sets a shorter limit
// than twenty minutes wants the breaks in shorter sessions too (World Rowing's
// own example is four tens in place of a 40), so the session left whole is
// then one shorter than three pieces at the limit.

const PIECE_BREAK_SECONDS = 60
/** A session with less work than this is not broken up. */
export const ATR_UNBROKEN_SESSION_MINUTES = 60
/** The same for a piece limit: an hour, or three pieces at the limit when that is less. */
export const atrUnbrokenMinutes = (limitMinutes: number = ATR_DEFAULT_PIECE_MINUTES) => Math.min(ATR_UNBROKEN_SESSION_MINUTES, 3 * limitMinutes)
// A piece set by distance has no time until it is paced. 2:30 per 500 m is
// slower than most rowers hold in AT, so a run is not counted short.
const ASSUMED_SECONDS_PER_500M = 150

/** Minutes of steady rowing as pieces no longer than the limit, the longer ones first. */
export function steadyPieces(minutes: number, limit: number): number[] {
  if (minutes <= limit) return [minutes]
  const fewest = Math.ceil(minutes / limit)
  // Equal pieces of a whole five minutes when that takes at most one piece more.
  for (const n of [fewest, fewest + 1]) {
    if (minutes % (5 * n) === 0 && minutes / n >= 15) return Array<number>(n).fill(minutes / n)
  }
  const step = minutes % 5 === 0 && limit >= 5 ? 5 : 1
  const base = Math.floor(minutes / fewest / step) * step
  const longer = Math.round((minutes - base * fewest) / step)
  return Array.from({ length: fewest }, (_, i) => base + (i < longer ? step : 0))
}

/**
 * A session with its steady rowing broken up: UT2 and UT1 pieces longer than
 * the limit become shorter ones a minute apart, and a piece that runs straight
 * into the next gets a minute's break when the two would pass the limit.
 * A session of less work than atrUnbrokenMinutes, text that is not a
 * workout, and text that needs no change come back as they were.
 */
export function breakUpSteady(text: string, limitMinutes: number = ATR_DEFAULT_PIECE_MINUTES): string {
  const parts = text.split('+').map((part) => ({ text: part.trim(), intervals: parseShorthand(part), changed: false }))
  if (parts.some((p) => !p.intervals)) return text
  const limit = limitMinutes * 60
  const workSeconds = (iv: WorkoutInterval) =>
    iv.work.kind === 'duration' ? iv.work.seconds : (iv.work.meters / 500) * ASSUMED_SECONDS_PER_500M
  const total = parts.reduce((sum, p) => sum + p.intervals!.reduce((t, iv) => t + workSeconds(iv), 0), 0)
  if (total < atrUnbrokenMinutes(limitMinutes) * 60) return text
  const breakOf = (): WorkoutInterval['rest'] => ({ kind: 'duration', seconds: PIECE_BREAK_SECONDS })
  const split = new Set<WorkoutInterval>()
  const isPieceBreak = (rest: WorkoutInterval['rest']) =>
    rest.kind === 'duration' && rest.seconds === PIECE_BREAK_SECONDS
  for (const part of parts) {
    const ivs = part.intervals!
    const next: WorkoutInterval[] = []
    for (let i = 0; i < ivs.length; ) {
      const iv = ivs[i]
      const steady = iv.band === 'UT2' || iv.band === 'UT1'
      if (!steady || iv.work.kind !== 'duration' || iv.work.seconds <= limit || iv.work.seconds % 60 !== 0) {
        next.push(iv)
        i++
        continue
      }
      // Equal pieces already a minute apart are split as one stretch, so 3 x 25' under a
      // limit of 20 comes out as 5 x 15' and not as 15' and 10' by turns.
      const like = JSON.stringify({ ...iv, rest: null })
      let end = i
      while (
        end + 1 < ivs.length &&
        isPieceBreak(ivs[end].rest) &&
        JSON.stringify({ ...ivs[end + 1], rest: null }) === like
      ) {
        end++
      }
      const closing = ivs[end].rest
      part.changed = true
      const lengths = steadyPieces(((end - i + 1) * iv.work.seconds) / 60, limitMinutes)
      lengths.forEach((m, k) => {
        const piece: WorkoutInterval = {
          ...iv,
          work: { kind: 'duration', seconds: m * 60 },
          // The last piece keeps the rest the whole stretch was written with.
          rest: k === lengths.length - 1 && closing.kind !== 'none' ? closing : breakOf(),
        }
        split.add(piece)
        next.push(piece)
      })
      i = end + 1
    }
    part.intervals = next
  }
  const all = parts.flatMap((part) => part.intervals!.map((iv) => ({ part, iv })))
  let run = 0
  all.forEach(({ iv }, i) => {
    const seconds = workSeconds(iv)
    const before = all[i - 1]
    if (before && before.iv.rest.kind === 'none' && run + seconds > limit) {
      before.iv.rest = breakOf()
      before.part.changed = true
      run = 0
    }
    run = iv.rest.kind === 'none' ? run + seconds : 0
  })
  // A shorter last piece that ends the session is written without a break after it.
  const last = all[all.length - 1]
  const prior = all[all.length - 2]
  if (last && prior && split.has(last.iv) && split.has(prior.iv) && prior.iv.work.kind === 'duration' && last.iv.work.kind === 'duration' && prior.iv.work.seconds !== last.iv.work.seconds) {
    last.iv.rest = { kind: 'none' }
  }
  if (!parts.some((p) => p.changed)) return text
  const written = parts.map((p) => (p.changed ? formatShorthand({ intervals: p.intervals! }) : p.text))
  return written.some((w) => w === null) ? text : written.join(' + ')
}

// ── Variety in steady rowing ────────────────────────────────────────────────
// An hour of UT2 at one rate is dull, and dull rowing gets skipped or rowed
// badly. The guide can write its plain UT2 rows three other ways, taking them
// in turn so no two easy rows in a week are alike. All of them are the same
// UT2 work: the target split does not change, only what the rower does with it.
//
//   rate      the rate steps up through each ten minutes: 5' at 18, 3' at 20,
//             2' at 22. At a fixed split a higher rate is a lighter stroke.
//   drills    two minutes of a technical drill at rate 18 at every ten-minute
//             mark of a piece, a different drill each time.
//   distance  each piece set in metres, the nearest 500 m to its minutes at
//             this rower's UT2 pace.
//
// Only rows that are all easy are changed. Steady rowing before or after a
// harder set is left plain, and so is a test week.

export type SteadyVariation = 'rate' | 'drills' | 'distance'
export const STEADY_VARIATIONS: SteadyVariation[] = ['rate', 'drills', 'distance']

const RATE_STEPS = "5' sr18 + 3' sr20 + 2' sr22"
const RATE_STEPS_MINUTES = 10
const DRILL_EVERY_MINUTES = 10
const DRILL_MINUTES = 2
export const STEADY_DRILLS = ['pause at body over', 'legs only', 'pause at half slide', 'feet out', 'eyes closed, 10 strokes at a time']

// A UT2 piece or set of pieces as the guide writes it.
const PLAIN_UT2 = /^(?:(\d+) x )?(\d+)'(?: \/ (\d+)'r)? UT2 sr18-20$/

interface PlainRow {
  count: number
  minutes: number
  /** Minutes of rest after each piece; 0 for none. */
  rest: number
}

const readPlain = (part: string): PlainRow | null => {
  const m = PLAIN_UT2.exec(part)
  return m ? { count: m[1] ? Number(m[1]) : 1, minutes: Number(m[2]), rest: m[3] ? Number(m[3]) : 0 } : null
}

const restText = (rest: number) => (rest > 0 ? ` / ${rest}'r` : '')

function rateSteps({ count, minutes, rest }: PlainRow): string | null {
  const reps = Math.floor(minutes / RATE_STEPS_MINUTES)
  const over = minutes - reps * RATE_STEPS_MINUTES
  if (reps === 0) return null
  if (count === 1 && rest === 0 && over === 0) return `${reps > 1 ? `${reps} x ` : ''}(${RATE_STEPS}) UT2`
  const steps = reps > 1 ? `${reps} x (${RATE_STEPS})` : RATE_STEPS
  // Minutes left over after the last full step are rowed at the lowest rate.
  const piece = over > 0 ? `${steps} + ${over}' sr18` : steps
  return `${count > 1 ? `${count} x ` : ''}(${piece})${restText(rest)} UT2`
}

function withDrills(rows: PlainRow[], firstDrill: number): string | null {
  if (rows.every((r) => r.minutes < DRILL_EVERY_MINUTES + DRILL_MINUTES)) return null
  let drill = firstDrill
  const pieces: string[] = []
  for (const { count, minutes, rest } of rows) {
    for (let c = 0; c < count; c++) {
      const lead = Math.min(DRILL_EVERY_MINUTES, minutes)
      const segments: { minutes: number; drill?: string }[] = [{ minutes: lead }]
      let at = lead
      while (at + DRILL_MINUTES <= minutes) {
        segments.push({ minutes: DRILL_MINUTES, drill: STEADY_DRILLS[drill++ % STEADY_DRILLS.length] })
        at += DRILL_MINUTES
        const steady = Math.min(DRILL_EVERY_MINUTES - DRILL_MINUTES, minutes - at)
        if (steady > 0) segments.push({ minutes: steady })
        at += steady
      }
      pieces.push(
        segments
          .map((seg, i) => `${seg.minutes}'${i === segments.length - 1 ? restText(rest) : ''}${seg.drill ? ` sr18 [${seg.drill}]` : ''}`)
          .join(' + '),
      )
    }
  }
  return `(${pieces.join(' + ')}) ${UT2_RATE}`
}

function byDistance({ count, minutes, rest }: PlainRow, secondsPer500: number, limitMinutes: number): string | null {
  if (!(secondsPer500 > 0)) return null
  let meters = Math.round((minutes * 60) / secondsPer500) * 500
  // A piece that was within the limit on unbroken rowing stays within it.
  if (minutes <= limitMinutes && (meters / 500) * secondsPer500 > limitMinutes * 60) meters -= 500
  if (meters < 1000) return null
  return `${count > 1 ? `${count} x ` : ''}${meters / 1000}k${restText(rest)} ${UT2_RATE}`
}

/** True when the session is all easy rowing with a plain UT2 row in it: one the guide may change up. */
export function isPlainSteady(text: string): boolean {
  const parts = text.split(' + ')
  return parts.some((p) => readPlain(p)) && !parts.some((p) => /\b(AT|TR|AN)\b/.test(p) || !parseShorthand(p))
}

/**
 * A plain steady session written one of the other ways. `firstDrill` is which
 * drill a drills session opens with, and `secondsPer500` the rower's UT2 pace,
 * which a session by distance needs. Text that is not a plain steady session,
 * or that the variation cannot be made of, comes back as it was.
 */
export function varySteady(
  text: string,
  variation: SteadyVariation,
  { firstDrill = 0, secondsPer500 = 0, limitMinutes = ATR_DEFAULT_PIECE_MINUTES }: { firstDrill?: number; secondsPer500?: number; limitMinutes?: number } = {},
): string {
  if (!isPlainSteady(text)) return text
  const parts = text.split(' + ')
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const row = readPlain(parts[i])
    if (!row) {
      out.push(parts[i])
      continue
    }
    if (variation === 'drills') {
      // UT2 sets side by side are one run of pieces, so the drills carry on through them.
      const rows = [row]
      while (i + 1 < parts.length && readPlain(parts[i + 1])) rows.push(readPlain(parts[++i])!)
      out.push(withDrills(rows, firstDrill) ?? parts.slice(i - rows.length + 1, i + 1).join(' + '))
      continue
    }
    out.push((variation === 'rate' ? rateSteps(row) : byDistance(row, secondsPer500, limitMinutes)) ?? parts[i])
  }
  return out.join(' + ')
}

// ── Another way to row an AT or TR session ──────────────────────────────────
// The ladders, pyramids and castles of a traditional erg plan. There the rate
// was stepped and the pace went with it, so the steps were steps of intensity.
// Here each step is given its zone outright: an AT piece steps through UT1, AT
// and TR, and a TR piece through AT, TR and AN. The piece keeps its length and
// its rest, but not its time in zone: each step counts toward the zone it is
// rowed in, and the rower is shown that before choosing.
//   ladder    up through the three zones, most of the piece in the lower two
//   pyramid   up through the three zones and back down
//   castle    under and over, turn about. An AT piece goes 4% of AT power
//             either side of its target (over-unders), which stays inside
//             the AT zone and averages the planned pace. A TR piece has no
//             fixed target to stand either side of, so it alternates AT and AN.
// Each is written under a short heading, since the steps make a long line.

export type SteppedShape = 'ladder' | 'pyramid' | 'castle'
export const STEPPED_SHAPES: SteppedShape[] = ['ladder', 'pyramid', 'castle']

const STEP_ZONES: Record<'AT' | 'TR', [TrainingZone, TrainingZone, TrainingZone]> = {
  AT: ['UT1', 'AT', 'TR'],
  TR: ['AT', 'TR', 'AN'],
}
/**
 * The rate written beside each step: two beats a zone, as the old rate ladders
 * went. These are for a 2K race rate of 32, which puts AT, TR and AN at 6
 * under, 2 under and 2 over it. They are moved for another race rate.
 */
const STEP_RATE: Record<TrainingZone, number> = { UT2: 20, UT1: 22, AT: 26, TR: 30, AN: 34 }
/** An AT castle's under and over, as percent of the AT target power. The AT zone reaches 5% either side. */
export const CASTLE_UNDER_PERCENT = 96
export const CASTLE_OVER_PERCENT = 104
const CASTLE_AT_STEPS = [`${CASTLE_UNDER_PERCENT}% AT sr24`, '', `${CASTLE_OVER_PERCENT}% AT sr28`]
/** A piece shorter than this has no room for steps. */
export const STEPPED_MIN_SECONDS = 300
export const STEPPED_MIN_METERS = 1000

type Rung = { level: 0 | 1 | 2; units: number }

// The steps of one piece of `n` units (half or whole minutes, or 100 m).
// `block` is the length of a castle's steps.
function rungsOf(shape: SteppedShape, n: number, block: number): Rung[] {
  if (shape === 'ladder') {
    const low = Math.round(0.4 * n)
    const top = Math.max(1, Math.round(0.2 * n))
    return [{ level: 0, units: low }, { level: 1, units: n - low - top }, { level: 2, units: top }]
  }
  if (shape === 'pyramid') {
    // A fifth each, with what is left over shared between the two ends, or given to the top when it is odd.
    const fifth = Math.round(n / 5)
    let top = fifth
    let ends = n - 3 * fifth
    if (ends % 2 !== 0) {
      top++
      ends--
    }
    return [
      { level: 0, units: ends / 2 },
      { level: 1, units: fifth },
      { level: 2, units: top },
      { level: 1, units: fifth },
      { level: 0, units: ends / 2 },
    ]
  }
  const count = Math.floor(n / block)
  const rungs: Rung[] = []
  for (let i = 0; i < count; i++) rungs.push({ level: i % 2 === 0 ? 0 : 2, units: block })
  // Units over go on the end of the last step.
  rungs[rungs.length - 1].units += n - count * block
  return rungs
}

// One piece written as its steps, or null when it is too short or an odd length.
function steppedPiece(work: Rep, home: 'AT' | 'TR', shape: SteppedShape, raceRate: number): string | null {
  let unit: number
  let n: number
  let block: number
  if (work.kind === 'duration') {
    if (work.seconds < STEPPED_MIN_SECONDS || work.seconds % 30 !== 0) return null
    unit = work.seconds >= 600 && work.seconds % 60 === 0 ? 60 : 30
    n = work.seconds / unit
    block = (work.seconds >= 480 ? 120 : 60) / unit
  } else {
    if (work.meters < STEPPED_MIN_METERS || work.meters % 100 !== 0) return null
    unit = 100
    n = work.meters / unit
    block = Math.max(1, Math.round(n / 5))
  }
  const rungs = rungsOf(shape, n, block)
  if (rungs.length < 2 || rungs.some((r) => r.units <= 0)) return null
  const write = ({ level, units }: Rung) => {
    const zone = STEP_ZONES[home][level]
    const length: Rep = work.kind === 'duration' ? { kind: 'duration', seconds: units * unit } : { kind: 'distance', meters: units * unit }
    const step = `${lengthText(length)} ${shape === 'castle' && home === 'AT' ? CASTLE_AT_STEPS[level] : `${zone} sr${STEP_RATE[zone]}`}`
    return ratesForRaceRate(step, raceRate)
  }
  const texts = rungs.map(write)
  // A castle's steps repeat in pairs, so they are written once and counted.
  let pairs = 0
  while (pairs * 2 + 1 < texts.length && texts[pairs * 2] === texts[0] && texts[pairs * 2 + 1] === texts[1]) pairs++
  if (pairs < 2) return texts.join(' + ')
  return [`${pairs} x (${texts[0]} + ${texts[1]})`, ...texts.slice(pairs * 2)].join(' + ')
}

/**
 * A session with its AT and TR pieces written as ladders, pyramids or
 * castles under a short heading, and everything else in it left as it was. Null when no piece can
 * be stepped: there is no plain AT or TR piece of five minutes or 1000 m and
 * up, or the session holds something shorthand cannot say.
 */
export function steppedSession(
  intervals: ReadonlyArray<WorkoutInterval>,
  shape: SteppedShape,
  raceRate: number = DEFAULT_RACE_RATE,
): string | null {
  const all = [...intervals]
  const parts: string[] = []
  const heading: string[] = []
  for (const g of groupIntervals(all)) {
    const members = all.slice(g.startIdx, g.startIdx + g.count)
    const iv = g.interval
    const home = iv.band === 'AT' ? 'AT' : iv.zoneCap === 'TR' ? 'TR' : null
    const plain = members.every(
      (m) => !m.notes?.trim() && m.cpPercent == null && m.effortPercent == null && m.lockedWbalPercent == null && m.rest.kind === iv.rest.kind,
    )
    const steps = home && plain ? steppedPiece(iv.work, home, shape, raceRate) : null
    if (!steps) {
      const kept = formatShorthand({ intervals: members })
      if (!kept) return null
      parts.push(kept)
      continue
    }
    heading.push(`${g.count > 1 ? `${g.count} x ` : ''}${lengthText(iv.work)} ${home} ${shape}`)
    const rest = iv.rest.kind === 'duration' ? ` / ${lengthText(iv.rest)}r` : ''
    parts.push(g.count > 1 || rest ? `${g.count > 1 ? `${g.count} x ` : ''}(${steps})${rest}` : steps)
  }
  if (heading.length === 0) return null
  // The heading names the stepped pieces; anything else in the session is "and more".
  return withTitle(`${heading.join(' + ')}${heading.length < parts.length ? ' and more' : ''}`, parts.join(' + '))
}

// The week of a test or race is laid out backwards from the day itself, and
// around what the test already supplies. A 2K or a race is several minutes of
// AN, so the week's harder session is TR. A 6K is over twenty minutes of TR,
// so the harder session is AT instead, and TR still ends up above the block's
// target: in so short a week the 6K alone is more than the target's share.
// A 1K is three to four minutes of AN: its week has race-pace 500s in place
// of the 1ks and no AT, only a few minutes of UT1 before the last 250s.
// Entries are [days before the test, session], the most dispensable last.
const TEST_WEEK: Record<'2k' | '6k' | '1k', [number, string][]> = {
  '2k': [
    [1, "20' UT2 sr18-20"],
    [2, "12' / 3'r AT sr26-28 + 4 x 250m / 2'r AN sr36-38"],
    [4, "3 x 1k / 5'r TR sr30-32"],
    [5, "45' UT2 sr18-20"],
    [3, "30' UT2 sr18-20 + 15' UT1 sr20-22"],
  ],
  '6k': [
    [1, "20' UT2 sr18-20"],
    [2, "30' / 3'r UT2 sr18-20 + 4 x 250m / 2'r AN sr36-38"],
    [4, "2 x 10' / 4'r AT sr26-28"],
    [5, "45' UT2 sr18-20"],
    [3, "30' UT2 sr18-20 + 15' UT1 sr20-22"],
  ],
  '1k': [
    [1, "20' UT2 sr18-20"],
    [2, "10' UT1 sr20-22 + 4 x 250m / 2'r AN sr38-40"],
    [4, "4 x 500m / 4'r AN sr34-36"],
    [5, "45' UT2 sr18-20"],
    [3, "30' UT2 sr18-20 + 15' UT1 sr20-22"],
  ],
}

type TestKind = keyof typeof TEST_WEEK

// The run-in is counted back from the test, the sessions that matter most
// first. One whose day is off, or taken, moves to the nearest earlier day that
// is free, so a squad that ergs three days a week still gets its sharpening.
function testWeek(test: string, kind: TestKind, testDay: number, sessionsPerWeek: number, off: number[]): BuilderWeek {
  const week = emptyWeek(kind === '1k' ? 'realization1k' : 'realization')
  week.days[testDay] = [test]
  let left = sessionsPerWeek - 1
  for (const [before, session] of TEST_WEEK[kind]) {
    if (left === 0) break
    let day = testDay - before
    while (day >= 0 && (off.includes(day) || week.days[day].length > 0)) day--
    if (day < 0) continue
    week.days[day] = [session]
    left--
  }
  return week
}

// A test early in the week has its run-in in the week before. The six days
// before the test hold the run-in's sessions and otherwise only easy rowing,
// so the test is one of no more than three hard sessions in its seven days.
function easeIntoTest(before: BuilderWeek, kind: TestKind, testDay: number, off: number[]): void {
  for (let d = Math.max(0, testDay + 1); d < 7; d++) {
    if (off.includes(d) || before.days[d].length === 0) continue
    const planned = TEST_WEEK[kind].find(([offset]) => testDay + 7 - offset === d)
    before.days[d] = [planned ? planned[1] : "40' UT2 sr18-20"]
  }
}

/**
 * A whole plan from the guide's answers. With `fit`, each week but a test
 * week is fitted to its block's size and target. Steady rowing is written in pieces no
 * longer than `maxPieceMinutes`, in sessions of an hour or more (see breakUpSteady),
 * and plain UT2 rows are changed up as `steadyVariety` allows (see varySteady). The last cycle ends on the chosen
 * final day. An earlier one ends on its test (see MidTest), on the Saturday
 * of its last week, or on a taper week when there is none.
 */
export function generateAtrPlan(options: AtrOptions, fit?: AtrFit): BuilderPlan {
  const weeks = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_WEEKS, Math.round(options.weeks)))
  // The coach's own days, or a number of sessions for the guide to find days for.
  const given = options.sessionDays
    ? WEEK.map((d) => Math.max(0, Math.min(ATR_MAX_SESSIONS_A_DAY, Math.round(options.sessionDays![d] ?? 0) || 0)))
    : null
  const own = given && given.some((n) => n > 0) ? given : null
  const sessions = own
    ? own.reduce((sum, n) => sum + n, 0)
    : Math.max(ATR_MIN_SESSIONS, Math.min(ATR_MAX_SESSIONS, Math.round(options.sessionsPerWeek ?? 6)))
  const off = own ? WEEK.filter((d) => own[d] === 0) : validDays(options.daysOff ?? [options.restDay ?? 6])
  const days = own ? WEEK.filter((d) => own[d] > 0) : ergDays(sessions, off)
  const seconds = own ? WEEK.filter((d) => own[d] > 1) : undefined
  // A cycle's own test is on the Saturday, or on the last training day of the week when Saturday is off.
  const midTestDay = days.includes(5) ? 5 : days[days.length - 1]
  const start = addDays(mondayOf(options.endDate), -(weeks - 1) * 7)
  const blocks = atrBlocks(weeks, options.cycleWeeks)
  const midTests = atrMidTests(atrCycles(weeks, options.cycleWeeks).length, options.finalDay, options.midTest)
  let cycle = 0
  // Working out a session's paces is slow and the same texts come round often.
  const seen = new Map<string, Record<TrainingZone, number> | null>()
  const zonesOf = (text: string) => {
    if (!seen.has(text)) seen.set(text, fit!.zonesOf(text))
    return seen.get(text)!
  }
  // A session's work minutes: paced for the rower when there is a profile.
  const minutesOf = (text: string): number | null => {
    if (!fit) return writtenMinutes(text)
    const zones = zonesOf(text)
    return zones ? TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60 : null
  }
  const oneK = isOneK(options.finalDay)
  const cap = Math.max(
    ATR_MIN_SESSION_MINUTES,
    Math.min(ATR_MAX_SESSION_MINUTES, Math.round(options.maxSessionMinutes ?? ATR_DEFAULT_SESSION_MINUTES)),
  )
  const piece = Math.max(
    ATR_MIN_PIECE_MINUTES,
    Math.min(ATR_MAX_PIECE_MINUTES, Math.round(options.maxPieceMinutes ?? ATR_DEFAULT_PIECE_MINUTES)),
  )
  // The rests a session has once its steady rowing is broken up, which count toward how long it takes.
  const rests = new Map<string, number>()
  const restsOf = (text: string): number => {
    if (!rests.has(text)) rests.set(text, restMinutes(breakUpSteady(text, piece)))
    return rests.get(text)!
  }
  // The biggest week: what the coach set, or else what fits the sessions, and no more than they hold.
  const asked = Number.isFinite(options.weekMinutes) ? Math.round(options.weekMinutes!) : atrDefaultWeekMinutes(sessions, days.length, cap, piece)
  const full = Math.min(atrWeekRoomMinutes(sessions, days.length, cap, piece), Math.max(ATR_MIN_WEEK_MINUTES, asked))
  const volumes = fit?.volumes ?? PHASE_VOLUMES
  const out: BuilderWeek[] = []
  const testWeeks = new Set<number>()
  let weekOfBlock = 0
  blocks.forEach((block, w) => {
    weekOfBlock = w > 0 && blocks[w - 1] === block ? weekOfBlock + 1 : 0
    const cycleEnds = block === 'realization' && blocks[w + 1] !== 'realization'
    const last = w === blocks.length - 1
    const mid = cycleEnds && !last ? midTests[cycle++] : null
    // A cycle that ends without a test finishes on an ordinary taper week.
    if (cycleEnds && (last || mid)) {
      const testDay = last ? daysBetween(addDays(start, w * 7), options.endDate) : midTestDay
      const race = options.finalDay === 'Race' || options.finalDay === '1k race'
      const test = last ? (race ? 'Race day' : options.finalDay) : mid!
      const kind: TestKind = last ? (oneK ? '1k' : options.finalDay === '6k test' ? '6k' : '2k') : test === '6k test' ? '6k' : '2k'
      if (w > 0) easeIntoTest(out[w - 1], kind, testDay, off)
      // A test week is not fitted, but its rows keep to the longest session like any other.
      const tested = testWeek(test, kind, testDay, sessions, off)
      out.push({ ...tested, days: tested.days.map((day) => day.map((text) => capSession(text, cap, minutesOf, restsOf))) })
      testWeeks.add(w)
      return
    }
    // The last realization block sharpens for the final day's distance.
    const sharpenFor1k = oneK && block === 'realization' && !blocks.slice(w).includes('accumulation')
    const phase: TrainingPhase = sharpenFor1k ? 'realization1k' : block
    const written = atrWeek(phase, weekOfBlock, sessions, days, seconds)
    const week = { ...written, days: written.days.map((day) => day.map((text) => capSession(text, cap, minutesOf, restsOf))) }
    out.push(fit ? fitWeekToTarget(week, fit.targets[phase], zonesOf, (full * volumes[phase]) / 100, cap, restsOf) : week)
  })
  // Last of all, so the weeks are fitted as whole rows and then broken up.
  const broken = out.map((week) => ({ ...week, days: week.days.map((day) => day.map((text) => breakUpSteady(text, piece))) }))
  // A session by distance needs the rower's UT2 pace, so it is left out without a profile.
  const tenK = fit ? zonesOf('10k UT2 sr18-20') : null
  const secondsPer500 = tenK ? TRAINING_ZONES.reduce((sum, z) => sum + tenK[z], 0) / 20 : 0
  const variety = STEADY_VARIATIONS.filter((v) => options.steadyVariety?.includes(v) && (v !== 'distance' || secondsPer500 > 0))
  const shapes = STEPPED_SHAPES.filter((v) => options.hardVariety?.includes(v))
  // One AT or TR session a week is written as a ladder, pyramid or castle: the
  // shapes in turn from week to week, and a different one of the week's
  // sessions each time. The rest stay plain, as do the taper and test weeks,
  // where the work is at race pace. Done after the weeks are fitted, so a
  // ladder or pyramid moves some of that session's minutes off the target.
  const stepped = (weeks: BuilderWeek[]): BuilderWeek[] => {
    if (shapes.length === 0) return weeks
    let turn = 0
    return weeks.map((week, w) => {
      if (testWeeks.has(w) || (week.block !== 'accumulation' && week.block !== 'transmutation')) return week
      const able: [number, number, string][] = []
      week.days.forEach((day, d) =>
        day.forEach((text, i) => {
          const intervals = parseShorthand(text)
          const written = intervals && steppedSession(intervals, shapes[turn % shapes.length], options.raceRate)
          if (written) able.push([d, i, written])
        }),
      )
      if (able.length === 0) return week
      const [d, i, written] = able[turn++ % able.length]
      return { ...week, days: week.days.map((day, dd) => (dd === d ? day.map((text, ii) => (ii === i ? written : text)) : day)) }
    })
  }
  // The rates are moved for the rower before the steps are written, which are given theirs as they are made.
  const rated = (weeks: BuilderWeek[]): BuilderWeek[] =>
    weeks.map((week) => ({ ...week, days: week.days.map((day) => day.map((text) => ratesForRaceRate(text, options.raceRate))) }))
  if (variety.length === 0) return { start, weeks: stepped(rated(broken)) }
  // The drills run on from one drills session to the next, so a short session does not always get the same ones.
  let drill = 0
  const varied = broken.map((week, w) => {
    if (testWeeks.has(w)) return week
    // Each week starts one further round the list, so a given day's row changes from week to week.
    let turn = w
    return {
      ...week,
      days: week.days.map((day) =>
        day.map((text) => {
          if (!isPlainSteady(text)) return text
          const written = varySteady(text, variety[turn++ % variety.length], { firstDrill: drill, secondsPer500, limitMinutes: piece })
          drill += written.split('[').length - 1
          return written
        }),
      ),
    }
  })
  return { start, weeks: stepped(rated(varied)) }
}
