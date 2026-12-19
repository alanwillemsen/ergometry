import { describe, expect, it } from 'vitest'
import { buildUploadPayload } from './upload'
import type { PM5SplitRecord, PM5StrokeRecord, PM5Telemetry } from '../pm5'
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

describe('summary figures sent to the Logbook', () => {
  const workout: Workout = {
    id: 'w', name: 'w',
    intervals: [
      { work: { kind: 'duration', seconds: 1200 }, rest: { kind: 'duration', seconds: 60 } },
      { work: { kind: 'duration', seconds: 1200 }, rest: { kind: 'none' } },
    ],
  }
  const telemetry = { elapsedSeconds: 2460, elapsedMeters: 8000 } as PM5Telemetry
  const split = (n: number, rest: number, extra: Partial<PM5SplitRecord> = {}): PM5SplitRecord => ({
    elapsedSeconds: 1200 * n, distanceMeters: 4000 * n,
    splitTimeSec: 1200, splitDistanceMeters: 4000,
    splitRestTimeSec: rest, splitRestDistanceMeters: 0,
    avgStrokeRate: 0, splitNumber: n, ...extra,
  })
  const whole = (payload: object) =>
    Object.values(payload).flatMap((v) => (typeof v === 'number' ? [v] : []))

  it('sends the PM5 interval and workout figures when it has them', () => {
    const payload = buildUploadPayload({
      workout, telemetry, weightClass: 'H',
      splits: [
        split(1, 60, { avgStrokeRate: 22, calories: 251, workHeartRate: 141, restHeartRate: 110, avgDragFactor: 118 }),
        split(2, 0, { avgStrokeRate: 24, calories: 260, workHeartRate: 150, restHeartRate: 255, avgDragFactor: 118 }),
      ],
      strokes: [stroke(0, 2.5, 9, 2.5), { ...stroke(1, 2.5, 9, 2.5), strokeCount: 920 }],
      summary: {
        avgStrokeRate: 23, avgHeartRate: 146, minHeartRate: 98, maxHeartRate: 158,
        endingHeartRate: 155, recoveryHeartRate: 0, avgDragFactor: 118, totalCalories: 511,
      },
    })
    expect(payload).toMatchObject({
      stroke_rate: 23, stroke_count: 920, calories_total: 511, drag_factor: 118, rest_time: 600,
      heart_rate: { average: 146, min: 98, max: 158, ending: 155 },
    })
    // No reading (0 or 255) is left out, not sent as a number.
    expect(payload.heart_rate).not.toHaveProperty('recovery')
    expect(payload.workout!.intervals).toEqual([
      { type: 'time', distance: 4000, time: 12000, stroke_rate: 22, rest_time: 600,
        calories_total: 251, heart_rate: { average: 141, rest: 110 } },
      { type: 'time', distance: 4000, time: 12000, stroke_rate: 24, rest_time: 0,
        calories_total: 260, heart_rate: { average: 150 } },
    ])
    expect(whole(payload).every(Number.isInteger)).toBe(true)
  })

  it('falls back to the intervals and strokes without the PM5 summary', () => {
    // 440 strokes in 1200 s is 22 a minute.
    const strokes = Array.from({ length: 440 }, (_, i) => stroke(0, 2.7 * (i + 1), 9 * (i + 1), 2.7))
    const payload = buildUploadPayload({
      workout, telemetry, weightClass: 'H',
      splits: [split(1, 60, { calories: 251, avgDragFactor: 117.6 })],
      strokes,
      summary: { avgDragFactor: 117.6 },
    })
    expect(payload).toMatchObject({
      stroke_rate: 22, stroke_count: 440, calories_total: 251, drag_factor: 118,
      heart_rate: { average: 120, min: 120, max: 120, ending: 120 },
    })
    expect(payload.workout!.intervals![0].stroke_rate).toBe(22)
  })

  it('leaves out what was never measured', () => {
    const payload = buildUploadPayload({ workout, telemetry, weightClass: 'H', splits: [split(1, 0)] })
    for (const key of ['stroke_rate', 'stroke_count', 'calories_total', 'drag_factor', 'heart_rate', 'rest_time']) {
      expect(payload).not.toHaveProperty(key)
    }
  })
})
