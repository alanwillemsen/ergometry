import { groupIntervals } from './cardGrouping'
import type { Band, Rep, Rest, Workout, WorkoutInterval, ZoneCap } from './workouts'

// Workout shorthand: one line of text a coach can type into a spreadsheet
// cell, read into a full workout.
//
//   3 x 30' / 1' UT2 r18-20     3 × 30 min, 1 min rest, UT2, rate 18 to 20
//   4 x 2k / 5' AT r24          4 × 2000 m, 5 min rest, AT, rate 24
//   8 x 250m / 2'               no zone: Best effort
//   5 x 5:00 / 5:00r            times may be written m:ss
//   2 x 20' / 5' UT1 + 10' AT   sets joined with +
//   3 x (5' r18 + 3' r20 + 2' r22) / 1' UT2
//                               sets in brackets, rowed as one and repeated
//   2' UT2 r18 [legs only]      a note for the rower in square brackets
//   2K   or   6K test           a single piece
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

// The rest after a work length. Written after a slash ("/ 5'"), after "w/" or
// "with", or with nothing in front when it ends in r or rest ("5'r"). A bare
// number is minutes up to 10 and seconds above that, the way "/5r" and "/90r"
// are meant. `false` means there is something here that is not a rest.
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

interface Mods {
  band?: Band
  zoneCap?: ZoneCap
  rate?: Rate
  notes?: string
}

// What follows the work and rest: zone, rate and a note in square brackets,
// in any order. Null when there is anything else.
function takeMods(s: Scan): Mods | null {
  const mods: Mods = {}
  let zone: string | null = null
  for (;;) {
    take(s, /^[\s,]+/)
    if (s.rest === '') break
    // "@ UT2", "@ r24": the sign adds nothing.
    take(s, /^@\s?/)

    let m = take(s, /^(?:rate|s\/r|sr|r)\s?(\d{2})(?:\s?-\s?(\d{2}))?(?![\d.:a-z])/i)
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

    m = s.rest.match(ZONE_RE)
    if (m) {
      // A lower-case "at" before another zone or a rate is the word, not the zone.
      if (m[1] === 'at') {
        const after = s.rest.slice(2).trimStart()
        if (ZONE_RE.test(after) || /^(?:rate|s\/r|sr|r)\s?\d{2}/i.test(after) || /^\d{2}(?:\s?-\s?\d{2})?\s?spm/i.test(after)) {
          s.rest = after
          continue
        }
      }
      if (zone) return null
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

// One set: "3 x 30' / 1' UT2 r18-20", or sets in brackets rowed as one and
// repeated, "3 x (5' r18 + 3' r20 + 2' r22) / 1' UT2". A rest after the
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
      if (!iv.band && !iv.zoneCap) {
        if (mods.band) iv.band = mods.band
        if (mods.zoneCap) iv.zoneCap = mods.zoneCap
      }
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
    if (mods.band) iv.band = mods.band
    if (mods.zoneCap) iv.zoneCap = mods.zoneCap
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

/** The intervals a line of shorthand describes, or null when it is not one. */
export function parseShorthand(text: string): WorkoutInterval[] | null {
  const clean = normalize(text)
  if (clean === '') return null
  return parseSets(clean)
}

/** A workout named after its own shorthand, or null when the text is not one. */
export function workoutFromShorthand(text: string, id = 'plan'): Workout | null {
  const intervals = parseShorthand(text)
  return intervals ? { id, name: text.replace(/\s+/g, ' ').trim(), intervals } : null
}

function lengthText(rep: { kind: 'distance'; meters: number } | { kind: 'duration'; seconds: number }): string {
  if (rep.kind === 'distance') {
    return rep.meters >= 1000 && rep.meters % 500 === 0 ? `${rep.meters / 1000}k` : `${rep.meters}m`
  }
  const s = Math.round(rep.seconds)
  if (s % 60 === 0) return `${s / 60}'`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const sameRate = (a?: Rate, b?: Rate) => a?.min === b?.min && a?.max === b?.max

/**
 * A workout written as shorthand, in characters that are easy to type. Null
 * when the workout holds something shorthand cannot say: a typed split, a
 * Redline target, or a lowered Redline ceiling.
 */
export function formatShorthand(workout: Pick<Workout, 'intervals' | 'maxRedline'>): string | null {
  if (typeof workout.maxRedline === 'number' && workout.maxRedline < 100) return null
  const ivs = workout.intervals
  if (ivs.length === 0) return null
  const parts: string[] = []
  for (const g of groupIntervals(ivs)) {
    const members = ivs.slice(g.startIdx, g.startIdx + g.count)
    const first = members[0]
    for (const iv of members) {
      if (iv.cpPercent != null || iv.effortPercent != null || iv.lockedWbalPercent != null) return null
      // Pieces that differ only in their note are not one "N x" set.
      if ((iv.notes ?? '').trim() !== (first.notes ?? '').trim()) return null
      if (!sameRate(iv.rate, first.rate)) return null
      // A group whose last rep has no rest (an older save) reads back with one.
      if (iv.rest.kind !== first.rest.kind) return null
    }
    let text = g.count > 1 ? `${g.count} x ` : ''
    text += lengthText(first.work)
    if (first.rest.kind === 'duration') text += ` / ${lengthText(first.rest)}`
    const zone = first.band ?? first.zoneCap
    if (zone) text += ` ${zone}`
    if (first.rate) {
      text += first.rate.min === first.rate.max ? ` r${first.rate.min}` : ` r${first.rate.min}-${first.rate.max}`
    }
    const note = (first.notes ?? '').replace(/\s+/g, ' ').trim()
    if (note !== '') {
      if (/[[\]]/.test(note)) return null
      text += ` [${note}]`
    }
    parts.push(text)
  }
  return parts.join(' + ')
}
