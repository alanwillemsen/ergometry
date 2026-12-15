import type { WorkoutPrediction } from '../model/workouts'
import { formatDuration } from '../lib/time'

// Work time spent at each Redline level, as horizontal bars. Peak Redline
// alone can't tell a pyramid that touches 100% for a moment from a 30-minute
// piece that grinds up to it; this shows the difference. Rest is left out on
// purpose: the reserve is still depleted while resting, but it isn't felt as
// effort, and this chart is about how long the rower has to hold on.
// Lower bound of each row in REDLINE_ZONE_LABELS.
const ZONE_FLOORS = [0, 1, 25, 50, 75, 100]

export function RedlineChart({
  prediction,
  maxRedline,
}: {
  prediction: WorkoutPrediction
  maxRedline: number
}) {
  const zones = prediction.redlineZones
  // "over 100%" only appears when a typed split is not achievable.
  const rows = zones.filter((z, i) => i < 5 || z.workSeconds >= 0.5)
  const longest = Math.max(1, ...rows.map((z) => z.workSeconds))
  const peak = Math.max(0, prediction.peakRedlinePercent)
  const above75 = zones.slice(4).reduce((sum, z) => sum + z.workSeconds, 0)
  const overMax = peak > maxRedline + 0.5
  const impossible = peak > 100.5

  return (
    <figure className="redline-chart">
      <figcaption>
        <span className="redline-chart-title">Work time at each Redline level</span>
        <span className="redline-chart-stats">
          peak <strong>{peak.toFixed(0)}%</strong>
          {above75 >= 0.5 && (
            <>
              {' '}· <strong>{formatDuration(above75)}</strong> above 75%
            </>
          )}
        </span>
      </figcaption>
      <div className="redline-rows" role="table" aria-label="Work time at each Redline level">
        {rows.map((z) => {
          const level = zones.indexOf(z)
          // Red marks time past a limit: the whole row sits above the workout
          // max, or it is the "over 100%" row.
          const over = level === 5 || ZONE_FLOORS[level] >= maxRedline
          const total = z.workSeconds
          const tip = `Redline ${z.label}: ${formatDuration(total)} of work`
          return (
            <div className="redline-row" role="row" key={z.label} title={tip}>
              <span className="redline-row-label" role="rowheader">{z.label}</span>
              <span className="redline-row-track" role="presentation">
                {z.workSeconds >= 0.5 && (
                  <span
                    className={`redline-seg ${over ? 'is-over' : `is-level-${level}`}`}
                    style={{ width: `${(z.workSeconds / longest) * 100}%` }}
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
      {impossible ? (
        <p className="lock-panel-warning">
          ⚠ Peaks at Redline {peak.toFixed(0)}% — past empty. These splits are
          faster than the model says you can hold.
        </p>
      ) : (
        overMax && (
          <p className="lock-panel-warning">
            ⚠ Peaks at Redline {peak.toFixed(0)}%, above this workout’s max of{' '}
            {maxRedline.toFixed(0)}%.
          </p>
        )
      )}
    </figure>
  )
}
