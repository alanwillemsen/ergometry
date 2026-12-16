import type { Workout, WorkoutPrediction } from '../model/workouts'
import {
  TRAINING_ZONES,
  splitFromPower,
  trainingZoneFloors,
  zoneWorkSeconds,
  type FittedProfile,
} from '../model/pacing'
import { formatDuration, formatSplit } from '../lib/time'

// Work time the workout spends in each training zone, as horizontal bars.
// Zones are set by power (see trainingZoneFloors); each row shows the split
// range that power range comes to for this rower. Rest is left out. The peak
// Redline figure stays in the heading, with its warnings below, because it is
// what says a workout cannot be completed as written.
export function RedlineChart({
  workout,
  prediction,
  fit,
  maxRedline,
}: {
  workout: Workout
  prediction: WorkoutPrediction
  fit: FittedProfile
  maxRedline: number
}) {
  const seconds = zoneWorkSeconds(workout.intervals, prediction.perIntervalSplitsSeconds, fit)
  const floors = trainingZoneFloors(fit)
  const edge = (w: number) => formatSplit(splitFromPower(w))
  const ranges: Record<(typeof TRAINING_ZONES)[number], string> = {
    UT2: `slower than ${edge(floors.UT1)}`,
    UT1: `${edge(floors.UT1)} to ${edge(floors.AT)}`,
    AT: `${edge(floors.AT)} to ${edge(floors.TR)}`,
    TR: `${edge(floors.TR)} to ${edge(floors.AN)}`,
    AN: `faster than ${edge(floors.AN)}`,
  }
  const longest = Math.max(1, ...TRAINING_ZONES.map((z) => seconds[z]))
  const peak = Math.max(0, prediction.peakRedlinePercent)
  // The interval that ends closest to exhaustion, and how long its split
  // could still be held from there.
  const ends = prediction.perIntervalRedlinePercent
  const worst = ends.reduce((best, v, i) => (v > ends[best] ? i : best), 0)
  const reserveText =
    peak < 0.5
      ? 'No reserve used: every piece is at or below LT2.'
      : peak > 100.5
        ? 'Past exhaustion.'
        : `Closest to exhaustion after interval ${worst + 1}: ${peak.toFixed(0)}% of W′ used.`
  const impossible = peak > 100.5

  return (
    <figure className="redline-chart">
      <figcaption>
        <span className="redline-chart-title">Work time in each training zone</span>
      </figcaption>
      <div className="redline-rows" role="table" aria-label="Work time in each training zone">
        {TRAINING_ZONES.map((z) => {
          const total = seconds[z]
          return (
            <div className="redline-row is-zones" role="row" key={z}>
              <span className="redline-row-label" role="rowheader">
                {z} <span className="redline-row-range">{ranges[z]}</span>
              </span>
              <span className="redline-row-track" role="presentation">
                {total >= 0.5 && (
                  <span
                    className={`redline-seg zone-bg-${z.toLowerCase()}`}
                    style={{ width: `${(total / longest) * 100}%` }}
                  />
                )}
              </span>
              <span className="redline-row-value" role="cell">
                {total >= 0.5 ? formatDuration(total) : '–'}
              </span>
            </div>
          )
        })}
      </div>
      <div className="reserve-bar" title={`Reserve used at its peak: ${peak.toFixed(0)}% (Redline)`}>
        <div className="reserve-bar-ends">
          <span>fresh</span>
          <span>exhaustion</span>
        </div>
        <div className="reserve-bar-track">
          <div className="reserve-bar-unused" style={{ left: `${Math.min(100, peak)}%` }} />
          {maxRedline < 99.5 && (
            <span className="reserve-bar-max" style={{ left: `${maxRedline}%` }} title="Best effort is set to stop here" />
          )}
        </div>
        <div className="reserve-bar-text">{reserveText}</div>
      </div>
      {impossible && (
        <p className="lock-panel-warning">
          ⚠ Past exhaustion ({peak.toFixed(0)}% of W′): these splits are faster than the model says you
          can hold.
        </p>
      )}
    </figure>
  )
}
