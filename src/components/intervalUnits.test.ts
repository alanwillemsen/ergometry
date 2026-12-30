import { describe, expect, it } from 'vitest'
import { groupIntervalUnits } from './intervalUnits'
import type { EditableInterval } from './WorkoutBuilder'

const rep = (id: string, over: Partial<EditableInterval> = {}): EditableInterval => ({
  id, workKind: 'duration', workValue: '5:00', restValue: '5:00', ...over,
})

describe('groupIntervalUnits', () => {
  it('folds consecutive identical intervals into one row', () => {
    const units = groupIntervalUnits([rep('a'), rep('b'), rep('c')])
    expect(units).toEqual([{ id: 'a', start: 0, count: 3 }])
  })

  it('starts a new row wherever anything the editor can set differs', () => {
    const intervals = [
      rep('a'), rep('b'),
      rep('c', { workValue: '6:00' }),
      rep('d', { restValue: '4:00' }),
      rep('e', { band: 'UT2' }), rep('f', { band: 'UT2' }),
      rep('g', { band: 'UT2', rateValue: '20' }),
      rep('h', { band: 'UT2', rateValue: '20', notes: 'feet out' }),
    ]
    expect(groupIntervalUnits(intervals).map((u) => [u.id, u.count])).toEqual([
      ['a', 2], ['c', 1], ['d', 1], ['e', 2], ['g', 1], ['h', 1],
    ])
  })

  it('does not fold matching intervals that are not next to each other', () => {
    const units = groupIntervalUnits([rep('a'), rep('b', { workValue: '1:00' }), rep('c')])
    expect(units.map((u) => u.count)).toEqual([1, 1, 1])
  })

  it('ignores spaces typed around a value', () => {
    expect(groupIntervalUnits([rep('a'), rep('b', { workValue: ' 5:00 ', notes: ' ' })])).toHaveLength(1)
  })

  it('keeps an interval in a row of its own when it is marked as a break', () => {
    const intervals = [rep('a'), rep('b'), rep('c'), rep('d')]
    // 'c' was added or duplicated to be changed: it and what follows stay apart from a and b.
    expect(groupIntervalUnits(intervals, new Set(['c']))).toEqual([
      { id: 'a', start: 0, count: 2 },
      { id: 'c', start: 2, count: 2 },
    ])
    // Editing reps separately breaks at every one of them.
    expect(groupIntervalUnits(intervals, new Set(['a', 'b', 'c', 'd']))).toHaveLength(4)
  })

  it('covers every interval exactly once, in order', () => {
    const intervals = [rep('a'), rep('b', { workValue: '2000', workKind: 'distance' }), rep('c', { workValue: '2000', workKind: 'distance' }), rep('d')]
    const units = groupIntervalUnits(intervals)
    expect(units.reduce((n, u) => n + u.count, 0)).toBe(intervals.length)
    expect(units.map((u) => u.start)).toEqual([0, 1, 3])
  })
})
