import { TRAINING_ZONES, zoneWorkSeconds, type FittedProfile, type TrainingZone } from './pacing'
import { workoutCategory, type WorkoutCategory } from './category'
import { predictForFit } from './wprime'
import { workoutFromShorthand } from './shorthand'
import { PHASE_LABEL, phaseTargetError, phaseVolumeError, type PlanTargets, type TrainingPhase } from './review'
import { workoutRestSeconds, type Workout } from './workouts'

// A training plan is a table a coach keeps in a spreadsheet: one row per day,
// with a date, optionally the training block, and one or more session cells.
// A session cell written in workout shorthand becomes a workout the app can
// pace and load onto the erg. Any other cell ("Weights", "Water: 16 km
// steady") is kept and shown as written.

// ── Days as text ────────────────────────────────────────────────────────────
// A day is "2027-01-04". The arithmetic goes through UTC so a daylight-saving
// change never moves a date.

const DAY_MS = 24 * 3600_000

export function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function utcOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/** True for a real day written as 2027-01-31. */
export function isIsoDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.getUTCFullYear() === Number(m[1]) && d.toISOString().slice(0, 10) === text
}

export function addDays(iso: string, n: number): string {
  return new Date(utcOf(iso) + n * DAY_MS).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / DAY_MS)
}

/** The Monday of the week a day falls in. */
export function mondayOf(iso: string): string {
  const weekday = new Date(utcOf(iso)).getUTCDay()
  return addDays(iso, -((weekday + 6) % 7))
}

export function todayIso(now: Date = new Date()): string {
  return isoDate(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

/** The day as a local Date at midnight, for formatting. */
export function localDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function validDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

// ── The plan ────────────────────────────────────────────────────────────────

export interface PlanSession {
  /** The cell as the coach wrote it. */
  text: string
  /** The workout it describes, or null when it is not workout shorthand. */
  workout: Workout | null
  /** What the coach wrote, when the rower has swapped this session for an easier one. */
  swappedFrom?: string
  /** On a swapped session: the day its hard session moved to, or came from. */
  movedTo?: string
  movedFrom?: string
  /** On a swapped session: the rower chose another way to row the same steady work. */
  sameWork?: boolean
}

export interface PlanDay {
  date: string
  block: TrainingPhase | null
  sessions: PlanSession[]
}

export interface TrainingPlan {
  /** In date order, one entry per day the plan has a row for. */
  days: PlanDay[]
  /** The block targets the plan sets for itself, when it has a targets table. */
  targets?: PlanTargets
}

export interface PlanParseResult {
  plan: TrainingPlan
  /** Human-readable problems, one per rejected row. */
  errors: string[]
}

export interface PlanParseOptions {
  /** Today, used to give a year to dates written without one. */
  today?: Date
  /** How to read 3/4 when the table itself does not settle it: true = 3 April. */
  dayFirst?: boolean
}

// ── Reading the table ───────────────────────────────────────────────────────

// Rows of cells from pasted or exported text. A paste from a spreadsheet is
// tab-separated; an exported file uses commas (or semicolons). A cell that
// starts with a double quote runs to its closing quote, and may hold the
// separator or a line break. A quote anywhere else is an ordinary character,
// so 30" for thirty seconds needs no escaping.
export function parseTable(text: string): string[][] {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? ''
  const sep = text.includes('\t')
    ? '\t'
    : (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0)
      ? ';'
      : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let i = 0
  const endCell = () => {
    row.push(cell.trim())
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some((c) => c !== '')) rows.push(row)
    row = []
  }
  while (i < text.length) {
    const ch = text[i]
    if (ch === '"' && cell.trim() === '') {
      // Quoted cell.
      cell = ''
      i++
      while (i < text.length) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') {
            cell += '"'
            i += 2
            continue
          }
          i++
          break
        }
        cell += text[i]
        i++
      }
      continue
    }
    if (ch === sep) {
      endCell()
    } else if (ch === '\n') {
      endRow()
    } else if (ch !== '\r') {
      cell += ch
    }
    i++
  }
  endRow()
  return rows
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAY_RE = /^(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\.?$/i
const WEEKDAY_PREFIX_RE = /^(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?\s+/i

type RawDate =
  | { kind: 'full'; year: number | null; month: number; day: number }
  // 3/4 or 3/4/27: which of the first two numbers is the day is not yet known.
  | { kind: 'numeric'; a: number; b: number; year: number | null }

function fullYear(text: string | undefined): number | null {
  if (!text) return null
  const n = Number(text)
  return text.length <= 2 ? 2000 + n : n
}

function readRawDate(cell: string): RawDate | null {
  const t = cell.trim().replace(WEEKDAY_PREFIX_RE, '')
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (m) return { kind: 'full', year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/)
  if (m) return { kind: 'numeric', a: Number(m[1]), b: Number(m[2]), year: fullYear(m[3]) }
  // 4 Jan, 4th January 2027, 4-Jan-27
  m = t.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?(?:,?[\s-]+(\d{2}|\d{4}))?$/i)
  if (m) {
    const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1
    if (month > 0) return { kind: 'full', year: fullYear(m[3]), month, day: Number(m[1]) }
  }
  // Jan 4, January 4th, 2027
  m = t.match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/i)
  if (m) {
    const month = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1
    if (month > 0) return { kind: 'full', year: fullYear(m[3]), month, day: Number(m[2]) }
  }
  return null
}

/** True where the browser's own language writes the day before the month. */
function localeDayFirst(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2027, 0, 2))
    const order = parts.filter((p) => p.type === 'day' || p.type === 'month').map((p) => p.type)
    return order[0] === 'day'
  } catch {
    return false
  }
}

// Decide how the table writes 3/4. A number above 12 can only be a day, which
// settles it. Failing that, the reading under which the rows run forward a
// few days at a time wins. Failing that too, the fallback.
function numericDayFirst(raws: (RawDate | null)[], fallback: boolean): boolean | 'conflict' {
  const nums = raws.filter((r): r is Extract<RawDate, { kind: 'numeric' }> => r?.kind === 'numeric')
  const dayFirstProof = nums.some((r) => r.a > 12)
  const monthFirstProof = nums.some((r) => r.b > 12)
  if (dayFirstProof && monthFirstProof) return 'conflict'
  if (dayFirstProof) return true
  if (monthFirstProof) return false
  const steps = (dayFirst: boolean) => {
    let good = 0
    for (let i = 1; i < nums.length; i++) {
      const [p, c] = [nums[i - 1], nums[i]]
      const pd = (dayFirst ? p.b : p.a) * 31 + (dayFirst ? p.a : p.b)
      const cd = (dayFirst ? c.b : c.a) * 31 + (dayFirst ? c.a : c.b)
      if (cd - pd >= 0 && cd - pd <= 7) good++
    }
    return good
  }
  const [df, mf] = [steps(true), steps(false)]
  return df === mf ? fallback : df > mf
}

const BLOCK_WORDS: Record<string, TrainingPhase> = {
  a: 'accumulation', acc: 'accumulation', accum: 'accumulation', accumulation: 'accumulation',
  t: 'transmutation', trans: 'transmutation', transmutation: 'transmutation',
  r: 'realization', real: 'realization', realization: 'realization', realisation: 'realization', taper: 'realization',
}

export function readBlock(cell: string): TrainingPhase | null {
  const word = cell.trim().toLowerCase().replace(/\.$/, '')
  // "Realization (1K)", "R 1k", "taper 1000m": the taper for a 1000 m race.
  const oneK = /^(.+?)\s*\(?\s*(?:1k|1000\s?m)\s*\)?$/.exec(word)
  if (oneK) return BLOCK_WORDS[oneK[1].replace(/\.$/, '')] === 'realization' ? 'realization1k' : null
  return BLOCK_WORDS[word] ?? null
}

const HEADER_RE = /^(?:date|day|block|phase|cycle|mesocycle|week|wk|session|workout|training|am|pm|notes?|erg)\b/i
const IGNORED_CELL_RE = /^(?:[-–—.]|n\/a|(?:week|wk)\.?\s*#?\d+)$/i

// The date a line opens with, when it is followed by more on the same line:
// "2027-01-04 A 60' UT2", "Mon 4 Jan 2027 6k". The longest reading wins, so
// the year is not taken for the start of the session.
function leadingDate(line: string): { date: string; rest: string } | null {
  const words = line.split(/\s+/)
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const date = words.slice(0, n).join(' ')
    if (!readRawDate(date)) continue
    const rest = line.replace(new RegExp(`^\\s*(?:\\S+\\s+){${n}}`), '')
    return { date, rest }
  }
  return null
}

// Rows typed by hand, with spaces where a spreadsheet would have columns.
// Null when the text has real columns (tabs, or a date alone in the first
// comma-separated cell). A session is itself written with spaces, so after
// the date and an optional block the rest of the line is one session; two or
// more spaces in a row separate a second one.
function spacedRows(text: string): string[][] | null {
  if (text.includes('\t')) return null
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
  if (lines.some((l) => readRawDate(l.split(/[,;]/)[0]))) return null
  if (!lines.some((l) => leadingDate(l))) return null
  let inTargets = false
  return lines.map((line) => {
    const lead = leadingDate(line)
    if (!lead) {
      // The targets table: its heading, then a block and its numbers on each line.
      const heading = /^(?:block\s+)?targets?\s+(.*)$/i.exec(line)
      if (heading) {
        inTargets = true
        return ['Targets', ...heading[1].replace(/\s*%/g, '').split(/\s+/)]
      }
      const numbers = inTargets ? /^(.+?)((?:\s+\d+(?:\.\d+)?\s*%?)+)$/.exec(line) : null
      if (numbers && readBlock(numbers[1])) return [numbers[1].trim(), ...numbers[2].match(/\d+(?:\.\d+)?/g)!]
    }
    inTargets = false
    // A heading, or a session carrying on the day above.
    if (!lead) return HEADER_RE.test(line) ? line.split(/\s+/) : ['', '', line]
    const m = /^(\S+)(?:\s+(.*))?$/.exec(lead.rest)
    const hasBlock = m !== null && /^[atr]$/i.test(m[1])
    const sessions = (hasBlock ? m[2] ?? '' : lead.rest).split(/\s{2,}/).filter((c) => c !== '')
    return [lead.date, hasBlock ? m[1] : '', ...sessions]
  })
}

// ── A plan's own block targets ──────────────────────────────────────────────
// A plan may open with a small table that sets its block targets, above the
// header of its days:
//
//   Targets        UT2 %  UT1 %  AT %  TR %  AN %  Volume %
//   Accumulation   75     15     7     2     1     100
//   Transmutation  60     15     15    7     3     85
//
// The zone columns are shares of rowing time and add up to 100. Volume is the
// block's week as a percentage of the plan's biggest week, and may be left
// out. A block with no row keeps the starting values, and so does a row that
// cannot be used, which is reported.

const TARGET_HEAD_RE = /^(?:block\s+)?targets?$/i

function targetColumn(cell: string): TrainingZone | 'volume' | null {
  const word = cell.trim().replace(/\s*%$/, '').toLowerCase()
  if (/^vol(?:ume)?$/.test(word)) return 'volume'
  return TRAINING_ZONES.find((z) => z.toLowerCase() === word) ?? null
}

/** The targets table above a plan's days, and the rows without it. */
function takeTargets(rows: string[][], errors: string[]): { targets?: PlanTargets; rows: string[][] } {
  const at = rows.findIndex((r) => TARGET_HEAD_RE.test(r.find((c) => c !== '') ?? ''))
  if (at < 0 || rows.slice(0, at).some((r) => r.some((c) => readRawDate(c)))) return { rows }
  const head = rows[at]
  const nameCol = head.findIndex((c) => c !== '')
  const columns = head.map((c, i) => (i === nameCol ? null : targetColumn(c)))
  const complete = TRAINING_ZONES.every((z) => columns.includes(z))
  if (!complete) errors.push('The targets table needs a column for each of UT2, UT1, AT, TR and AN.')
  const targets: PlanTargets = {}
  let end = at + 1
  for (; end < rows.length; end++) {
    const block = readBlock(rows[end][nameCol] ?? '')
    if (!block) break
    if (!complete) continue
    const read = (key: TrainingZone | 'volume') => {
      const cell = (rows[end][columns.indexOf(key)] ?? '').replace(/\s*%$/, '').trim()
      return cell === '' ? NaN : Number(cell)
    }
    const zones = Object.fromEntries(TRAINING_ZONES.map((z) => [z, read(z)])) as Record<TrainingZone, number>
    const mixError = phaseTargetError(zones)
    if (mixError) {
      errors.push(`Targets for ${PHASE_LABEL[block]}: ${mixError} The starting values are used.`)
      continue
    }
    const volume = columns.includes('volume') ? read('volume') : NaN
    if (Number.isNaN(volume)) targets[block] = zones
    else if (phaseVolumeError(volume)) {
      errors.push(`Targets for ${PHASE_LABEL[block]}: ${phaseVolumeError(volume)} The starting value is used.`)
      targets[block] = zones
    } else targets[block] = { ...zones, volume }
  }
  return {
    targets: Object.keys(targets).length > 0 ? targets : undefined,
    rows: [...rows.slice(0, at), ...rows.slice(end)],
  }
}

/**
 * Read a plan from pasted spreadsheet rows or an exported CSV.
 *
 * With a header row, columns are found by name: Date, Block (or Phase), and
 * Week (ignored); every other column holds sessions. Without one, the first
 * column is the date and the second is the block if it holds block names.
 * A row with no date carries on the day above it. A blank block cell keeps
 * the block of the row above, so the block need only be written where it
 * changes. A targets table above the days sets the plan's own block targets.
 */
export function parsePlanText(text: string, options: PlanParseOptions = {}): PlanParseResult {
  const errors: string[] = []
  const all = spacedRows(text) ?? parseTable(text)
  const { targets, rows } = takeTargets(all, errors)
  const withTargets = (days: PlanDay[]): TrainingPlan => (targets ? { days, targets } : { days })
  if (rows.length === 0) return { plan: withTargets([]), errors }

  let dateCol = 0
  let blockCol = -1
  const skipCols = new Set<number>()
  let body = rows
  // The header is usually the first row, but a sheet may have a title or a
  // note above it: a row naming a Date (or Day) column, before any dated row,
  // is the header, and what is above it is left out.
  let headAt = 0
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    if (rows[i].some((c) => readRawDate(c))) break
    if (rows[i].some((c) => /^(?:date|day)\b/i.test(c.trim()))) {
      headAt = i
      break
    }
  }
  const head = rows[headAt]
  const isHeader = !head.some((c) => readRawDate(c)) && head.some((c) => HEADER_RE.test(c))
  if (isHeader) {
    body = rows.slice(headAt + 1)
    const find = (re: RegExp) => head.findIndex((c) => re.test(c.trim()))
    const d = find(/^date\b/i)
    dateCol = d >= 0 ? d : Math.max(0, find(/^day\b/i))
    blockCol = find(/^(?:block|phase|cycle|mesocycle)\b/i)
    head.forEach((c, i) => {
      if (i !== dateCol && /^(?:week|wk|day|#)\b/i.test(c.trim())) skipCols.add(i)
    })
  } else {
    const second = body.map((r) => r[1] ?? '').filter((c) => c !== '')
    if (second.length > 0 && second.every((c) => readBlock(c))) blockCol = 1
  }

  const raws = body.map((r) => readRawDate(r[dateCol] ?? ''))
  const order = numericDayFirst(raws, options.dayFirst ?? localeDayFirst())
  if (order === 'conflict') {
    errors.push('The dates are written both day-first and month-first. Use one order, or write them as 2027-01-31.')
    return { plan: withTargets([]), errors }
  }

  const today = todayIso(options.today)
  const byDate = new Map<string, PlanDay>()
  let current: PlanDay | null = null
  let block: TrainingPhase | null = null
  let lastIso: string | null = null

  body.forEach((row, idx) => {
    // Counted as in the sheet, where the targets table is above these rows.
    const rowNumber = idx + (isHeader ? headAt + 2 : 1) + (all.length - rows.length)
    const dateCell = row[dateCol] ?? ''
    const raw = raws[idx]
    if (dateCell !== '' && !raw) {
      // A second header, or a label row such as "Week 3", is not an error.
      const others = row.filter((c, i) => i !== dateCol && c !== '')
      if (others.length > 0 && !HEADER_RE.test(dateCell) && !IGNORED_CELL_RE.test(dateCell)) {
        errors.push(`Row ${rowNumber}: could not read "${dateCell}" as a date.`)
      }
      current = null
      return
    }
    if (raw) {
      const month = raw.kind === 'full' ? raw.month : order ? raw.b : raw.a
      const day = raw.kind === 'full' ? raw.day : order ? raw.a : raw.b
      let year = raw.year
      if (year === null) {
        if (lastIso) {
          // Same year as the row above, or the next when the months wrap round.
          year = Number(lastIso.slice(0, 4))
          if (validDate(year, month, day) && daysBetween(lastIso, isoDate(year, month, day)) < -180) year += 1
        } else {
          // The year that puts the plan's first day nearest to today.
          const thisYear = Number(today.slice(0, 4))
          year = [thisYear - 1, thisYear, thisYear + 1]
            .filter((y) => validDate(y, month, day))
            .sort((x, y) => Math.abs(daysBetween(today, isoDate(x, month, day))) - Math.abs(daysBetween(today, isoDate(y, month, day))))[0]
            ?? thisYear
        }
      }
      if (!validDate(year, month, day)) {
        errors.push(`Row ${rowNumber}: "${dateCell}" is not a real date.`)
        current = null
        return
      }
      const iso = isoDate(year, month, day)
      lastIso = iso
      current = byDate.get(iso) ?? { date: iso, block, sessions: [] }
      byDate.set(iso, current)
    }

    if (blockCol >= 0) {
      const b = readBlock(row[blockCol] ?? '')
      if (b) block = b
      else if ((row[blockCol] ?? '') !== '' && !IGNORED_CELL_RE.test(row[blockCol])) {
        errors.push(`Row ${rowNumber}: "${row[blockCol]}" is not a block. Use A, T or R, or the full name.`)
      }
    }
    if (raw && current) current.block = block

    const cells = row.filter((_, i) => i !== dateCol && i !== blockCol && !skipCols.has(i))
    const texts = cells
      .flatMap((c) => c.split(/\r?\n/))
      .map((c) => c.replace(/\s+/g, ' ').trim())
      .filter((c) => c !== '' && !IGNORED_CELL_RE.test(c) && !WEEKDAY_RE.test(c))
    if (texts.length === 0) return
    if (!current) {
      errors.push(`Row ${rowNumber}: no date for "${texts[0]}".`)
      return
    }
    for (const t of texts) {
      const id = `plan-${current.date}-${current.sessions.length}`
      current.sessions.push({ text: t, workout: workoutFromShorthand(t, id) })
    }
  })

  const days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1))
  return { plan: withTargets(days), errors }
}

// ── Weeks ───────────────────────────────────────────────────────────────────

// ── Tests in the plan ───────────────────────────────────────────────────────

/** A 2K or 6K test the plan sets: the two results a profile is built from. */
export interface PlannedTest {
  date: string
  meters: 2000 | 6000
}

/** Every day the plan has an all-out 2K or 6K on its own, in date order. */
export function plannedTests(plan: TrainingPlan): PlannedTest[] {
  const out: PlannedTest[] = []
  for (const day of plan.days) {
    for (const { workout } of day.sessions) {
      if (!workout || workout.intervals.length !== 1) continue
      const piece = workout.intervals[0]
      // Held to a zone or a typed pace, it is a training piece, not a test.
      if (piece.band || piece.zoneCap || piece.cpPercent !== undefined || piece.effortPercent !== undefined) continue
      if (piece.work.kind !== 'distance') continue
      if (piece.work.meters === 2000 || piece.work.meters === 6000) out.push({ date: day.date, meters: piece.work.meters })
    }
  }
  return out
}

export const testKey = (t: PlannedTest) => `${t.date}|${t.meters}`

/**
 * The test whose result the rower should be asked for: the latest one on or
 * before today, within `withinDays`, that has not been answered already.
 */
export function testToRecord(
  plan: TrainingPlan,
  today: string,
  answered: ReadonlySet<string>,
  withinDays = 21,
): PlannedTest | null {
  const due = plannedTests(plan).filter((t) => t.date <= today && daysBetween(t.date, today) <= withinDays)
  const latest = due[due.length - 1]
  return latest && !answered.has(testKey(latest)) ? latest : null
}

export interface PlanWeek {
  monday: string
  /** Monday to Sunday; null where the plan has no row for the day. */
  days: (PlanDay | null)[]
  /** The block most of the week's days are in. */
  block: TrainingPhase | null
}

export function planDayMap(plan: TrainingPlan): Map<string, PlanDay> {
  return new Map(plan.days.map((d) => [d.date, d]))
}

export function planWeek(days: ReadonlyMap<string, PlanDay>, monday: string): PlanWeek {
  const week = Array.from({ length: 7 }, (_, i) => days.get(addDays(monday, i)) ?? null)
  const counts = new Map<TrainingPhase, number>()
  for (const d of week) if (d?.block) counts.set(d.block, (counts.get(d.block) ?? 0) + 1)
  let block: TrainingPhase | null = null
  for (const [b, n] of counts) if (block === null || n > (counts.get(block) ?? 0)) block = b
  return { monday, days: week, block }
}

// ── What a session asks of one rower ────────────────────────────────────────

export interface SessionLoad {
  /** Work time in each zone, at this rower's predicted splits. */
  zones: Record<TrainingZone, number>
  workSeconds: number
  restSeconds: number
  meters: number
  avgSplitSeconds: number
  category: WorkoutCategory
}

export function sessionLoad(workout: Workout, fit: FittedProfile): SessionLoad | null {
  const p = predictForFit(workout, fit)
  if (!isFinite(p.avgSplitSeconds) || p.avgSplitSeconds <= 0) return null
  const zones = zoneWorkSeconds(workout.intervals, p.perIntervalSplitsSeconds, fit)
  const restSeconds = workoutRestSeconds(workout)
  return {
    zones,
    workSeconds: p.totalWorkSeconds,
    restSeconds,
    meters: p.totalMeters,
    avgSplitSeconds: p.avgSplitSeconds,
    category: workoutCategory(workout, p.perIntervalSplitsSeconds, fit),
  }
}

export interface WeekLoad {
  zones: Record<TrainingZone, number>
  workSeconds: number
  /** Metres rowed in that work time, at this rower's predicted splits. */
  meters: number
  /** Sessions read as workouts, and those kept as plain text (not counted above). */
  workouts: number
  other: number
}

export function weekLoad(week: PlanWeek, loadOf: (s: PlanSession) => SessionLoad | null): WeekLoad {
  const out: WeekLoad = { zones: { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }, workSeconds: 0, meters: 0, workouts: 0, other: 0 }
  for (const day of week.days) {
    for (const s of day?.sessions ?? []) {
      const load = s.workout ? loadOf(s) : null
      if (!load) {
        out.other++
        continue
      }
      out.workouts++
      for (const z of TRAINING_ZONES) out.zones[z] += load.zones[z]
      out.workSeconds += TRAINING_ZONES.reduce((sum, z) => sum + load.zones[z], 0)
      out.meters += load.meters
    }
  }
  return out
}

// ── Showing a load ──────────────────────────────────────────────────────────

export function hoursMinutes(seconds: number): string {
  const m = Math.round(seconds / 60)
  if (m < 60) return `${m} min`
  return m % 60 === 0 ? `${m / 60} h` : `${Math.floor(m / 60)} h ${m % 60} min`
}

/**
 * One amount as a whole percentage of the biggest there is, for the length of
 * a bar drawn against it. With nothing to compare it with, the bar is full.
 */
export function barPercent(part: number, biggest: number): number {
  return biggest > 0 ? Math.max(0, Math.min(100, Math.round((part / biggest) * 100))) : 100
}

/** A distance in kilometres: to a tenth, or whole from ten up. */
export function kilometres(meters: number): string {
  return `${(meters / 1000).toFixed(meters >= 9950 ? 0 : 1)} km`
}

/** Whole percentages that add up to 100 (largest remainders get the spare points). */
export function wholeShares(values: number[]): number[] {
  const total = values.reduce((a, b) => a + b, 0)
  if (!(total > 0)) return values.map(() => 0)
  const exact = values.map((v) => (v / total) * 100)
  const out = exact.map(Math.floor)
  let spare = 100 - out.reduce((a, b) => a + b, 0)
  const order = exact.map((v, i) => [v - Math.floor(v), i] as const).sort((x, y) => y[0] - x[0])
  for (const [, i] of order) {
    if (spare <= 0) break
    out[i]++
    spare--
  }
  return out
}

/** Each zone's share of the time, in whole percent. */
export function zoneShares(zones: Record<TrainingZone, number>): Record<TrainingZone, number> {
  const shares = wholeShares(TRAINING_ZONES.map((z) => zones[z]))
  return Object.fromEntries(TRAINING_ZONES.map((z, i) => [z, shares[i]])) as Record<TrainingZone, number>
}

// ── An example ──────────────────────────────────────────────────────────────

const EXAMPLE_WEEKS: { block: string; days: string[][] }[] = [
  {
    block: 'Accumulation',
    days: [
      ["3 x 30' / 1'r UT2 sr18-20", 'Weights'],
      ["2 x 20' / 5'r UT1 sr20-22"],
      ["60' UT2 sr18-20"],
      ["3 x 12' / 4'r AT sr24-26", 'Weights'],
      ["3 x 30' / 1'r UT2 sr18-20"],
      ['Water: 16 km steady'],
      ['Rest'],
    ],
  },
  {
    block: 'Accumulation',
    days: [
      ["3 x 30' / 1'r UT2 sr18-20", 'Weights'],
      ["3 x 20' / 5'r UT1 sr20-22"],
      ["70' UT2 sr18-20"],
      ["4 x 10' / 3'r AT sr24-26", 'Weights'],
      ["3 x 30' / 1'r UT2 sr18-20"],
      ['Water: 18 km steady'],
      ['Rest'],
    ],
  },
  {
    block: 'Transmutation',
    days: [
      ["3 x 20' / 1'r UT2 sr18-20", 'Weights'],
      ["4 x 2k / 5'r AT sr24-26"],
      ["60' UT2 sr18-20"],
      ["5 x 5' / 5'r TR sr28-30"],
      ["2 x 20' / 5'r UT1 sr20-22"],
      ["8 x 500m / 2'r AN sr32-34"],
      ['Rest'],
    ],
  },
  {
    block: 'Realization',
    days: [
      ["45' UT2 sr18-20"],
      ["4 x 1k / 5'r TR sr30-32"],
      ["40' UT2 sr18-20"],
      ["6 x 250m / 2'r AN sr36-38"],
      ["30' UT2 sr18-20"],
      ['2k test'],
      ['Rest'],
    ],
  },
]

/** A four-week plan starting on this week's Monday, as pasted spreadsheet rows. */
export function examplePlanText(now: Date = new Date()): string {
  const start = mondayOf(todayIso(now))
  const lines = ['Date\tBlock\tSession\tSession 2']
  EXAMPLE_WEEKS.forEach((week, w) => {
    week.days.forEach((sessions, d) => {
      lines.push([addDays(start, w * 7 + d), d === 0 ? week.block : '', sessions[0], sessions[1] ?? ''].join('\t'))
    })
  })
  return lines.join('\n')
}
