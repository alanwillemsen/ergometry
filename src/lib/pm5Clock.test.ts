import { describe, expect, it } from 'vitest'
import { advanceWorkoutClock, type WorkoutClock } from './pm5Clock'

const WORK = 4
const REST = 3
const END = 10

// Feed one notification a second: `raw(i)` is the monitor's elapsed time at
// second i of the phase.
function run(clock: WorkoutClock | null, startMs: number, seconds: number, state: number, raw: (i: number) => number) {
  let c = clock
  for (let i = 0; i <= seconds; i++) c = advanceWorkoutClock(c, raw(i), state, startMs + i * 1000)
  return c as WorkoutClock
}

// 3 x 100 s with 20 s rests is 340 s on the clock whatever the monitor's
// time does in the rests.
function threeIntervals(restRaw: (i: number) => number) {
  let c: WorkoutClock | null = null
  let ms = 0
  for (let iv = 0; iv < 3; iv++) {
    c = run(c, ms, 100, WORK, (i) => i)
    ms += 100_000
    if (iv === 2) break
    c = run(c, ms, 20, REST, restRaw)
    ms += 20_000
  }
  return (c as WorkoutClock).seconds
}

describe('advanceWorkoutClock', () => {
  it('follows the monitor while rowing a single piece', () => {
    expect(run(null, 0, 600, 1, (i) => i).seconds).toBeCloseTo(600)
  })

  it('waits at zero until the first stroke', () => {
    const waiting = run(null, 0, 30, WORK, () => 0)
    expect(waiting.seconds).toBe(0)
    expect(run(waiting, 30_000, 10, WORK, (i) => i).seconds).toBeCloseTo(10)
  })

  it('counts rests in real time when the monitor counts the rest down', () => {
    expect(threeIntervals((i) => 20 - i)).toBeCloseTo(340)
  })

  it('counts rests in real time when the monitor counts the rest up', () => {
    expect(threeIntervals((i) => i)).toBeCloseTo(340)
  })

  it('counts rests in real time when the monitor holds its time', () => {
    expect(threeIntervals(() => 100)).toBeCloseTo(340)
  })

  it('counts rests in real time when the monitor carries on from the work', () => {
    expect(threeIntervals((i) => 100 + i)).toBeCloseTo(340)
  })

  it('ignores a jump forwards while rowing', () => {
    const c = run(null, 0, 50, WORK, (i) => i)
    const jumped = advanceWorkoutClock(c, 1500, WORK, 51_000)
    expect(jumped.seconds).toBeCloseTo(51)
  })

  it('accepts notifications that arrive late and together', () => {
    let c = run(null, 0, 10, WORK, (i) => i)
    c = advanceWorkoutClock(c, 15, WORK, 15_000)
    c = advanceWorkoutClock(c, 16, WORK, 15_010)
    expect(c.seconds).toBeCloseTo(16)
  })

  it('stops at the end of the workout', () => {
    const c = run(null, 0, 100, WORK, (i) => i)
    expect(run(c, 100_000, 30, END, () => 100).seconds).toBeCloseTo(100)
  })
})
