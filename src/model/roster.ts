import { fitProfile, withZones, type FittedProfile, type ZoneConfig } from './pacing'
import { TIER_DEFS, type Tier } from './tiers'
import { parseTime, formatTime } from '../lib/time'

// One rower on a coach's squad list. Times are kept as typed ("7:02.4") so
// the list round-trips through CSV without reformatting.
export interface RosterRower {
  id: string
  name: string
  twoK: string
  // Optional. When valid, CP and W' are fit from the (2K, 6K) pair instead of
  // the tier average.
  sixK?: string
  // Optional per-rower tier; falls back to the squad default.
  tier?: NamedTier
}

export type NamedTier = Exclude<Tier, 'custom'>
export const NAMED_TIERS: NamedTier[] = ['world-class', 'competitive', 'recreational']

export function parseTier(raw: string | undefined): NamedTier | undefined {
  const t = (raw ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-')
  if (!t) return undefined
  if (t === 'wc' || t === 'world' || t === 'elite') return 'world-class'
  if (t === 'comp' || t === 'club') return 'competitive'
  if (t === 'rec') return 'recreational'
  return NAMED_TIERS.find((n) => n === t)
}

let rowerCounter = 0
export function newRowerId(): string {
  rowerCounter += 1
  return `r-${Date.now().toString(36)}-${rowerCounter.toString(36)}`
}

export interface RosterParseResult {
  rowers: RosterRower[]
  // Human-readable problems, one per rejected line.
  errors: string[]
}

// Parse pasted roster text. One rower per line: name, 2K, optional 6K,
// optional tier. Commas, tabs or semicolons separate fields, so a paste from
// a spreadsheet works. A header row is skipped.
export function parseRoster(text: string): RosterParseResult {
  const rowers: RosterRower[] = []
  const errors: string[] = []
  const lines = text.split(/\r?\n/)
  lines.forEach((line, idx) => {
    if (line.trim() === '') return
    const cells = line.split(/[,\t;]/).map((c) => c.trim())
    const [name, twoK, third, fourth] = cells
    if (idx === 0 && /name/i.test(name ?? '') && !isFinite(parseTime(twoK ?? ''))) return
    if (!name) {
      errors.push(`Line ${idx + 1}: missing name`)
      return
    }
    const t2 = parseTime(twoK ?? '')
    if (!isFinite(t2) || t2 < 300 || t2 > 900) {
      errors.push(`Line ${idx + 1} (${name}): 2K "${twoK ?? ''}" is not a time between 5:00 and 15:00`)
      return
    }
    const rower: RosterRower = { id: newRowerId(), name, twoK: twoK! }
    // The third column is a 6K if it parses as a time, otherwise a tier.
    let tierCell = fourth
    if (third) {
      if (isFinite(parseTime(third))) rower.sixK = third
      else tierCell = third
    }
    const tier = parseTier(tierCell)
    if (tier) rower.tier = tier
    else if (tierCell) errors.push(`Line ${idx + 1} (${name}): unknown tier "${tierCell}", using the squad default`)
    rowers.push(rower)
  })
  return { rowers, errors }
}

export function rosterToCsv(rowers: RosterRower[]): string {
  const rows = rowers.map((r) =>
    [r.name.replace(/[,\t;]/g, ' '), r.twoK, r.sixK ?? '', r.tier ?? ''].join(','),
  )
  return ['name,2k,6k,tier', ...rows].join('\n')
}

export interface RowerFit {
  fit: FittedProfile | null
  // What the fit is based on, for the sheet's "basis" column.
  basis: string
  // Set when something the coach entered was ignored.
  warning?: string
}

export function fitRower(
  rower: RosterRower,
  defaultTier: NamedTier,
  // Squad-wide UT percentages. Lactate values are personal and not applied here.
  zones?: ZoneConfig | null,
): RowerFit {
  const rf = fitRowerBase(rower, defaultTier)
  return rf.fit ? { ...rf, fit: withZones(rf.fit, zones) } : rf
}

function fitRowerBase(rower: RosterRower, defaultTier: NamedTier): RowerFit {
  const twoKSeconds = parseTime(rower.twoK)
  if (!isFinite(twoKSeconds) || twoKSeconds < 300 || twoKSeconds > 900) {
    return { fit: null, basis: '—', warning: '2K must be between 5:00 and 15:00' }
  }
  const tier = rower.tier ?? defaultTier
  const tierLabel = TIER_DEFS[tier].label
  const sixKSeconds = rower.sixK ? parseTime(rower.sixK) : NaN
  if (rower.sixK && rower.sixK.trim() !== '') {
    // Same rule as the Profile tab: the 6K split must be slower than the 2K.
    if (isFinite(sixKSeconds) && sixKSeconds > 3 * twoKSeconds) {
      const fit = fitProfile({ twoKSeconds, tier, sixKSeconds })
      // A 6K only slightly slower than the 2K split implies an implausibly
      // small reserve; fall back rather than print splits from a bad fit.
      if (fit.wPrimeJoules > 0 && fit.cpWatts > 0) return { fit, basis: '2K + 6K' }
    }
    return {
      fit: fitProfile({ twoKSeconds, tier }),
      basis: `2K, ${tierLabel}`,
      warning: `6K ignored: must be slower than ${formatTime(3 * twoKSeconds)}`,
    }
  }
  return { fit: fitProfile({ twoKSeconds, tier }), basis: `2K, ${tierLabel}` }
}
