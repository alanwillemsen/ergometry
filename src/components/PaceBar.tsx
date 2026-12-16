import {
  TRAINING_ZONES,
  powerFromSplit,
  splitFromPower,
  trainingZoneFloors,
  trainingZoneOf,
  type FittedProfile,
} from '../model/pacing'
import { formatSplit } from '../lib/time'

// Where a split sits between easy rowing and an all-out sprint. The strip is
// coloured by training zone and three paces are marked with their splits:
// LT1, LT2 and 2K pace. The marks sit at fixed quarter points so their labels
// always line up under them, whatever the rower's splits or the screen width;
// between two marks position is linear in split. The scale is therefore
// stretched where the marks are close together (LT1 to LT2) and squeezed where
// they are far apart. The fast end is the rower's peak sprint pace.
//
// With `onChange` the dot can be dragged to set the split, rounded to half a
// second; an exact split can still be typed in the target line. `fastestSplit`
// is the fastest this interval can be held given the rest of the workout:
// the stretch beyond it is greyed out and the dot stops at its edge.
const STEPS = 1000

export function PaceBar({
  split,
  fit,
  fastestSplit,
  onChange,
}: {
  split: number
  fit: FittedProfile
  fastestSplit?: number | null
  onChange?: (splitSeconds: number) => void
}) {
  const floors = trainingZoneFloors(fit)
  const lt2 = fit.bandWatts?.AT ?? fit.cpWatts
  const peak =
    fit.kSeconds > 0 && isFinite(fit.wPrimeMortonJoules)
      ? fit.cpWatts + fit.wPrimeMortonJoules / fit.kSeconds
      : 2 * fit.p2kWatts
  const slow = splitFromPower(0.5 * lt2)
  const fast = Math.min(splitFromPower(peak), splitFromPower(1.1 * fit.p2kWatts))
  const lt1Split = splitFromPower(floors.UT1)
  const lt2Split = splitFromPower(lt2)
  const p2kSplit = splitFromPower(fit.p2kWatts)
  // Splits at 0, 25, 50, 75 and 100% of the strip, slowest first.
  const anchors = [Math.max(slow, lt1Split + 1), lt1Split, lt2Split, p2kSplit, Math.min(fast, p2kSplit - 1)]
  const frac = (s: number) => {
    if (s >= anchors[0]) return 0
    for (let i = 0; i < 4; i++) {
      if (s >= anchors[i + 1]) return (i + (anchors[i] - s) / (anchors[i] - anchors[i + 1])) / 4
    }
    return 1
  }
  const splitAt = (f: number) => {
    const x = Math.max(0, Math.min(1, f)) * 4
    const i = Math.min(3, Math.floor(x))
    return anchors[i] - (x - i) * (anchors[i] - anchors[i + 1])
  }
  const pos = (s: number) => frac(s) * 100
  const at = (w: number) => pos(splitFromPower(w))
  const edges = [0, at(floors.UT1), at(floors.AT), at(floors.TR), at(floors.AN), 100]
  const zone = trainingZoneOf(powerFromSplit(split), fit)
  const limit = fastestSplit != null && isFinite(fastestSplit) && fastestSplit > fast + 0.25 ? fastestSplit : null
  const marks = [
    { name: 'LT1', split: lt1Split },
    { name: 'LT2', split: lt2Split },
    { name: '2K', split: p2kSplit },
  ]
  const label =
    `This split is in ${zone}. Marked: LT1 pace ${formatSplit(marks[0].split)}, ` +
    `LT2 pace ${formatSplit(marks[1].split)} and 2K pace ${formatSplit(marks[2].split)}.` +
    (limit ? ` This interval cannot be held faster than ${formatSplit(limit)}.` : '')
  return (
    <div className={`pace-bar${onChange ? ' is-editable' : ''}`} title={label}>
      <div className="bar-caption">
        <span>Target pace</span>
      </div>
      <div className="pace-bar-body">
        <div className="pace-bar-inner" role={onChange ? undefined : 'img'} aria-label={onChange ? undefined : label}>
          <div className="pace-bar-strip">
            {TRAINING_ZONES.map((z, i) => (
              <span
                key={z}
                className={`pace-bar-seg zone-bg-${z.toLowerCase()}`}
                style={{ left: `${edges[i]}%`, width: `${edges[i + 1] - edges[i]}%` }}
              />
            ))}
            {limit && <span className="pace-bar-blocked" style={{ left: `${pos(limit)}%` }} />}
            {marks.map((m) => (
              <span key={m.name} className="pace-bar-tick" style={{ left: `${pos(m.split)}%` }} />
            ))}
            {!onChange && <span className="pace-bar-dot" style={{ left: `${pos(split)}%` }} />}
          </div>
          <div className="pace-bar-labels" aria-hidden="true">
            {marks.map((m) => (
              <span key={m.name} style={{ left: `${pos(m.split)}%` }}>
                {m.name}
                <br />
                {formatSplit(m.split)}
              </span>
            ))}
          </div>
        </div>
        {onChange && (
          <input
            type="range"
            min={0}
            max={STEPS}
            step={1}
            value={Math.round(frac(split) * STEPS)}
            onChange={(e) => {
              const s = splitAt(Number(e.target.value) / STEPS)
              onChange(Math.max(limit ?? anchors[4], Math.round(s * 2) / 2))
            }}
            aria-label="Target split, from easy rowing to an all-out sprint"
            aria-valuetext={`${formatSplit(split)} per 500 metres, ${zone}`}
          />
        )}
      </div>
    </div>
  )
}
