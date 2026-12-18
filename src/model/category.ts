import { TRAINING_ZONES, zoneWorkSeconds, type FittedProfile, type TrainingZone } from './pacing'
import type { Workout } from './workouts'

export type WorkoutCategory = TrainingZone | 'Test'
export const WORKOUT_CATEGORIES: WorkoutCategory[] = [...TRAINING_ZONES, 'Test']

// A zone has to hold at least this share of the work time to name the workout,
// so a few hard strokes in a long steady row do not file it under AN.
const MIN_SHARE = 0.05

/** Where a workout is filed in the list. A single Best effort piece with no
 *  rest is a test. Anything else goes under the hardest zone that holds a real
 *  share of its work time. */
export function workoutCategory(
  workout: Workout,
  splitsSeconds: ReadonlyArray<number>,
  fit: FittedProfile,
): WorkoutCategory {
  const ivs = workout.intervals
  if (ivs.length === 1) {
    const iv = ivs[0]
    const bestEffort =
      !iv.band && !iv.zoneCap && iv.cpPercent == null && iv.effortPercent == null && iv.lockedWbalPercent == null
    if (bestEffort) return 'Test'
  }
  const secs = zoneWorkSeconds(ivs, splitsSeconds, fit)
  const total = TRAINING_ZONES.reduce((sum, z) => sum + secs[z], 0)
  for (let i = TRAINING_ZONES.length - 1; i >= 0; i--) {
    const z = TRAINING_ZONES[i]
    if (total > 0 && secs[z] / total >= MIN_SHARE) return z
  }
  return 'UT2'
}
