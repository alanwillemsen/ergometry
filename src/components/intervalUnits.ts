// How the workout editor folds repeats into one row. Kept apart from the
// editor so it can be tested on its own.
import type { EditableInterval } from './WorkoutBuilder'

// Everything the editor can set on an interval, as one string: two intervals
// with the same signature are repeats of each other.
function intervalSignature(iv: EditableInterval): string {
  return [
    iv.workKind, iv.workValue.trim(), iv.restValue.trim(),
    iv.band ?? '', iv.bandPercent ?? '', iv.zoneCap ?? '', iv.redlineTarget ?? '',
    iv.cpPercent ?? '', iv.effortPercent ?? '',
    (iv.rateValue ?? '').trim(), (iv.notes ?? '').trim(),
  ].join('|')
}

// One row of the editor: an interval, or a run of consecutive repeats of it
// shown and edited as one ("5 × 5:00"). `id` is the first interval's.
export interface IntervalUnit {
  id: string
  start: number
  count: number
}

export const intervalIdAt = (intervals: EditableInterval[], i: number) => intervals[i].id ?? `idx-${i}`

// Consecutive identical intervals fall into one unit. `breaks` holds the ids
// of intervals that start a unit of their own all the same: one just added or
// duplicated to be changed, or reps the rower asked to edit separately.
export function groupIntervalUnits(intervals: EditableInterval[], breaks: ReadonlySet<string> = new Set()): IntervalUnit[] {
  const units: IntervalUnit[] = []
  let prevSignature = ''
  intervals.forEach((iv, i) => {
    const id = intervalIdAt(intervals, i)
    const signature = intervalSignature(iv)
    const last = units[units.length - 1]
    if (last && signature === prevSignature && !breaks.has(id)) last.count += 1
    else units.push({ id, start: i, count: 1 })
    prevSignature = signature
  })
  return units
}
