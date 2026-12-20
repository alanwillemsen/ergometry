import { fitProfile } from './pacing'
import type { Tier } from './tiers'
import { predictForFit } from './wprime'
import type { Workout } from './workouts'

/** Distances a profile can be anchored to. 2K is the model's native anchor;
 *  the longer ones are converted to an equivalent 2K through the tier. */
export const TEST_DISTANCES = [2000, 5000, 6000, 10000] as const

export function testLabel(meters: number): string {
  return `${meters / 1000}K`
}

function testWorkout(meters: number): Workout {
  return {
    id: `test-${meters}`,
    name: testLabel(meters),
    intervals: [{ work: { kind: 'distance', meters }, rest: { kind: 'none' } }],
  }
}

/** The all-out time a named tier predicts over `meters` for a given 2K. */
export function predictTestSeconds(meters: number, twoKSeconds: number, tier: Tier): number {
  if (meters === 2000) return twoKSeconds
  return predictForFit(testWorkout(meters), fitProfile({ twoKSeconds, tier })).totalWorkSeconds
}

// The 2K range searched: the 5:00–15:00 the profile accepts. A test outside
// what that range predicts has no answer (NaN) rather than a clamped one.
const TWO_K_MIN = 300
const TWO_K_MAX = 900

/**
 * The 2K time whose tier prediction over `meters` equals `seconds`: the
 * inverse of the profile's own test prediction, so a profile anchored to a 6K
 * predicts exactly that 6K back.
 *
 * A single test fixes one point on the power-duration curve; the tier supplies
 * the shape. Anchoring to a longer piece moves the tier's uncertainty from the
 * long end (threshold, 6K) to the short end (2K, sprint reps).
 *
 * Returns NaN when no 2K in the search range reproduces the test.
 */
export function twoKFromTest(meters: number, seconds: number, tier: Tier): number {
  if (!isFinite(seconds) || seconds <= 0) return NaN
  if (meters === 2000) return seconds
  let lo = TWO_K_MIN
  let hi = TWO_K_MAX
  if (predictTestSeconds(meters, lo, tier) > seconds) return NaN
  if (predictTestSeconds(meters, hi, tier) < seconds) return NaN
  // A slower 2K always predicts a slower test, so bisection is safe.
  for (let i = 0; i < 40 && hi - lo > 1e-3; i++) {
    const mid = (lo + hi) / 2
    if (predictTestSeconds(meters, mid, tier) < seconds) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
