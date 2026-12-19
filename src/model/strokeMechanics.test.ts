import { describe, expect, it } from 'vitest'
import {
  forceFor,
  handleSpeed,
  initialStroke,
  bestCaseForce,
  limitsFromPeakPower,
  moveStroke,
  strokeBlock,
  strokeTiming,
  type StrokeState,
  type StrokeVar,
} from './strokeMechanics'

const lock = (...names: StrokeVar[]): Record<StrokeVar, boolean> => ({
  power: false, rate: false, length: false, force: false, drag: false, ratio: false,
  ...Object.fromEntries(names.map((n) => [n, true])),
})
// A 400 W 2K with a 920 W peak.
const limits = limitsFromPeakPower(920)
const start = initialStroke(400, 32, limits)

/** Both relations hold: work gives the watts, timing gives the ratio. */
function expectConsistent(s: StrokeState) {
  expect((s.force * s.length * s.rate) / 6000 / s.power).toBeCloseTo(1, 5)
  expect(strokeTiming(s, limits).ratio / s.ratio).toBeCloseTo(1, 5)
}

describe('stroke mechanics', () => {
  it('ties force, length and rate to watts', () => {
    // 2:00 /500m is 202.5 W: at rate 20 with a 140 cm drive, 434 N.
    expect(forceFor(202.5, 140, 20)).toBeCloseTo(433.9, 1)
    expectConsistent(start)
  })

  it('gets handle speed, drive time and ratio from power, drag, length and rate', () => {
    // ω = ∛(202.5 ÷ 120e-6) = 119.0 rad/s, on a 14 mm sprocket.
    expect(handleSpeed(202.5, 120)).toBeCloseTo(1.667, 2)
    const t = strokeTiming({ power: 202.5, rate: 20, length: 140, drag: 120 }, limits)
    expect(t.driveSeconds).toBeCloseTo(0.84, 2)
    expect(t.recoverySeconds).toBeCloseTo(2.16, 2)
    expect(t.ratio).toBeCloseTo(2.57, 2)
    // More drag at the same power: a slower handle and a longer drive.
    expect(handleSpeed(202.5, 200)).toBeLessThan(handleSpeed(202.5, 120))
  })

  it('caps single-stroke power at the peak the limits were built from', () => {
    // Force is half F₀ at half v₀, and the drive is half the stroke.
    expect((limits.maxForce / 2) * (limits.maxHandleSpeed / 2) * 0.5).toBeCloseTo(920)
  })

  it('starts from a stroke that can be rowed', () => {
    expect(strokeBlock(start, limits)).toBeNull()
    expect(start).toMatchObject({ drag: 120, length: 140 })
    // A 120 W 2K: the handle is slow, so the start is a lighter, shorter stroke.
    const small = limitsFromPeakPower(240)
    expect(strokeBlock(initialStroke(120, 32, small), small)).toBeNull()
    const big = limitsFromPeakPower(1380)
    expect(strokeBlock(initialStroke(600, 32, big), big)).toBeNull()
    for (const rate of [24, 46]) expect(strokeBlock(initialStroke(400, rate, limits), limits)).toBeNull()
  })

  it('holds the split and both relations when the rate moves', () => {
    const { state, blockedBy } = moveStroke(start, 'rate', 36, lock('power'), limits)
    expect(blockedBy).toBeNull()
    expect(state.power).toBe(400)
    expect(state.rate).toBe(36)
    expectConsistent(state)
    // Less work per stroke, and a shorter stroke in time.
    expect(state.force * state.length).toBeLessThan(start.force * start.length)
    expect(state.ratio).toBeLessThan(start.ratio)
  })

  it('needs more drag to hold length and ratio at a lower rate', () => {
    // The drive must lengthen in time with the stroke, so the handle must
    // slow: drag goes as rate⁻³. Force takes the whole of the extra work.
    const { state, blockedBy } = moveStroke(start, 'rate', 30, lock('power', 'length', 'ratio'), limits)
    expect(blockedBy).toBeNull()
    expect(state.force).toBeCloseTo(forceFor(400, 140, 30), 3)
    expect(state.drag).toBeCloseTo(120 * (32 / 30) ** 3, 3)
    expectConsistent(state)
  })

  it('moves only the ratio when drag changes with rate and length held', () => {
    const { state, blockedBy } = moveStroke(start, 'drag', 150, lock('power', 'rate', 'length'), limits)
    expect(blockedBy).toBeNull()
    expect(state).toMatchObject({ power: 400, rate: 32, length: 140, drag: 150 })
    expect(state.force).toBeCloseTo(start.force, 6)
    expect(state.ratio).toBeLessThan(start.ratio)
    expectConsistent(state)
  })

  it('moves the ratio by trading rate, length and drag', () => {
    const { state, blockedBy } = moveStroke(start, 'ratio', 2.5, lock('power'), limits)
    expect(blockedBy).toBeNull()
    expect(state.ratio).toBe(2.5)
    expect(state.rate).toBeLessThan(start.rate)
    expect(state.drag).toBeLessThan(start.drag)
    expectConsistent(state)
    // With rate and length held, only the damper can do it.
    const byDrag = moveStroke(start, 'ratio', 2, lock('power', 'rate', 'length'), limits).state
    expect(byDrag).toMatchObject({ rate: 32, length: 140 })
    expect(byDrag.drag).toBeLessThan(start.drag)
    expectConsistent(byDrag)
  })

  it('stops the drag where the recovery would be quicker than the drive', () => {
    const fast = initialStroke(400, 40, limits)
    const { state, blockedBy } = moveStroke(fast, 'drag', 220, lock('power', 'rate', 'length'), limits)
    expect(blockedBy).toEqual({ kind: 'range', of: 'ratio', end: 'min' })
    expect(state.ratio).toBeCloseTo(1, 5)
    expect(state.drag).toBeGreaterThan(150)
    expect(state.drag).toBeLessThan(190)
    expectConsistent(state)
  })

  it('stops a low rate where the stroke asks for more force than muscle can give', () => {
    const locked = lock('power', 'length', 'drag')
    const { state, blockedBy } = moveStroke(start, 'rate', 16, locked, limits)
    expect(blockedBy).toEqual({ kind: 'muscle' })
    expect(state.force).toBeCloseTo(strokeTiming(state, limits).forceAvailable, 3)
    expectConsistent(state)
    // Heavier drag slows the handle, so the same split can go at a lower rate.
    const heavyStart = moveStroke(start, 'drag', 200, lock('power', 'rate', 'length'), limits).state
    const heavy = moveStroke(heavyStart, 'rate', 16, locked, limits)
    expect(heavy.state.rate).toBeLessThan(state.rate)
  })

  it('stops the drive at full reach', () => {
    const { state, blockedBy } = moveStroke(start, 'length', 200, lock('power'), limits)
    expect(blockedBy).toBeNull()
    expect(state.length).toBe(160)
    expectConsistent(state)
  })

  it('hands the change on when one slider reaches the end of its range', () => {
    // Rate down with only the split held: the drive lengthens to full reach,
    // and the rest carry on from there until something else gives out.
    const { state, blockedBy } = moveStroke(start, 'rate', 16, lock('power'), limits)
    expect(blockedBy).not.toBeNull()
    expect(state.length).toBe(160)
    expect(state.rate).toBeLessThan(24)
    expect(strokeBlock(state, limits)).toBeNull()
    expectConsistent(state)
  })

  it('refuses a move when nothing is free to take it up', () => {
    const locked = lock('power', 'length', 'force')
    expect(moveStroke(start, 'rate', 30, locked, limits)).toEqual({ state: start, blockedBy: { kind: 'locked' } })
    expect(moveStroke(start, 'rate', 30, lock('rate'), limits).state).toBe(start)
  })

  it('lets the split move once it is unlocked', () => {
    const { state } = moveStroke(start, 'rate', 34, lock('length', 'force'), limits)
    expect(state.power).toBeCloseTo((400 * 34) / 32, 4)
    expectConsistent(state)
  })

  it('stays consistent over a long run of moves', () => {
    let s = start
    const moves: Array<[StrokeVar, number]> = [
      ['rate', 22], ['drag', 200], ['ratio', 1.2], ['length', 155], ['force', 300], ['rate', 44], ['drag', 90], ['ratio', 4],
    ]
    for (let i = 0; i < 40; i++) {
      const [name, target] = moves[i % moves.length]
      s = moveStroke(s, name, target, lock('power'), limits).state
      expect(strokeBlock(s, limits)).toBeNull()
    }
    expect(s.power).toBe(400)
    expectConsistent(s)
  })

  it('says when a rate and split ask for more than one stroke can give', () => {
    // A 209 W 2K with the default peak (2.3 × 2K power): 275 W at rate 20 is
    // beyond one stroke, at rate 32 it is not.
    const l = limitsFromPeakPower(480)
    const slow = bestCaseForce(275, 20, l)
    expect(slow.needed).toBeCloseTo(516, 0)
    expect(slow.needed).toBeGreaterThan(slow.available)
    const quick = bestCaseForce(275, 32, l)
    expect(quick.needed).toBeLessThan(quick.available)
  })

  it('lets the other sliders give way when a move starts on the muscle limit', () => {
    // 212 W on drag 105 with a 127 cm drive, at the rate that puts the force
    // exactly on what one stroke can give. Everything unlocked.
    const l = limitsFromPeakPower(480)
    const base = { power: 212, length: 127, drag: 105 }
    const available = strokeTiming({ ...base, rate: 24 }, l).forceAvailable
    const rate = (6000 * base.power) / (base.length * available)
    const s = { ...base, rate, force: forceFor(base.power, base.length, rate), ratio: strokeTiming({ ...base, rate }, l).ratio }
    expect(s.force / available).toBeCloseTo(1, 9)

    // A lighter drag speeds the handle up and leaves less force to be had.
    const { state, blockedBy } = moveStroke(s, 'drag', 95, lock(), l)
    expect(blockedBy).toBeNull()
    expect(state.drag).toBe(95)
    expect(strokeBlock(state, l)).toBeNull()
    const t = strokeTiming(state, l)
    expect(state.force).toBeCloseTo(forceFor(state.power, state.length, state.rate), 6)
    expect(state.ratio).toBeCloseTo(t.ratio, 6)
    expect(state.force / t.forceAvailable).toBeCloseTo(1, 6)

    // With rate, length and split all locked there is nothing to give way.
    const stuck = moveStroke(s, 'drag', 95, lock('power', 'rate', 'length'), l)
    expect(stuck.state.drag).toBeCloseTo(105, 3)
    expect(stuck.blockedBy?.kind).toBe('muscle')
  })
})
