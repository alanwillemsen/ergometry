export type Tier = 'world-class' | 'competitive' | 'recreational' | 'custom'

export interface TierDef {
  id: Tier
  label: string
  description: string
  cpRatio: number
  /**
   * Peak-power ratio P_peak/P_2K at t→0. Used by the Morton 3-param ceiling
   * P(t) = CP + W'/(t+k) to bound sustainable power on short pieces; the
   * ceiling asymptotes to peakRatio·P_2K and merges with CP+W'/t at 2K+.
   *
   * Anchored to PM5 5-stroke peak-power observations, not fit to 6K data.
   * Order-of-magnitude refs (men's, C2 PM):
   *  - World-class 2.5: elites routinely hit 1200–1400 W on a P_2K of ~500 W.
   *  - Competitive 2.3: collegiate/club rowers hit 850–1100 W on ~400 W.
   *  - Recreational 2.0: smaller anaerobic reserve, ~500–600 W on ~280 W.
   * The Custom tier exposes peakPowerWatts directly when the user has done a
   * force-curve test. Long-piece (6K) predictions are nearly invariant to
   * peakRatio in this range — k shrinks but the (t_2K+k)/(t_6K+k) factor
   * moves only ~1 % — so changing the short-end anchor doesn't disturb the
   * long-end CP fit.
   */
  peakRatio: number
  /**
   * Sub-CP recovery blend, α ∈ [0, 1]:
   *   τ(P) = (1−α)·τ_Skiba(P) + α·τ_Bartram(P)
   * α = 0 → pure Skiba 2012 (cycling/running mixed cohort, slow recovery).
   * α = 1 → pure Bartram 2017 (elite track-cycling, ~5× faster recovery).
   * Only World-class is calibrated to α=1 — Bartram matches elite repeated-
   * effort data. Competitive / Recreational stay at α=0 because Bartram
   * predicts unrealistically fast splits on short-rest sets for sub-elite
   * athletes (work-avg well above 2K pace on 40/20×20). Custom tier exposes
   * α as a slider so users between elite and collegiate can pick a middle
   * ground (α≈0.3–0.5). Choice doesn't affect long-piece predictions (2K,
   * 6K, 60′) — τ only enters during sub-CP rests.
   */
  recoveryAlpha: number
}

// Tier ratios for CP/P_2K anchor the long-duration end (fit to 2K/6K fleet
// data); peakRatio anchors the short-duration end (fixed from PM5 5-stroke
// peak-power observations, since 2K/6K alone don't constrain the sub-10s
// asymptote).
//
//  - World-class: CP/P_2K = 0.75, the least-squares fit of CP + W'/t to
//    Jensen's three long-duration anchors (2K=100%, 6K=85%, 60min=76% of
//    P_2K). rp=2.5 matches elite 5-stroke peaks (~1200-1400 W over a P_2K
//    of ~500 W).
//  - Competitive: CP/P_2K = 0.70 calibrated from real (2K, 6K) pair data
//    for a small university program (n=24), empirical median 0.70, fleet
//    6K-2K split gap +9.5s/500m. rp=2.3 matches typical collegiate /
//    masters 5-stroke peaks (~850-1100 W over a P_2K of ~400 W).
//  - Recreational: lower end of that sample + C2 beginner guides. rp=2.0
//    reflects a smaller anaerobic reserve at the short end.
//
// Long-piece (6K) predictions are nearly invariant to peakRatio in this
// range: k shrinks but the (t_2K+k)/(t_6K+k) factor moves by ~1 %, so
// bumping the short-end anchor doesn't disturb the long-end CP fit.
export const TIER_DEFS: Record<Exclude<Tier, 'custom'>, TierDef> = {
  'world-class': {
    id: 'world-class',
    label: 'World-class',
    description:
      'Elite / international rowers; very aerobic, small fade to 6K / 60\u2032.',
    cpRatio: 0.75,
    peakRatio: 2.5,
    // Halfway between Skiba and Bartram. Fully Bartram (1) refills W′ so fast
    // in short rests that 20 × 40″/20″ came out 9 s per 500 m faster than 2K
    // pace, with a session average above the rower's best continuous
    // 20-minute power. At 0.5 that session lands within a second of 2K pace,
    // which is the coaching rule of thumb for it.
    recoveryAlpha: 0.5,
  },
  competitive: {
    id: 'competitive',
    label: 'Competitive',
    description:
      'Collegiate / club / masters racers; typical 6K ~8-11s/500m slower than 2K.',
    cpRatio: 0.7,
    peakRatio: 2.3,
    recoveryAlpha: 0,
  },
  recreational: {
    id: 'recreational',
    label: 'Recreational',
    description: 'Casual / fitness rowers; larger 2K fade to longer pieces.',
    cpRatio: 0.62,
    peakRatio: 2.0,
    recoveryAlpha: 0,
  },
}

// Custom-tier fallbacks when no 6K / peak power are provided. CP-ratio mirrors
// Competitive; peakRatio mirrors Competitive too but is overridden whenever
// the user supplies a measured peakPowerWatts (then peakRatio = pPeak / P_2K).
export const DEFAULT_CUSTOM_CP_RATIO = 0.7
export const DEFAULT_CUSTOM_PEAK_RATIO = 2.3
export const DEFAULT_CUSTOM_RECOVERY_ALPHA = 0
