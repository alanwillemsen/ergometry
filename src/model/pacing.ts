import {
  TIER_DEFS,
  type Tier,
} from './tiers'
import type { Band } from './workouts'

// Concept2's published relation: watts = 2.80 / (pace_in_seconds_per_meter)^3
// With split expressed as seconds per 500m: pace = split/500, so
//   watts = 2.80 * 500^3 / split^3 = K / split^3, K = 350,000,000
export const K_C2 = 2.80 * 500 ** 3

export function powerFromSplit(splitSecondsPer500m: number): number {
  return K_C2 / splitSecondsPer500m ** 3
}

export function splitFromPower(powerWatts: number): number {
  return Math.cbrt(K_C2 / powerWatts)
}

export function distanceTimeFromSplit(splitSeconds: number, meters: number): number {
  return (meters * splitSeconds) / 500
}

// Solve for the split an athlete (CP, W') would hold over `meters`, assuming
// a single all-out effort with no partial recovery. Derivation:
//   P = K / split^3   and   P = CP + W'/t   and   t = D*split/500
// => CP * split^3 + (500*W'/D) * split^2 - K = 0
// Newton iteration converges in <10 steps from any reasonable start.
export function solveSplitForDistance(
  cpWatts: number,
  wPrimeJoules: number,
  meters: number,
  initialSplit = 110, // ~1:50
): number {
  const a = cpWatts
  const b = (500 * wPrimeJoules) / meters
  let x = initialSplit
  for (let i = 0; i < 60; i++) {
    const f = a * x ** 3 + b * x ** 2 - K_C2
    const fp = 3 * a * x ** 2 + 2 * b * x
    const dx = f / fp
    x -= dx
    if (Math.abs(dx) < 1e-9) break
  }
  return x
}

// Morton 3-param: solve K/s^3 = CP + W'_M/(D*s/500 + k) for the split s of a
// single all-out effort over `meters`. Morton places a finite P_peak asymptote
// at t→0, so unlike the 2-param CP+W'/t curve it doesn't blow up at short
// distances and can serve as the physiological ceiling without a flat cap.
// Newton iteration on s.
export function solveSplitForDistanceMorton(
  cpWatts: number,
  wPrimeMortonJoules: number,
  kSeconds: number,
  meters: number,
  initialSplit = 110,
): number {
  let x = initialSplit
  for (let i = 0; i < 80; i++) {
    const t = (meters * x) / 500
    const denom = t + kSeconds
    const f = K_C2 / x ** 3 - cpWatts - wPrimeMortonJoules / denom
    // df/dx = -3K/x^4 - dP/dx; dP/dx = -W'_M · (meters/500) / (t+k)^2
    const fp = -3 * K_C2 / x ** 4 + (wPrimeMortonJoules * (meters / 500)) / denom ** 2
    const dx = f / fp
    x -= dx
    if (Math.abs(dx) < 1e-9) break
  }
  return x
}

// Morton P(t) evaluated at a known duration (for time-based work phases).
export function mortonPowerAtDuration(
  cpWatts: number,
  wPrimeMortonJoules: number,
  kSeconds: number,
  seconds: number,
): number {
  return cpWatts + wPrimeMortonJoules / (seconds + kSeconds)
}

export interface AthleteProfile {
  twoKSeconds: number
  tier: Tier
  /**
   * Sub-CP τ blend α ∈ [0, 1]. Only honoured when tier === 'custom';
   * named tiers use their own α from TIER_DEFS.
   */
  customRecoveryAlpha?: number
  /**
   * Measured 5-stroke peak power (W) from a PM5 force-curve test. Only
   * honoured when tier === 'custom'. When provided, the Morton ceiling's
   * P_peak asymptote is anchored to this value (peakRatio = pPeak / P_2K)
   * instead of the tier default — useful for athletes whose sprint reserve
   * doesn't match the tier mean (powerful rower with modest 2K, or vice
   * versa). Doesn't affect long-piece predictions, only short reps (~<30 s).
   */
  customPeakPowerWatts?: number
  /**
   * The preset tier that supplies whatever the rower has not measured. Only
   * read when tier === 'custom' and there is no 6K: with a 6K the tier is
   * worked out from the fitted CP share instead (see `nearestTier`).
   * Absent = Competitive.
   */
  estimateTier?: PresetTier
  sixKSeconds?: number
  restPowerWatts?: number
}

export interface FittedProfile {
  cpWatts: number
  /** Skiba 2-param W' used by the W'bal simulator for interval dynamics. */
  wPrimeJoules: number
  /**
   * Morton 3-param W', paired with kSeconds below. Used only for the
   * short-duration ceiling P(t) = CP + W'_M/(t+k); it's larger than
   * wPrimeJoules by a factor (t_2K+k)/t_2K.
   */
  wPrimeMortonJoules: number
  /**
   * Morton time offset (seconds). Sets P_peak = CP + W'_M/k at t→0:
   *   k = t_2K · (1 − r) / (peakRatio − 1)
   * where r = CP/P_2K. Smaller k → higher peak, steeper curve at short t.
   */
  kSeconds: number
  /**
   * Long-duration CP decay coefficient (log10 form), scaled by the athlete's
   * aerobic fraction so less-aerobic athletes fade more on 30+ min efforts:
   *   k = 0.16 · (1 − CP/P_2K)
   * Anchored at world-class (ratio 0.75, k = 0.04 — matches Jensen 60').
   */
  decayK: number
  /**
   * Sub-CP τ blend α ∈ [0, 1]: 0 = pure Skiba (slow recovery, mixed cohort),
   * 1 = pure Bartram (fast recovery, elite cohort), in-between = linear
   * interpolation of the two τ formulas at each rest power. Doesn't affect
   * long-piece (2K, 6K, 60′) predictions — τ only enters during sub-CP rests.
   */
  recoveryAlpha: number
  source: 'tier' | 'tier+refinement' | 'custom'
  /** Power at the athlete's 2K pace. */
  p2kWatts: number
  /**
   * The preset tier every number not taken from the rower's own tests came
   * from: the chosen tier, or for tier 'custom' the one picked or derived.
   */
  estimateTier: PresetTier
  /**
   * Band powers from the coach's zone settings (see `withZones`). When
   * absent, bands use the built-in CP-relative defaults in `bandPower`.
   */
  bandWatts?: Record<Band, number>
  /**
   * Power at the first lactate threshold (LT1), measured or the 87%-of-LT2
   * guide. Attached by `withZones`; it is the ceiling ("max") for UT2.
   */
  lt1Watts?: number
}

/**
 * Coach's zone settings. Threshold (AT) is the one physiologically anchored
 * power; UT2 and UT1 are chosen points below it, stated as a percent of AT.
 * A lactate test, when available, replaces the estimates for the zones only:
 * the Redline model keeps using CP fitted from performance.
 */
export interface ZoneConfig {
  ut2Pct: number
  ut1Pct: number
  /** Measured power at the first lactate threshold (lactate starts to rise). */
  lt1Watts?: number
  /** Measured power at the second lactate threshold (highest steady state). */
  lt2Watts?: number
}

// 0.75 / 0.90 of threshold are a coaching convention, not a measurement.
export const DEFAULT_ZONE_CONFIG: ZoneConfig = { ut2Pct: 75, ut1Pct: 90 }

// Where the first threshold sits relative to the second when it has not been
// measured. In Nevill, Allen & Ingham 2011 (76 world-championship finalists)
// the 2 mmol/L power is 86–87% of the 4 mmol/L power in all four groups
// (320/368, 283/327, 225/262, 206/238 W). Elite data at fixed lactate levels,
// so this is a guide to the UT2/UT1 boundary, not a measured threshold.
export const LT1_SHARE_OF_AT = 0.87

export function zoneConfigError(z: ZoneConfig): string | null {
  if (![z.ut2Pct, z.ut1Pct].every((v) => isFinite(v) && v >= 30 && v < 100)) {
    return 'UT2 and UT1 must each be between 30% and 99% of threshold.'
  }
  if (!(z.ut2Pct < z.ut1Pct)) return 'UT2 must be lower than UT1.'
  return null
}

// Lactate-test powers are only used when they are physically sensible for
// this rower. Returns a message, or null when usable (or absent).
export function lactateError(z: ZoneConfig, p2kWatts: number): string | null {
  const { lt1Watts: lt1, lt2Watts: lt2 } = z
  if (lt2 !== undefined && !(lt2 > 0.4 * p2kWatts && lt2 < p2kWatts)) {
    return 'The second-threshold split must be slower than your 2K split (and not implausibly slow).'
  }
  if (lt1 !== undefined && !(lt1 > 0.3 * p2kWatts && lt1 < p2kWatts)) {
    return 'The first-threshold split must be slower than your 2K split (and not implausibly slow).'
  }
  if (lt1 !== undefined && lt2 !== undefined && !(lt1 < lt2)) {
    return 'The first threshold must be a slower split than the second.'
  }
  return null
}

export interface ResolvedZones {
  atWatts: number
  atSource: 'lactate' | 'model'
  ut1Watts: number
  ut2Watts: number
  /** UT2/UT1 boundary: measured first threshold, or the 87%-of-AT guide. */
  lt1Watts: number
  lt1Source: 'lactate' | 'guide'
}

export function resolveZones(fit: FittedProfile, config?: ZoneConfig | null): ResolvedZones {
  const z = config && !zoneConfigError(config) ? config : DEFAULT_ZONE_CONFIG
  const lactateOk = !!config && !lactateError(config, fit.p2kWatts)
  const lt2 = lactateOk ? config!.lt2Watts : undefined
  const lt1 = lactateOk ? config!.lt1Watts : undefined
  const atWatts = lt2 ?? fit.cpWatts
  return {
    atWatts,
    atSource: lt2 !== undefined ? 'lactate' : 'model',
    ut1Watts: (z.ut1Pct / 100) * atWatts,
    ut2Watts: (z.ut2Pct / 100) * atWatts,
    lt1Watts: lt1 ?? LT1_SHARE_OF_AT * atWatts,
    lt1Source: lt1 !== undefined ? 'lactate' : 'guide',
  }
}

// Attach the coach's zones to a fitted profile so banded intervals use them.
export function withZones(fit: FittedProfile, config?: ZoneConfig | null): FittedProfile {
  if (!config) return fit
  const r = resolveZones(fit, config)
  return {
    ...fit,
    bandWatts: { UT2: r.ut2Watts, UT1: r.ut1Watts, AT: r.atWatts },
    lt1Watts: r.lt1Watts,
  }
}

// The fastest power still inside a band, shown to the rower as "max":
//   UT2 → LT1 (measured, or 87% of LT2 power)
//   UT1 → LT2 (the AT anchor)
// AT has no ceiling of its own. Returns null when the band's target already
// sits at or above its ceiling (a misconfigured zone), so no max is shown.
export function bandMaxPower(band: Band, fit: FittedProfile): number | null {
  const at = fit.bandWatts?.AT ?? fit.cpWatts
  const target = fit.bandWatts?.[band] ?? bandPower(band, fit.cpWatts)
  const max = band === 'UT2' ? (fit.lt1Watts ?? LT1_SHARE_OF_AT * at) : band === 'UT1' ? at : null
  if (max === null || !(max > target * 1.001)) return null
  return max
}

// Per-interval max split (seconds per 500 m): the fastest split still in the
// zone, for intervals whose split lands in UT2 (max LT1) or below LT2 in UT1
// (max LT2). Null elsewhere. The zone comes from the split, not from which
// target was picked, so a typed or dragged split in UT2 gets a max as well.
export function zoneMaxSplits(
  splitsSeconds: ReadonlyArray<number>,
  fit: FittedProfile,
): Array<number | null> {
  const lt2 = fit.bandWatts?.AT ?? fit.cpWatts
  return splitsSeconds.map((split) => {
    if (!(split > 0) || !isFinite(split)) return null
    const power = powerFromSplit(split)
    const zone = trainingZoneOf(power, fit)
    const max = zone === 'UT2' ? trainingZoneFloors(fit).UT1 : zone === 'UT1' ? lt2 : null
    if (max === null || !(max > power * 1.001)) return null
    return splitFromPower(max)
  })
}

/** The zone each interval's split lands in. */
export function intervalZones(splitsSeconds: ReadonlyArray<number>, fit: FittedProfile): TrainingZone[] {
  return splitsSeconds.map((split) => trainingZoneOf(powerFromSplit(split), fit))
}

/** Where a zone's pill sends the split: the set target for UT2, UT1 and AT,
 *  the middle of TR by power, and 2K pace (the bottom of AN). */
export function zonePillPower(zone: TrainingZone, fit: FittedProfile): number {
  const f = trainingZoneFloors(fit)
  if (zone === 'TR') return (f.TR + f.AN) / 2
  if (zone === 'AN') return f.AN
  return fit.bandWatts?.[zone] ?? bandPower(zone, fit.cpWatts)
}

const DECAY_COEFF = 0.16
export function decayKForRatio(cpRatio: number): number {
  return DECAY_COEFF * Math.max(0, 1 - cpRatio)
}

/** The tiers that carry their own numbers (everything but 'custom'). */
export type PresetTier = Exclude<Tier, 'custom'>
const PRESET_TIERS: PresetTier[] = ['world-class', 'competitive', 'recreational']

/** The preset tier whose CP share of 2K power is closest to `cpRatio`. */
export function nearestTier(cpRatio: number): PresetTier {
  let best: PresetTier = 'competitive'
  for (const t of PRESET_TIERS) {
    if (Math.abs(TIER_DEFS[t].cpRatio - cpRatio) < Math.abs(TIER_DEFS[best].cpRatio - cpRatio)) best = t
  }
  return best
}

// Morton k from tier ratios: k = t_2K · (1−r) / (rp−1).
// Derived so P(t_2K) = P_2K and P(0) = rp·P_2K both hold exactly.
export function mortonKFromRatios(
  twoKSeconds: number,
  cpRatio: number,
  peakRatio: number,
): number {
  return (twoKSeconds * (1 - cpRatio)) / (peakRatio - 1)
}

// Derive CP and W' from a single (P_2K, t_2K) point plus a tier-implied CP ratio.
// CP = ratio * P_2K; W' follows exactly from P_2K = CP + W'/t_2K.
export function fitFromTier(
  twoKSeconds: number,
  cpRatio: number,
): { cpWatts: number; wPrimeJoules: number } {
  const twoKSplit = twoKSeconds / 4
  const p2k = powerFromSplit(twoKSplit)
  const cp = cpRatio * p2k
  const wPrime = (p2k - cp) * twoKSeconds
  return { cpWatts: cp, wPrimeJoules: wPrime }
}

// Least-squares fit of P = CP + W'/t to N >= 2 (P, t) points.
// Linear in (CP, W') with design columns [1, 1/t]. Closed-form normal equations.
export function fitLinearCPWPrime(
  points: Array<{ powerWatts: number; durationSeconds: number }>,
): { cpWatts: number; wPrimeJoules: number } {
  let sumInvT = 0,
    sumInvT2 = 0,
    sumP = 0,
    sumPInvT = 0
  const n = points.length
  for (const p of points) {
    const invT = 1 / p.durationSeconds
    sumInvT += invT
    sumInvT2 += invT * invT
    sumP += p.powerWatts
    sumPInvT += p.powerWatts * invT
  }
  const det = n * sumInvT2 - sumInvT * sumInvT
  const cp = (sumInvT2 * sumP - sumInvT * sumPInvT) / det
  const wPrime = (n * sumPInvT - sumInvT * sumP) / det
  return { cpWatts: cp, wPrimeJoules: wPrime }
}

export function fitProfile(profile: AthleteProfile): FittedProfile {
  const isCustom = profile.tier === 'custom'
  const twoKSplit = profile.twoKSeconds / 4
  const p2k = powerFromSplit(twoKSplit)

  let cpWatts: number
  let wPrimeJoules: number
  let cpRatioActual: number
  let source: FittedProfile['source']
  // Where the unmeasured numbers come from.
  let base: PresetTier

  if (profile.sixKSeconds !== undefined) {
    const split6k = profile.sixKSeconds / 12
    const points = [
      { powerWatts: p2k, durationSeconds: profile.twoKSeconds },
      { powerWatts: powerFromSplit(split6k), durationSeconds: profile.sixKSeconds },
    ]
    const fit = fitLinearCPWPrime(points)
    cpWatts = fit.cpWatts
    wPrimeJoules = fit.wPrimeJoules
    cpRatioActual = cpWatts / p2k
    source = isCustom ? 'custom' : 'tier+refinement'
    // The 2K-to-6K fade is what a tier describes, so with both tests the tier
    // is read off the fit rather than chosen.
    base = profile.tier === 'custom' ? nearestTier(cpRatioActual) : profile.tier
  } else {
    base = profile.tier === 'custom' ? (profile.estimateTier ?? 'competitive') : profile.tier
    cpRatioActual = TIER_DEFS[base].cpRatio
    const fit = fitFromTier(profile.twoKSeconds, cpRatioActual)
    cpWatts = fit.cpWatts
    wPrimeJoules = fit.wPrimeJoules
    source = isCustom ? 'custom' : 'tier'
  }

  // Peak power: measured (tier 'custom' only) or the base tier's multiple of
  // 2K power. A measured peak at or below 2K power is nonsense and would make
  // Morton's k negative, so it falls back to the estimate.
  let peakRatio = TIER_DEFS[base].peakRatio
  const peak = profile.customPeakPowerWatts
  if (isCustom && peak !== undefined && isFinite(peak) && peak / p2k > 1) peakRatio = peak / p2k

  // Recovery speed: set by hand (tier 'custom' only) or the base tier's.
  const recoveryAlpha =
    isCustom && profile.customRecoveryAlpha !== undefined
      ? Math.max(0, Math.min(1, profile.customRecoveryAlpha))
      : TIER_DEFS[base].recoveryAlpha

  // Morton ceiling params: W'_M is sized so that P(t_2K) = P_2K exactly using
  // the same CP. A single 6K point doesn't constrain the sprint end.
  const kSeconds = mortonKFromRatios(profile.twoKSeconds, cpRatioActual, peakRatio)
  const wPrimeMortonJoules = (p2k - cpWatts) * (profile.twoKSeconds + kSeconds)

  return {
    cpWatts,
    wPrimeJoules,
    wPrimeMortonJoules,
    kSeconds,
    decayK: decayKForRatio(cpRatioActual),
    recoveryAlpha,
    source,
    p2kWatts: p2k,
    estimateTier: base,
  }
}

// Time an athlete covers `meters` at their CP/W' optimal pace (no rest).
export function impliedDistanceTime(cpWatts: number, wPrimeJoules: number, meters: number): number {
  const split = solveSplitForDistance(cpWatts, wPrimeJoules, meters)
  return distanceTimeFromSplit(split, meters)
}

// Default training-band anchors, used unless the coach changes them (see
// `withZones`). The UT fractions are a coaching convention, not a measured
// result:
//
//   UT2   0.75 · CP   deep aerobic
//   UT1   0.90 · CP   top aerobic
//   AT    1.00 · CP   at critical power (W' neutral)
//
// AT is "at CP", not maximal lactate steady state: rowing studies disagree on
// whether CP sits above or below MLSS, and the answer depends on how CP was
// estimated. For the Competitive tier these work out to 53 / 63 / 70 % of 2K
// power, at or below the elite 2 and 4 mmol/L powers (67–76 % and 77–88 % of
// 2K power; Nevill, Allen & Ingham 2011).
//
// Above-CP zones (VO₂max / anaerobic) are handled by the solver's default
// "Auto" mode — it pushes power toward the Morton ceiling over the whole set,
// giving each interval its own length-appropriate drain-regime power.
export function bandPower(band: Band, cpWatts: number): number {
  switch (band) {
    case 'UT2':
      return 0.75 * cpWatts
    case 'UT1':
      return 0.90 * cpWatts
    case 'AT':
      return cpWatts
  }
}

// How a live split sits against a zone's target and max, for the colour of
// the fullscreen target. Splits are seconds per 500 m, so smaller is faster.
//   slow   more than PACE_TARGET_TOLERANCE slower than the target
//   on     from there up to PACE_NEAR_MAX short of the max
//   near   within PACE_NEAR_MAX of the max
//   over   faster than the max by more than PACE_OVER_MARGIN
// The margins are starting values chosen for readability, not measurements.
export const PACE_TARGET_TOLERANCE = 2
export const PACE_NEAR_MAX = 3
export const PACE_OVER_MARGIN = 0.5
export type PaceZone = 'slow' | 'on' | 'near' | 'over'

export function paceZone(liveSplit: number, targetSplit: number, maxSplit: number): PaceZone {
  if (liveSplit < maxSplit - PACE_OVER_MARGIN) return 'over'
  // A narrow zone keeps at least half its width for "on".
  const near = Math.min(PACE_NEAR_MAX, (targetSplit - maxSplit) / 2)
  if (liveSplit < maxSplit + near) return 'near'
  if (liveSplit <= targetSplit + PACE_TARGET_TOLERANCE) return 'on'
  return 'slow'
}

// ── Training zones for a whole workout ──────────────────────────────────────
// The five rowing zones, by power. Edges sit on physiological lines:
//   UT2 | UT1   LT1 (measured, or the 87%-of-LT2 guide)
//   UT1 | AT    5% of LT2 power below LT2
//   AT  | TR    5% of LT2 power above LT2
//   TR  | AN    2K power, standing in for power at VO2max
// AT straddles LT2 so a piece rowed right at LT2 is not on a zone edge; the
// 5% half-width is a convention, not a measurement. 2K power is used for the
// VO2max line because a 2K is rowed within a few percent of that power and
// it is the one maximal effort every profile has.
export const TRAINING_ZONES = ['UT2', 'UT1', 'AT', 'TR', 'AN'] as const
export type TrainingZone = (typeof TRAINING_ZONES)[number]
export const AT_ZONE_HALF_WIDTH = 0.05

/** Lowest power of each zone above UT2, in watts. */
export function trainingZoneFloors(fit: FittedProfile): Record<Exclude<TrainingZone, 'UT2'>, number> {
  const lt2 = fit.bandWatts?.AT ?? fit.cpWatts
  const lt1 = fit.lt1Watts ?? LT1_SHARE_OF_AT * lt2
  const at = Math.max(lt1, (1 - AT_ZONE_HALF_WIDTH) * lt2)
  const tr = (1 + AT_ZONE_HALF_WIDTH) * lt2
  return { UT1: Math.min(lt1, at), AT: at, TR: tr, AN: Math.max(tr, fit.p2kWatts) }
}

export function trainingZoneOf(powerWatts: number, fit: FittedProfile): TrainingZone {
  const f = trainingZoneFloors(fit)
  // Slack worth 0.05 s per 500 m, so a piece whose displayed split is the
  // edge (a predicted 2K at 2K pace, say) lands in the upper zone despite
  // rounding. Power goes with the cube of speed, hence three times the split's share.
  const p = powerWatts * (1 + (3 * 0.05) / splitFromPower(powerWatts))
  return p >= f.AN ? 'AN' : p >= f.TR ? 'TR' : p >= f.AT ? 'AT' : p >= f.UT1 ? 'UT1' : 'UT2'
}

/** Work seconds a workout spends in each zone, from its predicted splits. */
export function zoneWorkSeconds(
  intervals: ReadonlyArray<{ work: { kind: 'distance'; meters: number } | { kind: 'duration'; seconds: number } }>,
  splitsSeconds: ReadonlyArray<number>,
  fit: FittedProfile,
): Record<TrainingZone, number> {
  const out: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
  intervals.forEach((iv, i) => {
    const split = splitsSeconds[i]
    if (!(split > 0) || !isFinite(split)) return
    const seconds = iv.work.kind === 'duration' ? iv.work.seconds : (iv.work.meters * split) / 500
    out[trainingZoneOf(powerFromSplit(split), fit)] += seconds
  })
  return out
}

// ── Reserve as time to exhaustion ───────────────────────────────────────────
// "Redline" is the share of W' (the reserve above critical power) that has
// been used. Few rowers know what W' is, but everyone knows exhaustion, so the
// same figure is shown as how long the rower could keep going at a given
// split: reserve left, divided by how fast that split drains it.
//   sustainable  the split is at or below critical power; nothing drains
//   empty        no reserve left
//   seconds      time until the reserve is gone at this split
// The time is very sensitive close to critical power (one second per 500 m
// can move it by a quarter), so it is shown rounded and with "about".
export type TimeLeft =
  | { kind: 'sustainable' }
  | { kind: 'empty' }
  | { kind: 'seconds'; seconds: number }

export function timeLeftAtSplit(redlinePercent: number, splitSeconds: number, fit: FittedProfile): TimeLeft {
  const drain = powerFromSplit(splitSeconds) - fit.cpWatts
  if (!(drain > 0.005 * fit.cpWatts)) return { kind: 'sustainable' }
  const left = (1 - redlinePercent / 100) * fit.wPrimeJoules
  if (!(left > 0.005 * fit.wPrimeJoules)) return { kind: 'empty' }
  return { kind: 'seconds', seconds: left / drain }
}

export function formatTimeLeft(t: TimeLeft): string {
  if (t.kind === 'sustainable') return 'sustainable'
  if (t.kind === 'empty') return 'nothing left'
  const s = t.seconds
  if (s < 90) return `about ${Math.max(5, Math.round(s / 5) * 5)} s left`
  if (s < 600) return `about ${(Math.round(s / 30) / 2).toString()} min left`
  if (s < 2 * 3600) return `about ${Math.round(s / 60)} min left`
  return 'over 2 h left'
}
