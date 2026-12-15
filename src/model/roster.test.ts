import { describe, it, expect } from 'vitest'
import { fitRower, parseRoster, rosterToCsv } from './roster'
import { predictForFit } from './wprime'
import type { Workout } from './workouts'

describe('parseRoster', () => {
  it('reads name, 2K, optional 6K and tier, skipping a header', () => {
    const { rowers, errors } = parseRoster(
      'name,2k,6k,tier\nAlex,6:40,21:30\nSam\t7:15\nJo; 7:50; rec\nKim,6:20,20:10,world-class\n',
    )
    expect(errors).toEqual([])
    expect(rowers.map((r) => [r.name, r.twoK, r.sixK, r.tier])).toEqual([
      ['Alex', '6:40', '21:30', undefined],
      ['Sam', '7:15', undefined, undefined],
      ['Jo', '7:50', undefined, 'recreational'],
      ['Kim', '6:20', '20:10', 'world-class'],
    ])
  })

  it('reports bad lines and keeps the good ones', () => {
    const { rowers, errors } = parseRoster('Alex,6:40\nBad,fast\n,7:00\nSam,7:10,nonsense')
    expect(rowers.map((r) => r.name)).toEqual(['Alex', 'Sam'])
    expect(errors).toHaveLength(3)
  })

  it('round-trips through CSV', () => {
    const first = parseRoster('Alex,6:40,21:30,competitive\nSam,7:15').rowers
    const second = parseRoster(rosterToCsv(first)).rowers
    expect(second.map(({ id: _id, ...r }) => r)).toEqual(first.map(({ id: _id, ...r }) => r))
  })
})

describe('fitRower', () => {
  const r = (twoK: string, sixK?: string) => ({ id: 'x', name: 'x', twoK, sixK })

  it('uses the 6K when it is valid', () => {
    expect(fitRower(r('7:00', '22:40'), 'competitive').basis).toBe('2K + 6K')
  })

  it('falls back to the tier and says so when the 6K is too fast', () => {
    const f = fitRower(r('7:00', '20:00'), 'competitive')
    expect(f.basis).toBe('2K, Competitive')
    expect(f.warning).toMatch(/6K ignored/)
  })

  it('gives a faster rower faster splits for the same workout', () => {
    const w: Workout = {
      id: 'w', name: 'w',
      intervals: Array.from({ length: 4 }, () => ({
        work: { kind: 'distance' as const, meters: 1000 },
        rest: { kind: 'duration' as const, seconds: 180 },
      })),
    }
    const fast = predictForFit(w, fitRower(r('6:30'), 'competitive').fit!)
    const slow = predictForFit(w, fitRower(r('8:00'), 'competitive').fit!)
    expect(fast.avgSplitSeconds).toBeLessThan(slow.avgSplitSeconds)
    // Rest no longer drains a slow rower's reserve (it used to be a flat 100 W).
    const verySlow = fitRower(r('9:30'), 'recreational').fit!
    const p = predictForFit(w, verySlow)
    expect(p.perIntervalRedlinePercent[1]).toBeLessThan(100.5)
    expect(p.peakRedlinePercent).toBeCloseTo(100, 0)
  })
})
