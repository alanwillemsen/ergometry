// The whole-workout clock: seconds since the workout began, rests included.
//
// The PM5's own elapsed time (General Status 0x0031) cannot be summed across
// an interval workout. It starts again at every interval, and what it does
// in a rest is not a clock running forwards. Adding it up interval by
// interval put the clock far ahead after each rest (over two hours shown an
// hour into 3 x 25 min), which also tore holes in the heart-rate trace.
//
// So the monitor's time is trusted only where it is known to behave: while
// rowing, ticking forwards at the rate of real time. Everywhere else (rests,
// the reset at the start of an interval, any jump) the clock advances by the
// time that really passed between notifications.

// Workout states in which the monitor's elapsed time runs forwards:
// 1 = WORKOUTROW (single piece), 4 / 5 = interval work by time / distance.
const ROWING_STATES = new Set([1, 4, 5])
// 10 = WORKOUTEND, 11 = TERMINATE, 12 = WORKOUTLOGGED.
const END_STATES = new Set([10, 11, 12])
// A step in the monitor's time is believed when it is no more than this many
// seconds ahead of real time (notifications arrive late and in bunches).
const SLACK_SECONDS = 2

export interface WorkoutClock {
  seconds: number
  lastRaw: number
  lastAtMs: number
}

export function advanceWorkoutClock(
  prev: WorkoutClock | null,
  rawElapsed: number,
  workoutState: number,
  nowMs: number,
): WorkoutClock {
  if (!prev) {
    // Connected part-way through a piece: its own time is the best start.
    return { seconds: ROWING_STATES.has(workoutState) ? rawElapsed : 0, lastRaw: rawElapsed, lastAtMs: nowMs }
  }
  const real = Math.max(0, (nowMs - prev.lastAtMs) / 1000)
  const step = rawElapsed - prev.lastRaw
  let add: number
  if (END_STATES.has(workoutState)) {
    add = 0
  } else if (ROWING_STATES.has(workoutState)) {
    add = step >= 0 && step <= real + SLACK_SECONDS ? step : real
  } else {
    // Before the first stroke the clock waits at zero; after it, a rest or
    // any other state between pieces takes as long as it really takes.
    add = prev.seconds > 0 ? real : 0
  }
  return { seconds: prev.seconds + add, lastRaw: rawElapsed, lastAtMs: nowMs }
}
