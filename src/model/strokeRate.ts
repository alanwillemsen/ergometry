// ── Stroke rate and the weight of a stroke ──────────────────────────────────
// The pacing model takes no account of stroke rate: every target assumes the
// rower's own freely chosen rate, drive length and drag factor, and the app
// suggests no rate, since what suits one rower does not suit the next.
//
// What it does do is check a rate someone has prescribed. Power and rate fix
// the work each stroke must deliver (watts × 60 ÷ rate), and that is compared
// with the work per stroke of the rower's 2K (2K power at their race rate).

/** Where the 2K race rate starts, until the rower changes it to their own. */
export const DEFAULT_RACE_RATE = 32
/** A plausible average rate over a 2K. */
export const RACE_RATE_MIN = 24
export const RACE_RATE_MAX = 46
/**
 * A prescribed rate is called heavy when each stroke must deliver more than
 * this multiple of the 2K race stroke's work. A judgement call: traditional
 * prescriptions (steady state at rate 18, threshold at rate 24) come out at 1.0 to 1.1.
 */
export const HEAVY_STROKE_RATIO = 1.2

/** The race rate as typed. Null when empty or not a plausible 2K rate. */
export function parseRaceRate(text: string | undefined): number | null {
  const t = (text ?? '').trim()
  if (!/^\d{2}(\.\d)?$/.test(t)) return null
  const n = Number(t)
  return n >= RACE_RATE_MIN && n <= RACE_RATE_MAX ? n : null
}

/**
 * Work per stroke at this power and rate, as a multiple of the 2K race
 * stroke's (2K power at the race rate). 1.0 is a race-weight stroke.
 */
export function strokeLoad(watts: number, rate: number, p2kWatts: number, raceRate: number): number {
  return (watts / rate) / (p2kWatts / raceRate)
}
