import { describe, expect, it } from 'vitest'
import { buildUploadPayload } from './upload'
import type { PM5StrokeRecord, PM5Telemetry } from '../pm5'
import type { Workout } from '../../model/workouts'

const stroke = (
  intervalIndex: number,
  elapsedSeconds: number,
  distanceMeters: number,
  periodSec: number,
): PM5StrokeRecord => ({
  intervalIndex,
  elapsedSeconds,
  distanceMeters,
  driveTimeSec: periodSec * 0.35,
  recoveryTimeSec: periodSec * 0.65,
  strokeDistanceMeters: 9,
  workPerStrokeJoules: 400,
  strokeCount: 0,
  heartRate: 120,
})

describe('stroke data sent to the Logbook', () => {
  const workout: Workout = {
    id: 'w', name: 'w',
    intervals: [
      { work: { kind: 'duration', seconds: 1200 }, rest: { kind: 'duration', seconds: 60 } },
      { work: { kind: 'duration', seconds: 1200 }, rest: { kind: 'none' } },
    ],
  }
  const telemetry = { elapsedSeconds: 2460, elapsedMeters: 8000 } as PM5Telemetry

  it('gives the part stroke that opens an interval the rate and pace of the next one', () => {
    // As recorded on a real row: 1.0 s and 2.9 m in, then full strokes.
    const strokes = [
      stroke(0, 1.0, 2.9, 0.85),
      stroke(0, 3.5, 11.5, 2.5),
      stroke(0, 6.2, 20.7, 2.7),
      stroke(1, 1.1, 2.9, 0.98),
      stroke(1, 3.3, 9.9, 2.2),
    ]
    const data = buildUploadPayload({ workout, telemetry, weightClass: 'H', strokes }).stroke_data!
    expect(data.map((s) => s.spm)).toEqual([24, 24, 22, 27, 27])
    expect(data[0].p).toBe(data[1].p)
    expect(data[3].p).toBe(data[4].p)
    // Time and distance are sent as recorded.
    expect(data[0]).toMatchObject({ t: 10, d: 29 })
  })

  it('leaves a lone stroke as it is', () => {
    const data = buildUploadPayload({
      workout, telemetry, weightClass: 'H', strokes: [stroke(0, 2.5, 9, 2.5)],
    }).stroke_data!
    expect(data[0].spm).toBe(24)
  })
})
