import { addDays, daysBetween, mondayOf, planDayMap, planWeek, type TrainingPlan } from './plan'
import { TRAINING_ZONES, type TrainingZone } from './pacing'
import { PHASE_LABEL, type PhaseTargets, type TrainingPhase } from './review'
import { formatShorthand, parseShorthand } from './shorthand'
import type { WorkoutInterval } from './workouts'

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
}

export function emptyWeek(block: TrainingPhase | null = null): BuilderWeek {
  return { block, days: Array.from({ length: 7 }, () => []) }
}

export function emptyBuilderPlan(start: string, weeks = 4): BuilderPlan {
  return { start: mondayOf(start), weeks: Array.from({ length: weeks }, () => emptyWeek()) }
}

const clean = (text: string) => text.replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()

/** The plan as rows: Date, Block, then one column per session. */
export function builderToRows(plan: BuilderPlan): string[][] {
  const width = Math.max(1, ...plan.weeks.flatMap((w) => w.days.map((d) => d.map(clean).filter(Boolean).length)))
  const head = ['Date', 'Block', ...Array.from({ length: width }, (_, i) => (i === 0 ? 'Session' : `Session ${i + 1}`))]
  const rows: string[][] = [head]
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
  return { start, weeks }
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
  /** Erg sessions in a full week. */
  sessionsPerWeek: number
  /** The day with nothing planned: 0 = Monday … 6 = Sunday. */
  restDay: number
  finalDay: FinalDay
  /** The longest one cycle may run, in weeks. Left out = ATR_MAX_CYCLE_WEEKS. */
  cycleWeeks?: number
  /** The test that ends each earlier cycle. Left out = 'alternate'. */
  midTest?: MidTest
  /** The most work time one session may be given when weeks are fitted to the targets. */
  maxSessionMinutes?: number
  /** The longest the guide has a rower row without a break. Left out = ATR_DEFAULT_PIECE_MINUTES. */
  maxPieceMinutes?: number
  /** Ways the guide may change up its plain UT2 rows, taken in turn. Left out or empty = every row plain. */
  steadyVariety?: SteadyVariation[]
}

/** What the guide needs to fit each week to its block's target time in zone. */
export interface AtrFit {
  targets: PhaseTargets
  /** Work seconds in each zone for a session as written, for this rower; null when it is not a workout. */
  zonesOf: (text: string) => Record<TrainingZone, number> | null
}

export const ATR_MIN_SESSION_MINUTES = 45
export const ATR_MAX_SESSION_MINUTES = 120
export const ATR_DEFAULT_SESSION_MINUTES = 90

export const ATR_MIN_PIECE_MINUTES = 20
export const ATR_MAX_PIECE_MINUTES = ATR_MAX_SESSION_MINUTES
export const ATR_DEFAULT_PIECE_MINUTES = 20
/** The piece length World Rowing's 2021 consensus ties to more back pain when rowed without a break. */
export const ATR_BACK_PAIN_PIECE_MINUTES = 30

export const ATR_MIN_WEEKS = 3
export const ATR_MAX_WEEKS = 36
export const ATR_MIN_SESSIONS = 3
export const ATR_MAX_SESSIONS = 10
/** One accumulation, transmutation and realization run no longer than this. */
export const ATR_MAX_CYCLE_WEEKS = 12

/**
 * Training load by stage of Rowing Canada's athlete development pathway. The
 * guide can take its sessions a week from a stage instead of a typed number.
 * `sessions` is the stage's range of rows or ergs a week and `preset` the
 * number the guide starts from: the middle of the range, held to what the
 * guide can lay out. Strength and cross-training are shown, not planned.
 */
export interface RcaStage {
  id: string
  name: string
  /** Who is usually at this stage, where that is known. */
  who?: string
  sessions: [number, number]
  preset: number
  hours: string
  strength: string
  cross: string
  peaks: string
}

export const RCA_STAGES: RcaStage[] = [
  { id: 't2t', name: 'Train to Train', sessions: [3, 5], preset: 4, hours: '6 to 8 hours of rowing', strength: '0 to 2 strength sessions', cross: '1 to 2 other sports', peaks: 'one peak a year' },
  { id: 'l2c', name: 'Learn to Compete', who: 'junior, JV or novice university rowers', sessions: [5, 7], preset: 6, hours: '8 to 10 hours of rowing', strength: '2 to 3 strength sessions', cross: '1 to 2 cross-training sessions', peaks: 'one peak a year' },
  { id: 't2c', name: 'Train to Compete', who: 'varsity rowers', sessions: [6, 10], preset: 8, hours: '9 to 15 hours of rowing', strength: '2 to 4 strength sessions', cross: '2 to 4 cross-training sessions', peaks: 'two peaks a year' },
  { id: 't2w', name: 'Train to Win', who: 'national team, training for the next Olympics', sessions: [10, 18], preset: ATR_MAX_SESSIONS, hours: '18 to 28 hours of training in all', strength: '2 to 3 strength sessions', cross: 'no cross-training listed', peaks: 'peaks set by goals' },
]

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

const UT2_STEADY = ["3 x 20' / 1' UT2 r18-20", "3 x 25' / 1' UT2 r18-20", "3 x 30' / 1' UT2 r18-20"]
const UT2_LONG = ["60' UT2 r18-20", "70' UT2 r18-20", "80' UT2 r18-20", "90' UT2 r18-20"]
const UT2_SECOND = "40' UT2 r18-20"

const REALIZATION_AT = ["2 x 10' / 4' AT r26-28", "2 x 8' / 4' AT r26-28"]

const QUALITY: Record<TrainingPhase, string[][]> = {
  // Each harder session ends with a few minutes of faster rowing, so the
  // base block keeps a touch of speed: about 2% of the week in TR and 1% in AN.
  accumulation: [
    ["2 x 20' / 5' UT1 r20-22", "3 x 20' / 5' UT1 r20-22", "2 x 30' / 5' UT1 r20-22", "3 x 25' / 5' UT1 r20-22"].map(
      (s) => `${s} + 3 x 2' / 2' TR r28-30`,
    ),
    ["3 x 10' / 4' AT r24-26", "3 x 12' / 4' AT r24-26", "4 x 10' / 3' AT r24-26", "3 x 15' / 5' AT r24-26"].map(
      (s) => `${s} + 4 x 250m / 2' AN r34-36`,
    ),
  ],
  transmutation: [
    ["4 x 2k / 5' AT r24-26", "3 x 3k / 6' AT r24-26", "5 x 2k / 5' AT r24-26", "4 x 3k / 6' AT r24-26"],
    ["5 x 5' / 5' TR r28-30", "4 x 1500m / 5' TR r28-30", "6 x 1k / 4' TR r28-30", "5 x 1500m / 5' TR r28-30"],
    // Three minutes of rest: with two, slower and less trained rowers cannot
    // hold 2K pace across the set, and the session is no longer AN for them.
    ["6 x 500m / 3' AN r32-34", "8 x 500m / 3' AN r32-34", "10 x 500m / 3' AN r32-34"],
  ],
  // Short and sharp. In the final week the third of these gives way to the test.
  realization: [
    ["4 x 1k / 5' TR r30-32", "3 x 1k / 5' TR r30-32"],
    REALIZATION_AT,
    ["6 x 250m / 2' AN r36-38", "4 x 250m / 2' AN r36-38"],
  ],
  // Before a 1K. The event is about half the length of a 2K and more
  // anaerobic, so the race-pace session is 500s at AN in place of 1ks at TR.
  realization1k: [
    ["6 x 500m / 3' AN r34-36", "4 x 500m / 3' AN r34-36"],
    REALIZATION_AT,
    ["6 x 250m / 2' AN r38-40", "4 x 250m / 2' AN r38-40"],
  ],
}

const taperEasy = (i: number, slot: number) =>
  at(
    i === 0
      ? ["50' UT2 r18-20", "2 x 10' / 3' UT1 r20-22", "45' UT2 r18-20"]
      : ["45' UT2 r18-20", "15' UT1 r20-22", "30' UT2 r18-20"],
    slot,
  )

const EASY: Record<TrainingPhase, (i: number, slot: number) => string> = {
  // Alternating steady intervals and one long piece, both growing through the block.
  accumulation: (i, slot) => (slot % 2 === 0 ? at(UT2_STEADY, i) : at(UT2_LONG, i)),
  // One of the easier days is UT1, which the harder sessions here do not
  // cover. It goes first, on the day after the rest day: UT1 is above LT1, so
  // it is not recovery, and the days between the harder sessions stay UT2.
  transmutation: (_, slot) => at(["2 x 20' / 5' UT1 r20-22", "3 x 25' / 1' UT2 r18-20", "70' UT2 r18-20"], slot),
  realization: taperEasy,
  realization1k: taperEasy,
}

/** How many of a week's sessions are the block's harder ones. */
export function qualityCount(block: TrainingPhase, sessionsPerWeek: number): number {
  const wanted = block === 'accumulation' ? (sessionsPerWeek >= 4 ? 2 : 1) : sessionsPerWeek >= 5 ? 3 : 2
  return Math.max(1, Math.min(wanted, sessionsPerWeek - 1, QUALITY[block].length))
}

// Where the harder sessions go among the training days, so that an easy day
// or the rest day sits between them.
const QUALITY_SLOTS: Record<number, number[]> = { 1: [2], 2: [1, 4], 3: [1, 3, 5] }
// The order easy sessions fill the days that are left.
const EASY_ORDER = [0, 2, 4, 5, 3, 1]

function atrWeek(block: TrainingPhase, weekOfBlock: number, sessionsPerWeek: number, restDay: number): BuilderWeek {
  const week = emptyWeek(block)
  const training = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== restDay)
  const q = qualityCount(block, sessionsPerWeek)
  const qualitySlots = QUALITY_SLOTS[q]
  qualitySlots.forEach((slot, i) => week.days[training[slot]].push(at(QUALITY[block][i], weekOfBlock)))
  let left = sessionsPerWeek - q
  let easy = 0
  for (const slot of EASY_ORDER) {
    if (left === 0) break
    if (qualitySlots.includes(slot)) continue
    week.days[training[slot]].push(EASY[block](weekOfBlock, easy++))
    left--
  }
  // More sessions than days: a second, short steady row on the easy days.
  for (const slot of EASY_ORDER) {
    if (left === 0) break
    if (qualitySlots.includes(slot)) continue
    week.days[training[slot]].push(UT2_SECOND)
    left--
  }
  return week
}

// ── Fitting a week to its block's target ────────────────────────────────────
// The block's harder sessions are kept as written, and they set the size of
// the week: if AT, TR and AN are to be a quarter of the rowing, the week is
// four times as long as its hard work. The easy minutes that takes are added
// to the easy rows first, then to the harder days as steady rowing around the
// main set, never taking a session past the longest the coach allows. When
// that is not enough room, a rep comes off a harder session and the sum is
// done again. A week that is already easier than its target is left alone:
// the guide adds easy rowing, it does not take it away.

const HARD_ZONES: TrainingZone[] = ['AT', 'TR', 'AN']
const UT2_RATE = 'UT2 r18-20'
const UT1_RATE = 'UT1 r20-22'
// Easy minutes still owed after which the week counts as fitted.
const FIT_TOLERANCE_MINUTES = 10
const MIN_REPS = 1
const LEAD_MAX_MINUTES = 30
const LEAD_SPLIT_MINUTES = 20

const UT2_SINGLE = /^(\d+)' UT2 r18-20$/
const UT2_PIECES = /^(\d+) x (\d+)' \/ 1' UT2 r18-20$/

interface FitSession {
  day: number
  text: string
  /** Work minutes as written. */
  minutes: number
  hard: boolean
  /** For a plain UT2 row: how many pieces it is in, and its minutes. */
  pieces: number | null
  ut2: number
  addedUt1: number
  /** Steady minutes put before a harder session. */
  lead: number
}

function layOut(
  texts: { day: number; text: string }[],
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  cap: number,
  /** The week's work minutes as first written: fitting never leaves it smaller. */
  floor: number,
): { sessions: FitSession[]; short: number; tooHard: boolean } | null {
  const total: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  const sessions: FitSession[] = []
  for (const { day, text } of texts) {
    const zones = zonesOf(text)
    if (!zones) return null
    for (const z of TRAINING_ZONES) total[z] += zones[z] / 60
    const single = UT2_SINGLE.exec(text)
    const pieces = UT2_PIECES.exec(text)
    sessions.push({
      day,
      text,
      minutes: TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60,
      hard: HARD_ZONES.some((z) => zones[z] > 0),
      pieces: single ? 1 : pieces ? Number(pieces[1]) : null,
      ut2: single ? Number(single[1]) : pieces ? Number(pieces[1]) * Number(pieces[2]) : 0,
      addedUt1: 0,
      lead: 0,
    })
  }
  const hard = HARD_ZONES.reduce((sum, z) => sum + total[z], 0)
  const hardShare = HARD_ZONES.reduce((sum, z) => sum + target[z], 0) / 100
  if (hard === 0 || hardShare <= 0 || hardShare >= 1) return { sessions, short: 0, tooHard: false }
  const week = Math.max(hard / hardShare, floor)
  const five = (m: number) => Math.round(m / 5) * 5
  // Easy minutes still to find. UT1 gets its own share first; a week already
  // over on UT1 takes that much less UT2, so the hard share comes out right.
  const easy = Math.max(0, week * (1 - hardShare) - total.UT2 - total.UT1)
  let ut1 = Math.min(five(Math.max(0, (week * target.UT1) / 100 - total.UT1)), Math.floor(easy / 5) * 5)
  // Less than ten minutes of UT1 is not worth a change of pace: row it as UT2.
  if (ut1 < 10) ut1 = 0
  let ut2 = five(easy - ut1)
  const length = (s: FitSession) => (s.pieces ? s.ut2 : s.minutes) + s.addedUt1 + s.lead
  const shortest = (list: FitSession[]) => list.reduce<FitSession | null>((a, b) => (!a || length(b) < length(a) ? b : a), null)
  const rows = sessions.filter((s) => s.pieces)
  if (ut1 >= 5) {
    const row = shortest(rows.filter((s) => length(s) + ut1 <= cap))
    if (row) {
      row.addedUt1 = ut1
      ut1 = 0
    }
  }
  while (ut2 >= 5) {
    const row = shortest(rows.filter((s) => length(s) + 5 * s.pieces! <= cap && 5 * s.pieces! <= ut2))
    if (!row) break
    row.ut2 += 5 * row.pieces!
    ut2 -= 5 * row.pieces!
  }
  // Then steady rowing ahead of the main set on the harder days, ten minutes or more.
  const harder = sessions.filter((s) => s.hard)
  while (ut2 >= 5) {
    const step = (s: FitSession) => (s.lead === 0 ? 10 : 5)
    const s = shortest(harder.filter((h) => length(h) + step(h) <= cap && (step(h) <= ut2 || ut2 >= 8)))
    if (!s) break
    const add = step(s)
    s.lead += add
    ut2 = Math.max(0, ut2 - add)
  }
  return { sessions, short: ut1 + ut2, tooHard: hard / hardShare > floor }
}

const fittedText = (s: FitSession): string => {
  if (s.pieces) {
    const row = s.pieces === 1 ? `${s.ut2}' ${UT2_RATE}` : `${s.pieces} x ${s.ut2 / s.pieces}' / 1' ${UT2_RATE}`
    return s.addedUt1 > 0 ? `${row} + ${s.addedUt1}' ${UT1_RATE}` : row
  }
  if (s.lead === 0) return s.text
  // Up to half an hour of steady rowing goes before the main set. More than
  // that is split: twenty minutes before, so the hard work is done fresh, and
  // the rest after.
  if (s.lead <= LEAD_MAX_MINUTES) return `${s.lead}' ${UT2_RATE} + ${s.text}`
  return `${LEAD_SPLIT_MINUTES}' ${UT2_RATE} + ${s.text} + ${s.lead - LEAD_SPLIT_MINUTES}' ${UT2_RATE}`
}

/** One rep fewer in the zone furthest over its target, or null when nothing can give. */
function dropRep(
  texts: { day: number; text: string }[],
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
): { day: number; text: string }[] | null {
  const total: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  for (const { text } of texts) {
    const zones = zonesOf(text)
    if (zones) for (const z of TRAINING_ZONES) total[z] += zones[z]
  }
  const over = (z: TrainingZone) => (target[z] > 0 ? total[z] / target[z] : total[z] > 0 ? Infinity : 0)
  for (const zone of [...HARD_ZONES].sort((a, b) => over(b) - over(a))) {
    let best: { t: number; p: number; reps: number } | null = null
    texts.forEach(({ text }, t) =>
      text.split(' + ').forEach((part, p) => {
        const reps = Number(/^(\d+) x /.exec(part)?.[1])
        if (new RegExp(`\\b${zone}\\b`).test(part) && reps > MIN_REPS && (!best || reps > best.reps)) best = { t, p, reps }
      }),
    )
    if (!best) continue
    const { t, p, reps } = best as { t: number; p: number; reps: number }
    return texts.map((entry, i) =>
      i !== t
        ? entry
        : { ...entry, text: entry.text.split(' + ').map((part, j) => (j === p ? (reps === 2 ? part.replace(/^\d+ x /, '') : part.replace(/^\d+/, String(reps - 1))) : part)).join(' + ') },
    )
  }
  return null
}

// The mix of AT, TR and AN. The week's size is settled first: the size its
// hard work calls for, no smaller than the week as written and no larger than
// its sessions can hold. Each hard zone is then given its share of that size
// by changing the number of reps, between one rep and half as many again as
// written (UT1 sets included). A zone the week has none of is added to the harder session with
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
const ADDED_REP: Record<'AT' | 'TR' | 'AN', string> = { AT: "8' / 3' AT r24-26", TR: "2' / 2' TR r28-30", AN: "250m / 2' AN r34-36" }
const ADDED_REP_LONG_AN = "500m / 3' AN r32-34"
const MIN_ADDED_MINUTES: Record<'AT' | 'TR' | 'AN', number> = { AT: 8, TR: 4, AN: 3 }
const MAX_ADDED_REPS = 8

function fitMix(
  texts: { day: number; text: string }[],
  block: TrainingPhase | null,
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  cap: number,
): { day: number; text: string }[] | null {
  const total: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  const sessions: { day: number; parts: FitPart[]; minutes: number; hard: number; fixed: boolean }[] = []
  for (const { day, text } of texts) {
    const zones = zonesOf(text)
    if (!zones) return null
    for (const z of TRAINING_ZONES) total[z] += zones[z] / 60
    const hard = HARD_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60
    sessions.push({
      day,
      parts: text.split(' + ').map(readPart),
      minutes: TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60,
      hard,
      // An easy UT1 row is not lengthened, so it holds what it holds.
      fixed: hard === 0 && !UT2_SINGLE.test(text) && !UT2_PIECES.test(text),
    })
  }
  const hard = HARD_ZONES.reduce((sum, z) => sum + total[z], 0)
  const hardShare = HARD_ZONES.reduce((sum, z) => sum + target[z], 0) / 100
  if (hard === 0 || hardShare <= 0 || hardShare >= 1) return null
  const written = TRAINING_ZONES.reduce((sum, z) => sum + total[z], 0)
  const room = sessions.reduce((sum, s) => sum + (s.fixed ? s.minutes : Math.max(cap, s.minutes)), 0)
  const size = Math.min(Math.max(written, hard / hardShare), room)
  const perRep = (body: string, zone: TrainingZone) => (zonesOf(`2 x ${body}`)?.[zone] ?? 0) / 120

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
        const share = (want * each[i] * part.reps) / have
        let reps = Math.max(1, Math.min(Math.ceil(part.written * 1.5), Math.round(share / each[i])))
        // Reps are added only while the session stays within the longest allowed.
        const fits = part.reps + Math.max(0, Math.floor((cap - s.minutes) / each[i]))
        if (reps > part.reps) reps = Math.min(reps, fits)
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
      .filter((s) => s.hard > 0 && s.minutes + reps * each <= cap)
      .reduce<(typeof sessions)[number] | null>((a, b) => (!a || b.hard < a.hard ? b : a), null)
    if (!host) continue
    host.parts.push({ zone, reps, body, written: reps })
    host.minutes += reps * each
    host.hard += reps * each
  }
  // Within a session the work goes from easiest to hardest.
  const order = (p: FitPart) => (p.zone ? TRAINING_ZONES.indexOf(p.zone) : TRAINING_ZONES.length)
  return sessions.map((s) => ({
    day: s.day,
    text: s.parts
      .map((part, i) => ({ part, i }))
      .sort((a, b) => order(a.part) - order(b.part) || a.i - b.i)
      .map(({ part }) => partText(part))
      .join(' + '),
  }))
}

/**
 * A week fitted to the target: its hard reps changed to the target's mix of
 * AT, TR and AN, then easy rowing added, and hard reps removed where there is
 * no room for it.
 */
export function fitWeekToTarget(
  week: BuilderWeek,
  target: Record<TrainingZone, number>,
  zonesOf: AtrFit['zonesOf'],
  maxSessionMinutes = ATR_DEFAULT_SESSION_MINUTES,
): BuilderWeek {
  let texts = week.days.flatMap((sessions, day) => sessions.map((text) => ({ day, text })))
  let floor = 0
  for (const { text } of texts) {
    const zones = zonesOf(text)
    if (!zones) return week
    floor += TRAINING_ZONES.reduce((sum, z) => sum + zones[z], 0) / 60
  }
  texts = fitMix(texts, week.block, target, zonesOf, maxSessionMinutes) ?? texts
  let laid = layOut(texts, target, zonesOf, maxSessionMinutes, floor)
  // Reps come off only while it is the hard work that makes the week too big for its sessions.
  for (let guard = 0; laid && laid.tooHard && laid.short > FIT_TOLERANCE_MINUTES && guard < 40; guard++) {
    const fewer = dropRep(texts, target, zonesOf)
    if (!fewer) break
    texts = fewer
    laid = layOut(texts, target, zonesOf, maxSessionMinutes, floor) ?? laid
  }
  if (!laid) return week
  const days: string[][] = week.days.map(() => [])
  for (const s of laid.sessions) days[s.day].push(fittedText(s))
  return { block: week.block, days }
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
// and a single 40 or 45 minutes is not one.

const PIECE_BREAK_SECONDS = 60
/** A session with less work than this is not broken up. */
export const ATR_UNBROKEN_SESSION_MINUTES = 60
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
 * A session of less than ATR_UNBROKEN_SESSION_MINUTES of work, text that is
 * not a workout, and text that needs no change come back as they were.
 */
export function breakUpSteady(text: string, limitMinutes: number = ATR_DEFAULT_PIECE_MINUTES): string {
  const parts = text.split('+').map((part) => ({ text: part.trim(), intervals: parseShorthand(part), changed: false }))
  if (parts.some((p) => !p.intervals)) return text
  const limit = limitMinutes * 60
  const workSeconds = (iv: WorkoutInterval) =>
    iv.work.kind === 'duration' ? iv.work.seconds : (iv.work.meters / 500) * ASSUMED_SECONDS_PER_500M
  const total = parts.reduce((sum, p) => sum + p.intervals!.reduce((t, iv) => t + workSeconds(iv), 0), 0)
  if (total < ATR_UNBROKEN_SESSION_MINUTES * 60) return text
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

const RATE_STEPS = "5' r18 + 3' r20 + 2' r22"
const RATE_STEPS_MINUTES = 10
const DRILL_EVERY_MINUTES = 10
const DRILL_MINUTES = 2
export const STEADY_DRILLS = ['pause at body over', 'legs only', 'pause at half slide', 'feet out', 'eyes closed, 10 strokes at a time']

// A UT2 piece or set of pieces as the guide writes it.
const PLAIN_UT2 = /^(?:(\d+) x )?(\d+)'(?: \/ (\d+)')? UT2 r18-20$/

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

const restText = (rest: number) => (rest > 0 ? ` / ${rest}'` : '')

function rateSteps({ count, minutes, rest }: PlainRow): string | null {
  const reps = Math.floor(minutes / RATE_STEPS_MINUTES)
  const over = minutes - reps * RATE_STEPS_MINUTES
  if (reps === 0) return null
  if (count === 1 && rest === 0 && over === 0) return `${reps > 1 ? `${reps} x ` : ''}(${RATE_STEPS}) UT2`
  const steps = reps > 1 ? `${reps} x (${RATE_STEPS})` : RATE_STEPS
  // Minutes left over after the last full step are rowed at the lowest rate.
  const piece = over > 0 ? `${steps} + ${over}' r18` : steps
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
          .map((seg, i) => `${seg.minutes}'${i === segments.length - 1 ? restText(rest) : ''}${seg.drill ? ` r18 [${seg.drill}]` : ''}`)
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
    [1, "20' UT2 r18-20"],
    [2, "12' / 3' AT r26-28 + 4 x 250m / 2' AN r36-38"],
    [4, "3 x 1k / 5' TR r30-32"],
    [5, "45' UT2 r18-20"],
    [3, "30' UT2 r18-20 + 15' UT1 r20-22"],
  ],
  '6k': [
    [1, "20' UT2 r18-20"],
    [2, "30' / 3' UT2 r18-20 + 4 x 250m / 2' AN r36-38"],
    [4, "2 x 10' / 4' AT r26-28"],
    [5, "45' UT2 r18-20"],
    [3, "30' UT2 r18-20 + 15' UT1 r20-22"],
  ],
  '1k': [
    [1, "20' UT2 r18-20"],
    [2, "10' UT1 r20-22 + 4 x 250m / 2' AN r38-40"],
    [4, "4 x 500m / 4' AN r34-36"],
    [5, "45' UT2 r18-20"],
    [3, "30' UT2 r18-20 + 15' UT1 r20-22"],
  ],
}

type TestKind = keyof typeof TEST_WEEK

function testWeek(test: string, kind: TestKind, testDay: number, sessionsPerWeek: number, restDay: number): BuilderWeek {
  const week = emptyWeek(kind === '1k' ? 'realization1k' : 'realization')
  week.days[testDay] = [test]
  let left = sessionsPerWeek - 1
  for (const [before, session] of TEST_WEEK[kind]) {
    const day = testDay - before
    if (left === 0) break
    if (day < 0 || day === restDay) continue
    week.days[day] = [session]
    left--
  }
  return week
}

// A test early in the week has its run-in in the week before. The six days
// before the test hold the run-in's sessions and otherwise only easy rowing,
// so the test is one of no more than three hard sessions in its seven days.
function easeIntoTest(before: BuilderWeek, kind: TestKind, testDay: number, restDay: number): void {
  for (let d = Math.max(0, testDay + 1); d < 7; d++) {
    if (d === restDay || before.days[d].length === 0) continue
    const planned = TEST_WEEK[kind].find(([offset]) => testDay + 7 - offset === d)
    before.days[d] = [planned ? planned[1] : "40' UT2 r18-20"]
  }
}

/**
 * A whole plan from the guide's answers. With `fit`, each week but a test
 * week is fitted to its block's target. Steady rowing is written in pieces no
 * longer than `maxPieceMinutes`, in sessions of an hour or more (see breakUpSteady),
 * and plain UT2 rows are changed up as `steadyVariety` allows (see varySteady). The last cycle ends on the chosen
 * final day. An earlier one ends on its test (see MidTest), on the Saturday
 * of its last week, or on a taper week when there is none.
 */
export function generateAtrPlan(options: AtrOptions, fit?: AtrFit): BuilderPlan {
  const weeks = Math.max(ATR_MIN_WEEKS, Math.min(ATR_MAX_WEEKS, Math.round(options.weeks)))
  const sessions = Math.max(ATR_MIN_SESSIONS, Math.min(ATR_MAX_SESSIONS, Math.round(options.sessionsPerWeek)))
  const restDay = Math.max(0, Math.min(6, Math.round(options.restDay)))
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
  const oneK = isOneK(options.finalDay)
  const cap = Math.max(
    ATR_MIN_SESSION_MINUTES,
    Math.min(ATR_MAX_SESSION_MINUTES, Math.round(options.maxSessionMinutes ?? ATR_DEFAULT_SESSION_MINUTES)),
  )
  const piece = Math.max(
    ATR_MIN_PIECE_MINUTES,
    Math.min(ATR_MAX_PIECE_MINUTES, Math.round(options.maxPieceMinutes ?? ATR_DEFAULT_PIECE_MINUTES)),
  )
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
      const testDay = last ? daysBetween(addDays(start, w * 7), options.endDate) : 5
      const race = options.finalDay === 'Race' || options.finalDay === '1k race'
      const test = last ? (race ? 'Race day' : options.finalDay) : mid!
      const kind: TestKind = last ? (oneK ? '1k' : options.finalDay === '6k test' ? '6k' : '2k') : test === '6k test' ? '6k' : '2k'
      if (w > 0) easeIntoTest(out[w - 1], kind, testDay, restDay)
      out.push(testWeek(test, kind, testDay, sessions, restDay))
      testWeeks.add(w)
      return
    }
    // The last realization block sharpens for the final day's distance.
    const sharpenFor1k = oneK && block === 'realization' && !blocks.slice(w).includes('accumulation')
    const phase: TrainingPhase = sharpenFor1k ? 'realization1k' : block
    const week = atrWeek(phase, weekOfBlock, sessions, restDay)
    out.push(fit ? fitWeekToTarget(week, fit.targets[phase], zonesOf, cap) : week)
  })
  // Last of all, so the weeks are fitted as whole rows and then broken up.
  const broken = out.map((week) => ({ ...week, days: week.days.map((day) => day.map((text) => breakUpSteady(text, piece))) }))
  // A session by distance needs the rower's UT2 pace, so it is left out without a profile.
  const tenK = fit ? zonesOf('10k UT2 r18-20') : null
  const secondsPer500 = tenK ? TRAINING_ZONES.reduce((sum, z) => sum + tenK[z], 0) / 20 : 0
  const variety = STEADY_VARIATIONS.filter((v) => options.steadyVariety?.includes(v) && (v !== 'distance' || secondsPer500 > 0))
  if (variety.length === 0) return { start, weeks: broken }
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
  return { start, weeks: varied }
}
