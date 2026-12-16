import type { Band, Workout, WorkoutInterval } from './workouts'

// The handful of workouts a new user starts with: one for each training zone,
// after a typical coach's week, and two tests. They are saved as the user's
// own, so they can be edited, reordered or deleted like any other.
//
// UT2, UT1 and AT are set by zone. The harder pieces are Best effort: with no
// profile yet there is no split to pin, and for typical profiles the solver
// lands 5 × 5′ in TR and 8 × 250 m in AN.
const reps = (
  count: number,
  work: WorkoutInterval['work'],
  restSeconds: number,
  band?: Band,
): WorkoutInterval[] =>
  Array.from({ length: count }, () => ({
    work,
    rest: restSeconds > 0 ? { kind: 'duration', seconds: restSeconds } : { kind: 'none' },
    ...(band ? { band } : {}),
  }))

const minutes = (m: number): WorkoutInterval['work'] => ({ kind: 'duration', seconds: m * 60 })
const meters = (m: number): WorkoutInterval['work'] => ({ kind: 'distance', meters: m })

export const STARTER_ID_PREFIX = 'starter-'

export const STARTER_WORKOUTS: Workout[] = [
  { id: 'starter-ut2', name: '3 × 30′', intervals: reps(3, minutes(30), 60, 'UT2') },
  { id: 'starter-ut1', name: '2 × 20′', intervals: reps(2, minutes(20), 300, 'UT1') },
  { id: 'starter-at', name: '3 × 12′', intervals: reps(3, minutes(12), 240, 'AT') },
  { id: 'starter-tr', name: '5 × 5′', intervals: reps(5, minutes(5), 300) },
  { id: 'starter-an', name: '8 × 250m', intervals: reps(8, meters(250), 120) },
  { id: 'starter-2k', name: '2K', intervals: reps(1, meters(2000), 0) },
  { id: 'starter-6k', name: '6K', intervals: reps(1, meters(6000), 0) },
]
