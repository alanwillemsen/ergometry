import { describe, expect, it } from 'vitest'
import { fitProfile } from './pacing'
import { predictForFit } from './wprime'
import { workoutCategory } from './category'
import { STARTER_WORKOUTS } from './starters'
import type { Workout } from './workouts'

const fit = fitProfile({ twoKSeconds: 474.8, tier: 'competitive' })
const cat = (w: Workout) => workoutCategory(w, predictForFit(w, fit).perIntervalSplitsSeconds, fit)

describe('workoutCategory', () => {
  it('files each starter workout under the zone it is meant for', () => {
    expect(STARTER_WORKOUTS.map((w) => `${w.id}:${cat(w)}`)).toEqual([
      'starter-ut2:UT2',
      'starter-ut1:UT1',
      'starter-at:AT',
      'starter-tr:TR',
      'starter-an:AN',
      'starter-2k:Test',
      'starter-6k:Test',
    ])
  })

  it('does not call a single zone piece a test', () => {
    const w: Workout = { id: 'x', name: 'x', intervals: [{ work: { kind: 'duration', seconds: 3600 }, rest: { kind: 'none' }, band: 'UT1' }] }
    expect(cat(w)).toBe('UT1')
  })

  it('ignores a zone holding under 5% of the work time', () => {
    const w: Workout = {
      id: 'x',
      name: 'x',
      intervals: [
        { work: { kind: 'duration', seconds: 3600 }, rest: { kind: 'none' }, band: 'UT2' },
        { work: { kind: 'duration', seconds: 60 }, rest: { kind: 'none' } },
      ],
    }
    expect(cat(w)).toBe('UT2')
  })
})
