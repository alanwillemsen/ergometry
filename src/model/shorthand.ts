import { NEW_WORKOUT_NAME, UNNAMED_WORKOUT_NAME, intervalRate, parseRate, type Band, type Rep, type Rest, type Workout, type WorkoutInterval } from './workouts'

// Workout shorthand: one line of text a coach can type into a spreadsheet
// cell, read into a full workout.
//
//   3 x 30' / 1'r UT2 sr18-20   3 × 30 min, 1 min rest, UT2, stroke rate 18 to 20
//   4 x 2k / 5'r AT sr24        4 × 2000 m, 5 min rest, AT, stroke rate 24
//   8 x 250m / 2'r              no zone: Best effort
//   5 x 5:00 / 5:00r            times may be written m:ss
//   2 x 20' / 5'r UT1 + 10' AT  sets joined with +
//   3 x (5' sr18 + 3' sr20 + 2' sr22) / 1'r UT2
//                               sets in brackets, rowed as one and repeated
//   2' UT2 sr18 [legs only]     a note for the rower in square brackets
//   2K   or   6K test           a single piece
//
// A slash parts the work from the rest after it. r is rest and nothing else:
// a rest ends in it ("5'r"), and a stroke rate is written sr ("sr24"), so the
// two cannot be mistaken for each other.
//
// Every pace target a workout can hold has a spelling, so any workout built
// in the app can be written as a line of text and read back:
//   2' 95% AT + 2' 105% AT      a share of a zone's target power (UT2, UT1 or AT)
//   20' 92% CP                  a share of critical power
//   3' 80% effort               a share of the way from critical power to all-out for the piece
//   4 x 1k / 4'r redline 70%    Redline (reserve used) at the end of the piece
//   ... max redline 80%         last of all: a ceiling on Redline for the whole workout
//
// A long line can be given a short heading, which is what the rower sees:
//   Threshold castle: 3 x (2' 96% AT sr24 + 2' 104% AT sr28) / 4'r
// The heading is whatever comes before the first colon followed by a space.
// A long line with no heading is named by its pieces instead (see shortName).
//
// The reading is strict. Text with anything in it that is not understood is
// not a workout at all (null), so "Water, 2 x 20' pieces" is never turned
// into an erg session with half its meaning dropped.

type Rate = { min: number; max: number }

interface Scan {
  rest: string
}

function take(s: Scan, re: RegExp): RegExpMatchArray | null {
  const m = s.rest.match(re)
  if (!m) return null
  s.rest = s.rest.slice(m[0].length)
  return m
}

// One spelling for each sign, so the patterns below stay simple. Case is
// kept: "AT" is a zone while "at" may be the word.
function normalize(text: string): string {
  return text
    .replace(/[×✕✖*]/g, 'x')
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″”“]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

// A work or rest length at the start of the text. A bare number is meters
// when it could be a distance (100 or more) and is otherwise left unread.
function takeLength(s: Scan): Rep | null {
  let m = take(s, /^(\d{1,2}):(\d{2}):(\d{2})(?!\d)/)
  if (m) return { kind: 'duration', seconds: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) }
  m = take(s, /^(\d{1,3}):(\d{2})(?!\d)/)
  if (m) return { kind: 'duration', seconds: Number(m[1]) * 60 + Number(m[2]) }
  m = take(s, /^(\d{1,3})\s?'\s?(\d{1,2})\s?"/)
  if (m) return { kind: 'duration', seconds: Number(m[1]) * 60 + Number(m[2]) }
  m = take(s, /^(\d+(?:\.\d+)?)\s?(?:hours?|hrs?|h)(?![a-z])/i)
  if (m) return { kind: 'duration', seconds: Math.round(Number(m[1]) * 3600) }
  m = take(s, /^(\d+(?:\.\d+)?)\s?(?:(?:minutes?|mins?)(?![a-z])|')/i)
  if (m) return { kind: 'duration', seconds: Math.round(Number(m[1]) * 60) }
  m = take(s, /^(\d{1,3})\s?(?:(?:seconds?|secs?|s)(?![a-z])|")/i)
  if (m) return { kind: 'duration', seconds: Number(m[1]) }
  m = take(s, /^(\d+(?:\.\d+)?)\s?(?:km|k)(?![a-z])/i)
  if (m) return { kind: 'distance', meters: Math.round(Number(m[1]) * 1000) }
  m = take(s, /^(\d{2,6})\s?(?:meters?|metres?|m)(?![a-z])/i)
  if (m) return { kind: 'distance', meters: Number(m[1]) }
  m = take(s, /^(\d{3,6})(?![\d.:])/)
  if (m) return { kind: 'distance', meters: Number(m[1]) }
  return null
}

const REST_WORD = /^\s?(?:rest|recovery|rec|off|r)(?![a-z\d])/i

// The rest after a work length. The app writes it after a slash and ending in
// r ("/ 5'r"). A coach may leave either out: after a slash, "w/" or "with" it
// needs no r ("/ 5'"), and ending in r or rest it needs no slash ("5'r"). A
// bare number is minutes up to 10 and seconds above that, the way "/5r" and
// "/90r" are meant. `false` means there is something here that is not a rest.
function takeRest(s: Scan): Rest | null | false {
  const before = s.rest
  take(s, /^\s+/)
  const led = !!take(s, /^(?:\/|w\/|with(?![a-z]))\s?/i)
  let seconds: number | null = null
  const len = takeLength(s)
  if (len) {
    // The PM5 has no rest by distance.
    if (len.kind === 'distance') {
      s.rest = before
      return led ? false : null
    }
    seconds = len.seconds
  } else {
    const bare = take(s, /^(\d{1,3})(?![\d.:])/)
    if (bare) {
      const n = Number(bare[1])
      seconds = n <= 10 ? n * 60 : n
    }
  }
  if (seconds === null) {
    s.rest = before
    return led ? false : null
  }
  const worded = !!take(s, REST_WORD)
  if (!led && !worded) {
    s.rest = before
    return null
  }
  return seconds > 0 ? { kind: 'duration', seconds } : { kind: 'none' }
}

const ZONE_RE = /^(ut2|ut1|at|tr|an)(?![a-z\d])/i

function rateOf(lo: string, hi: string | undefined): Rate | false {
  const min = Number(lo)
  const max = hi ? Number(hi) : min
  return min >= 14 && max <= 50 && min <= max ? { min, max } : false
}

// A piece's pace target, at most one of: a band (with or without a share of
// it), a capped best effort, a share of CP, an effort, or a Redline to reach.
type Target = Pick<WorkoutInterval, 'band' | 'bandPercent' | 'zoneCap' | 'cpPercent' | 'effortPercent' | 'lockedWbalPercent'>

interface Mods extends Target {
  rate?: Rate
  notes?: string
}

const TARGET_KEYS = ['band', 'bandPercent', 'zoneCap', 'cpPercent', 'effortPercent', 'lockedWbalPercent'] as const
const hasTarget = (t: Target) => TARGET_KEYS.some((k) => t[k] !== undefined)
function copyTarget(from: Target, to: Target): void {
  if (from.band) to.band = from.band
  if (from.bandPercent !== undefined) to.bandPercent = from.bandPercent
  if (from.zoneCap) to.zoneCap = from.zoneCap
  if (from.cpPercent !== undefined) to.cpPercent = from.cpPercent
  if (from.effortPercent !== undefined) to.effortPercent = from.effortPercent
  if (from.lockedWbalPercent !== undefined) to.lockedWbalPercent = from.lockedWbalPercent
}

// What follows the work and rest: zone, rate and a note in square brackets,
// in any order. Null when there is anything else.
function takeMods(s: Scan): Mods | null {
  const mods: Mods = {}
  let zone: string | null = null
  for (;;) {
    take(s, /^[\s,]+/)
    if (s.rest === '') break
    // "@ UT2", "@ sr24": the sign adds nothing.
    take(s, /^@\s?/)

    // "sr18-20". A bare r is not a rate: r is rest.
    let m = take(s, /^(?:rate|s\/r|sr)\s?(\d{2})(?:\s?-\s?(\d{2}))?(?![\d.:a-z])/i)
    if (!m) m = take(s, /^(\d{2})(?:\s?-\s?(\d{2}))?\s?spm(?![a-z])/i)
    if (m) {
      const rate = rateOf(m[1], m[2])
      if (!rate || mods.rate) return null
      mods.rate = rate
      continue
    }

    // "[legs only]": a note for the rower, shown while the piece is rowed.
    m = take(s, /^\[([^[\]]*)\]/)
    if (m) {
      const notes = m[1].trim()
      if (notes === '' || mods.notes) return null
      mods.notes = notes
      continue
    }

    // "95% AT", "92% CP", "80% effort": a share of a zone's target, of critical power, or of all-out.
    m = take(s, /^(\d{1,3}(?:\.\d+)?)\s?%\s?(?:of\s)?(cp|effort|ut2|ut1|at)(?![a-z\d])/i)
    if (m) {
      const share = Number(m[1])
      if (zone || hasTarget(mods) || !(share > 0 && share <= 300)) return null
      const base = m[2].toUpperCase()
      if (base === 'CP') mods.cpPercent = share
      else if (base === 'EFFORT') mods.effortPercent = share
      else {
        mods.band = base as Band
        if (share !== 100) mods.bandPercent = share
      }
      continue
    }

    // "redline 70%": the reserve used by the end of the piece. The solver holds what is left.
    m = take(s, /^(?:to\s)?redline\s?(\d{1,3}(?:\.\d+)?)\s?%/i)
    if (m) {
      const used = Number(m[1])
      if (zone || hasTarget(mods) || used > 100) return null
      mods.lockedWbalPercent = 100 - used
      continue
    }

    m = s.rest.match(ZONE_RE)
    if (m) {
      // A lower-case "at" before another zone or a rate is the word, not the zone.
      if (m[1] === 'at') {
        const after = s.rest.slice(2).trimStart()
        if (ZONE_RE.test(after) || /^(?:rate|s\/r|sr)\s?\d{2}/i.test(after) || /^\d{2}(?:\s?-\s?\d{2})?\s?spm/i.test(after)) {
          s.rest = after
          continue
        }
      }
      if (zone || hasTarget(mods)) return null
      zone = m[1].toUpperCase()
      s.rest = s.rest.slice(m[0].length)
      continue
    }

    // Words that say what the default already is.
    if (take(s, /^(?:test|best effort|max effort|all[ -]out|max)(?![a-z])/i)) continue
    return null
  }
  if (zone === 'UT2' || zone === 'UT1' || zone === 'AT') mods.band = zone
  else if (zone === 'TR' || zone === 'AN') mods.zoneCap = zone
  return mods
}

const MAX_INTERVALS = 400

// The text cut at each + that is not inside brackets. Null when brackets do
// not pair up.
function splitSets(text: string): string[] | null {
  const out: string[] = []
  let depth = 0
  let note = false
  let from = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (note) {
      if (c === '[') return null
      if (c === ']') note = false
    } else if (c === '[') note = true
    else if (c === ']') return null
    else if (c === '(') depth++
    else if (c === ')') {
      if (--depth < 0) return null
    } else if (c === '+' && depth === 0) {
      out.push(text.slice(from, i))
      from = i + 1
    }
  }
  if (depth !== 0 || note) return null
  out.push(text.slice(from))
  return out
}

// Where the bracket opened at `open` closes. The text is already known to pair up.
function closingAt(text: string, open: number): number {
  let depth = 0
  let note = false
  for (let i = open; i < text.length; i++) {
    const c = text[i]
    if (note) note = c !== ']'
    else if (c === '[') note = true
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

// One set: "3 x 30' / 1'r UT2 sr18-20", or sets in brackets rowed as one and
// repeated, "3 x (5' sr18 + 3' sr20 + 2' sr22) / 1'r UT2". A rest after the
// brackets follows each time through. A zone or rate after them is for every
// piece inside that has none of its own.
function parseSet(text: string): WorkoutInterval[] | null {
  const s: Scan = { rest: text.trim() }
  const countMatch = take(s, /^(\d{1,3})\s?x\s?/i)
  const count = countMatch ? Number(countMatch[1]) : 1
  if (count < 1 || count > 200) return null

  let unit: WorkoutInterval[]
  let mods: Mods | null
  if (s.rest.startsWith('(')) {
    const close = closingAt(s.rest, 0)
    if (close < 0) return null
    const inner = parseSets(s.rest.slice(1, close))
    if (!inner) return null
    s.rest = s.rest.slice(close + 1)
    const rest = takeRest(s)
    if (rest === false) return null
    mods = takeMods(s)
    if (!mods || mods.notes) return null
    if (rest && rest.kind !== 'none') {
      const last = inner[inner.length - 1]
      if (last.rest.kind !== 'none') return null
      last.rest = rest
    }
    for (const iv of inner) {
      if (!hasTarget(iv)) copyTarget(mods, iv)
      if (!iv.rate && mods.rate) iv.rate = mods.rate
    }
    unit = inner
  } else {
    const work = takeLength(s)
    if (!work) return null
    if (work.kind === 'distance' ? work.meters < 50 : work.seconds < 5) return null
    const rest = takeRest(s)
    if (rest === false) return null
    mods = takeMods(s)
    if (!mods) return null
    const iv: WorkoutInterval = { work, rest: rest ?? { kind: 'none' } }
    copyTarget(mods, iv)
    if (mods.rate) iv.rate = mods.rate
    if (mods.notes) iv.notes = mods.notes
    unit = [iv]
  }
  if (unit.length * count > MAX_INTERVALS) return null
  const out: WorkoutInterval[] = []
  for (let i = 0; i < count; i++) {
    for (const iv of unit) {
      out.push({ ...iv, work: { ...iv.work }, rest: { ...iv.rest }, ...(iv.rate ? { rate: { ...iv.rate } } : {}) })
    }
  }
  return out
}

function parseSets(text: string): WorkoutInterval[] | null {
  const sets = splitSets(text)
  if (!sets) return null
  const out: WorkoutInterval[] = []
  for (const set of sets) {
    const intervals = parseSet(set)
    if (!intervals) return null
    out.push(...intervals)
    if (out.length > MAX_INTERVALS) return null
  }
  return out
}

/** A line of shorthand as read. */
export interface ShorthandReading {
  /** The heading before the workout ("Threshold castle: ..."), or null when there is none. */
  title: string | null
  /** The workout itself, without the heading. */
  body: string
  intervals: WorkoutInterval[]
  /** The ceiling on Redline for the whole workout, when one is written and below 100. */
  maxRedline?: number
}

// The workout without a heading: its sets, and "max redline 80%" when it ends with that.
function readBody(body: string): Pick<ShorthandReading, 'intervals' | 'maxRedline'> | null {
  const m = body.match(/^(.*?)(?:\s?[,;])?\s+max\s?redline\s?(\d{1,3})\s?%$/i)
  if (m && Number(m[2]) <= 100) {
    const intervals = parseSets(m[1])
    if (intervals) return { intervals, ...(Number(m[2]) < 100 ? { maxRedline: Number(m[2]) } : {}) }
  }
  const intervals = parseSets(body)
  return intervals ? { intervals } : null
}

/**
 * A line of shorthand read in full: its heading, its intervals and its
 * ceiling on Redline. Null when the text is not a workout. The heading is the
 * text before the first colon followed by a space, when it has a letter in it
 * and what follows is a workout.
 */
export function readShorthand(text: string): ShorthandReading | null {
  const clean = normalize(text)
  if (clean === '') return null
  const at = clean.indexOf(': ')
  if (at > 0) {
    const title = clean.slice(0, at).trim()
    const body = clean.slice(at + 2).trim()
    const read = /[a-z]/i.test(title) && body !== '' ? readBody(body) : null
    if (read) return { title, body, ...read }
  }
  const read = readBody(clean)
  return read ? { title: null, body: clean, ...read } : null
}

/** The intervals a line of shorthand describes, or null when it is not one. */
export function parseShorthand(text: string): WorkoutInterval[] | null {
  return readShorthand(text)?.intervals ?? null
}

/** A session's heading and the workout under it. Text with no heading, or that is not a workout, is all body. */
export function splitTitle(text: string): { title: string | null; body: string } {
  const read = readShorthand(text)
  return read ? { title: read.title, body: read.body } : { title: null, body: text }
}

/** Shorthand under a heading. A heading that could not be read back is left off. */
export function withTitle(title: string, shorthand: string): string {
  const clean = title.replace(/\s+/g, ' ').replace(/:\s/g, ' ').trim()
  return clean !== '' && /[a-z]/i.test(clean) ? `${clean}: ${shorthand}` : shorthand
}

// ── A short name for a long line ────────────────────────────────────────────
// A plain line is its own best name: "3 x 20' / 5'r UT1 sr20-22". A line that
// breaks its pieces into steps of rate, drills or a pyramid can run to
// hundreds of characters, and nobody reads that as a title. Such a line is
// named by its pieces and what is done within them: "5 x 15' UT2 with drills".
// A piece here is rowing in one zone with no rest in it, however many segments
// the line writes it as. The rests are left out, as they are from a heading
// the plan guide writes ("3 x 12' AT pyramid").

/** A plain line longer than this is named by its pieces too. */
const LINE_MAX = 60
/** A name by pieces longer than this gives way to the zones alone. */
const NAME_MAX = 50

interface NamedPiece {
  /** The whole piece as shorthand writes a length. Null when it mixes time and distance. */
  length: string | null
  zone: string
  /** Its target as the line writes it, or just its zone when the segments differ. */
  target: string
  /** What is done within it: "with drills", "steps", "rate steps", or nothing. */
  how: string
}

const zoneOf = (iv: Target): string =>
  iv.band ?? iv.zoneCap ?? (iv.cpPercent != null ? 'CP' : iv.effortPercent != null ? 'effort' : iv.lockedWbalPercent != null ? 'redline' : '')

const distinct = (values: string[]) => [...new Set(values)]

function namedPiece(segments: WorkoutInterval[]): NamedPiece {
  const zone = zoneOf(segments[0])
  const targets = distinct(segments.map(targetText))
  let how = ''
  if (segments.length > 1) {
    // A note that is only a rate is not a drill.
    const drill = (iv: WorkoutInterval) => (iv.notes ?? '').trim() !== '' && !parseRate(iv.notes)
    const rates = distinct(segments.map((iv) => { const r = intervalRate(iv); return r ? `${r.min}-${r.max}` : '' }))
    if (segments.some(drill)) how = 'with drills'
    else if (targets.length > 1) how = 'steps'
    else if (rates.length > 1) how = 'rate steps'
  }
  const seconds = segments.reduce((sum, iv) => sum + (iv.work.kind === 'duration' ? iv.work.seconds : 0), 0)
  const meters = segments.reduce((sum, iv) => sum + (iv.work.kind === 'distance' ? iv.work.meters : 0), 0)
  const length = meters === 0 ? lengthText({ kind: 'duration', seconds }) : seconds === 0 ? lengthText({ kind: 'distance', meters }) : null
  return { length, zone, target: targets.length === 1 ? targets[0] : zone, how }
}

/**
 * A short name for a workout whose line is long or breaks its pieces into
 * segments. Null when the line as written is the better name.
 */
export function shortName(intervals: ReadonlyArray<WorkoutInterval>, written: string): string | null {
  const pieces: NamedPiece[] = []
  let run: WorkoutInterval[] = []
  intervals.forEach((iv, i) => {
    run.push(iv)
    const next = intervals[i + 1]
    if (!next || (iv.rest.kind === 'duration' && iv.rest.seconds > 0) || zoneOf(next) !== zoneOf(iv)) {
      pieces.push(namedPiece(run))
      run = []
    }
  })
  if (written.length <= LINE_MAX && pieces.every((p) => p.how === '')) return null

  // Written as shorthand writes pieces, so a run that repeats is counted.
  let name = pieces.every((p) => p.length !== null)
    ? fold(pieces.map((p) => ({ head: p.length ?? '', rest: '', tail: [p.target, p.how].map((t) => (t ? ` ${t}` : '')).join('') })))
    : ''
  if (name === '' || name.length > NAME_MAX) {
    const zones = distinct(pieces.map((p) => p.zone || 'best effort'))
    const hows = distinct(pieces.map((p) => p.how).filter(Boolean))
    // With more than one zone, what is done within a piece would not say which.
    name = zones.join(' + ') + (zones.length === 1 && hows.length === 1 ? ` ${hows[0]}` : '')
    name = name.charAt(0).toUpperCase() + name.slice(1)
  }
  return name.length < written.length ? name : null
}

/**
 * A workout named after its heading. With none, a plain line is its own name
 * and a long one is named by its pieces (see shortName). Null when the text is
 * not a workout.
 */
export function workoutFromShorthand(text: string, id = 'plan'): Workout | null {
  const read = readShorthand(text)
  if (!read) return null
  const written = text.replace(/\s+/g, ' ').trim()
  const workout: Workout = { id, name: read.title ?? shortName(read.intervals, written) ?? written, intervals: read.intervals }
  if (read.maxRedline !== undefined) workout.maxRedline = read.maxRedline
  return workout
}

/** What a session is called where it is listed: its workout's name, or the text as written when it is not a workout. */
export function sessionName(text: string): string {
  return workoutFromShorthand(text)?.name ?? text
}

/** A work or rest length as shorthand writes it: 10', 1:30, 2k, 800m. */
export function lengthText(rep: { kind: 'distance'; meters: number } | { kind: 'duration'; seconds: number }): string {
  if (rep.kind === 'distance') {
    return rep.meters >= 1000 && rep.meters % 500 === 0 ? `${rep.meters / 1000}k` : `${rep.meters}m`
  }
  const s = Math.round(rep.seconds)
  if (s % 60 === 0) return `${s / 60}'`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// A percentage with at most one decimal, which is finer than a split can be rowed to.
const share = (n: number) => String(Math.round(n * 10) / 10)

function targetText(iv: Target): string {
  if (iv.band) return iv.bandPercent !== undefined && iv.bandPercent !== 100 ? `${share(iv.bandPercent)}% ${iv.band}` : iv.band
  if (iv.zoneCap) return iv.zoneCap
  if (iv.cpPercent != null) return `${share(iv.cpPercent)}% CP`
  if (iv.effortPercent != null) return `${share(iv.effortPercent)}% effort`
  if (iv.lockedWbalPercent != null) return `redline ${share(100 - iv.lockedWbalPercent)}%`
  return ''
}

// One interval as it is written: its length, the rest after it, and the rest of the line.
interface Piece {
  head: string
  rest: string
  tail: string
}

function pieceOf(iv: WorkoutInterval): Piece {
  let tail = ''
  const target = targetText(iv)
  if (target) tail += ` ${target}`
  if (iv.rate) tail += iv.rate.min === iv.rate.max ? ` sr${iv.rate.min}` : ` sr${iv.rate.min}-${iv.rate.max}`
  // A note is closed by a square bracket, so one inside it is written round.
  const note = (iv.notes ?? '').replace(/\s+/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').trim()
  if (note !== '') tail += ` [${note}]`
  return { head: lengthText(iv.work), rest: iv.rest.kind === 'duration' ? lengthText(iv.rest) : '', tail }
}

const samePiece = (a: Piece, b: Piece) => a.head === b.head && a.rest === b.rest && a.tail === b.tail
// A rest ends in r, so it cannot be taken for anything else: "/ 5'r".
const restText = (rest: string) => (rest ? ` / ${rest}r` : '')
const writePiece = (p: Piece) => `${p.head}${restText(p.rest)}${p.tail}`

// Pieces joined with +. A run that repeats is written once and counted:
// "4 x 2k / 5'r AT" for one piece, brackets for several.
function fold(pieces: Piece[]): string {
  const out: string[] = []
  for (let i = 0; i < pieces.length; ) {
    // The length of run and number of repeats that take in the most pieces from here.
    let size = 1
    let times = 1
    for (let p = 1; i + 2 * p <= pieces.length; p++) {
      let r = 1
      while (i + (r + 1) * p <= pieces.length && pieces.slice(i, i + p).every((piece, k) => samePiece(piece, pieces[i + r * p + k]))) r++
      if (r >= 2 && r * p > times * size) {
        size = p
        times = r
      }
    }
    if (size === 1) out.push(`${times > 1 ? `${times} x ` : ''}${writePiece(pieces[i])}`)
    else {
      // The rest after the last piece of the run is the rest after the brackets.
      const last = pieces[i + size - 1]
      const inner = fold([...pieces.slice(i, i + size - 1), { ...last, rest: '' }])
      out.push(`${times} x (${inner})${restText(last.rest)}`)
    }
    i += size * times
  }
  return out.join(' + ')
}

/**
 * A workout written as shorthand, in characters that are easy to type. Any
 * workout can be written; null only when it has no intervals. A percentage is
 * written to one decimal place.
 */
export function formatShorthand(workout: Pick<Workout, 'intervals' | 'maxRedline'>): string | null {
  if (workout.intervals.length === 0) return null
  const text = fold(workout.intervals.map(pieceOf))
  const max = workout.maxRedline
  return typeof max === 'number' && max < 100 ? `${text} max redline ${Math.round(Math.max(0, max))}%` : text
}

/**
 * A saved workout as a line a plan can hold: its shorthand under its name, so
 * the plan shows the name and keeps the whole workout. The name is left off
 * when it says no more than the line would: when it is itself a workout
 * ("3 × 30′", "2K"), or was never given. Null when the workout has no
 * intervals.
 */
export function libraryLine(workout: Pick<Workout, 'name' | 'intervals' | 'maxRedline'>): string | null {
  const line = formatShorthand(workout)
  if (!line) return null
  const name = workout.name.replace(/\s+/g, ' ').trim()
  const plain = name === '' || name === NEW_WORKOUT_NAME || name === UNNAMED_WORKOUT_NAME || parseShorthand(name) !== null
  return plain ? line : withTitle(name, line)
}
