import { useMemo } from 'react'
import type { FittedProfile } from '../model/pacing'
import { predictForFit } from '../model/wprime'
import type { Workout } from '../model/workouts'
import { formatDuration, formatSplit, formatTime } from '../lib/time'

// The standard all-out pieces, each rowed fresh as a single Best effort.
const TESTS: Workout[] = [
  ['2K', { kind: 'distance', meters: 2000 }],
  ['5K', { kind: 'distance', meters: 5000 }],
  ['6K', { kind: 'distance', meters: 6000 }],
  ['10K', { kind: 'distance', meters: 10000 }],
  ['30′', { kind: 'duration', seconds: 1800 }],
  ['60′', { kind: 'duration', seconds: 3600 }],
].map(([name, work]) => ({
  id: `test-${name}`,
  name: name as string,
  intervals: [{ work: work as Workout['intervals'][number]['work'], rest: { kind: 'none' } }],
}))

/** What the profile predicts for the standard tests: a readout of the 2K and
 *  tier, so the rower can check it against results they already have. */
export function TestPredictions({ fit }: { fit: FittedProfile }) {
  const rows = useMemo(
    () =>
      TESTS.map((w) => {
        const p = predictForFit(w, fit)
        const work = w.intervals[0].work
        return {
          name: w.name,
          result: work.kind === 'distance' ? formatTime(p.totalWorkSeconds) : `${p.totalMeters.toFixed(0)} m`,
          given: work.kind === 'distance' ? `${work.meters} m` : formatDuration(work.seconds),
          split: formatSplit(p.avgSplitSeconds),
        }
      }),
    [fit],
  )
  return (
    <div className="test-predictions">
      <h3 className="profile-heading">What this profile predicts</h3>
      <p className="hint">
        Your best result for each test, rowed fresh and all-out. If you have rowed one of these
        recently and your result was quite different, try a different tier, or From my tests with your 2K and 6K.
      </p>
      <table className="zone-table">
        <thead>
          <tr>
            <th>Test</th>
            <th>Result</th>
            <th>Split /500m</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td title={r.given}>{r.name}</td>
              <td>{r.result}</td>
              <td>{r.split}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
