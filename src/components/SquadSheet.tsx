import { useMemo, useState } from 'react'
import { TIER_DEFS } from '../model/tiers'
import { PRESET_GROUPS, ALL_PRESETS } from '../model/presets'
import { groupIntervals, type IntervalGroup } from '../model/cardGrouping'
import { predictForFit } from '../model/wprime'
import type { Workout } from '../model/workouts'
import type { ZoneConfig } from '../model/pacing'
import {
  NAMED_TIERS,
  fitRower,
  newRowerId,
  parseRoster,
  rosterToCsv,
  type NamedTier,
  type RosterRower,
} from '../model/roster'
import { buildWorkoutFromIntervals, type EditableInterval } from './WorkoutBuilder'
import { readWorkoutIntervals, type SavedWorkout } from '../lib/storage'
import { formatDuration, formatSplit } from '../lib/time'

export interface SquadSheetProps {
  rowers: RosterRower[]
  defaultTier: NamedTier
  // The coach's UT percentages (Profile tab), applied to each rower's own threshold.
  zones?: ZoneConfig | null
  workoutId: string
  savedWorkouts: SavedWorkout[]
  onRowersChange: (rowers: RosterRower[]) => void
  onDefaultTierChange: (tier: NamedTier) => void
  onWorkoutIdChange: (id: string) => void
}

// Column heading for a run of identical intervals, e.g. "4 × 1000m / 3:00r"
// with the target underneath.
function groupHeading(g: IntervalGroup): { main: string; sub: string } {
  const iv = g.interval
  const work = iv.work.kind === 'distance' ? `${iv.work.meters}m` : formatDuration(iv.work.seconds)
  const rest = iv.rest.kind === 'duration' ? ` / ${formatDuration(iv.rest.seconds)}r` : ''
  const target = iv.band
    ? iv.bandPercent != null && iv.bandPercent !== 100
      ? `${iv.bandPercent.toFixed(0)}% ${iv.band}`
      : iv.band
    : iv.zoneCap
      ? iv.zoneCap
    : iv.cpPercent != null
      ? `${iv.cpPercent.toFixed(0)}% CP`
      : iv.effortPercent != null
        ? `${iv.effortPercent.toFixed(0)}% effort`
        : iv.lockedWbalPercent != null
          ? `to Redline ${(100 - iv.lockedWbalPercent).toFixed(0)}%`
          : 'auto'
  const rate = iv.rate
    ? iv.rate.min === iv.rate.max
      ? ` · sr${iv.rate.min}`
      : ` · sr${iv.rate.min}-${iv.rate.max}`
    : ''
  return { main: `${g.count > 1 ? `${g.count} × ` : ''}${work}${rest}`, sub: `${target}${rate}` }
}

export function SquadSheet({
  rowers,
  defaultTier,
  zones,
  workoutId,
  savedWorkouts,
  onRowersChange,
  onDefaultTierChange,
  onWorkoutIdChange,
}: SquadSheetProps) {
  const [pasteText, setPasteText] = useState('')
  const [pasteErrors, setPasteErrors] = useState<string[]>([])
  const [copied, setCopied] = useState(false)

  const workout: Workout | null = useMemo(() => {
    const saved = savedWorkouts.find((sw) => `saved:${sw.id}` === workoutId)
    if (saved) {
      return buildWorkoutFromIntervals(
        saved.name,
        readWorkoutIntervals(saved) as EditableInterval[],
        saved.maxRedline,
      )
    }
    return ALL_PRESETS.find((p) => `preset:${p.id}` === workoutId) ?? null
  }, [workoutId, savedWorkouts])

  const groups = useMemo(() => (workout ? groupIntervals(workout.intervals) : []), [workout])

  const rows = useMemo(
    () =>
      rowers.map((rower) => {
        const rf = fitRower(rower, defaultTier, zones)
        const prediction = workout && rf.fit ? predictForFit(workout, rf.fit) : null
        return { rower, rf, prediction }
      }),
    [rowers, defaultTier, zones, workout],
  )

  const setRower = (id: string, patch: Partial<RosterRower>) =>
    onRowersChange(rowers.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  const importPaste = (replace: boolean) => {
    const { rowers: parsed, errors } = parseRoster(pasteText)
    setPasteErrors(errors)
    if (parsed.length === 0) return
    if (replace && rowers.length > 0 && !confirm(`Replace the ${rowers.length} rowers already on the squad?`)) {
      return
    }
    onRowersChange(replace ? parsed : [...rowers, ...parsed])
    if (errors.length === 0) setPasteText('')
  }

  const copyCsv = async () => {
    try {
      await navigator.clipboard.writeText(rosterToCsv(rowers))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable (non-secure context); show the CSV to copy by hand.
      setPasteText(rosterToCsv(rowers))
    }
  }

  return (
    <div className="squad">
      <div className="squad-controls">
        <p className="panel-intro">
          List your rowers once, pick a workout, and get each rower's splits for it. The squad
          list stays in this browser only.
        </p>

        <div className="squad-roster">
          {rowers.length > 0 && (
            <div className="squad-roster-head" aria-hidden="true">
              <span>Name</span><span>2K</span><span>6K (optional)</span><span>Tier</span><span />
            </div>
          )}
          {rowers.map((r) => {
            const rf = rows.find((x) => x.rower.id === r.id)?.rf
            return (
              <div className="squad-roster-row" key={r.id}>
                <input
                  type="text"
                  value={r.name}
                  aria-label="Rower name"
                  onChange={(e) => setRower(r.id, { name: e.target.value })}
                />
                <input
                  type="text"
                  value={r.twoK}
                  aria-label={`2K time for ${r.name}`}
                  placeholder="m:ss"
                  className={rf && !rf.fit ? 'is-invalid' : ''}
                  onChange={(e) => setRower(r.id, { twoK: e.target.value })}
                />
                <input
                  type="text"
                  value={r.sixK ?? ''}
                  aria-label={`6K time for ${r.name}`}
                  placeholder="mm:ss"
                  className={rf?.fit && rf.warning ? 'is-invalid' : ''}
                  title={rf?.warning}
                  onChange={(e) => setRower(r.id, { sixK: e.target.value })}
                />
                <select
                  value={r.tier ?? ''}
                  aria-label={`Tier for ${r.name}`}
                  onChange={(e) =>
                    setRower(r.id, { tier: (e.target.value || undefined) as NamedTier | undefined })
                  }
                >
                  <option value="">squad default</option>
                  {NAMED_TIERS.map((t) => (
                    <option key={t} value={t}>{TIER_DEFS[t].label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  aria-label={`Remove ${r.name}`}
                  title="Remove rower"
                  onClick={() => onRowersChange(rowers.filter((x) => x.id !== r.id))}
                >
                  ×
                </button>
              </div>
            )
          })}
          <div className="seg-controls">
            <button
              type="button"
              className="add-seg"
              onClick={() =>
                onRowersChange([...rowers, { id: newRowerId(), name: `Rower ${rowers.length + 1}`, twoK: '7:00' }])
              }
            >
              + Add rower
            </button>
            {rowers.length > 0 && (
              <button type="button" className="select-btn" onClick={copyCsv}>
                {copied ? 'Copied ✓' : 'Copy list as CSV'}
              </button>
            )}
          </div>
        </div>

        <details className="squad-paste">
          <summary>Paste a list</summary>
          <p className="hint">
            One rower per line: <code>name, 2K, 6K, tier</code>. The 6K and tier are optional, and
            a paste straight from a spreadsheet works.
          </p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            placeholder={'Alex, 6:40, 21:30\nSam, 7:15\nJo, 7:50, recreational'}
            aria-label="Roster to import"
          />
          <div className="seg-controls">
            <button type="button" className="select-btn" onClick={() => importPaste(false)} disabled={!pasteText.trim()}>
              Add to squad
            </button>
            <button type="button" className="select-btn" onClick={() => importPaste(true)} disabled={!pasteText.trim()}>
              Replace squad
            </button>
          </div>
          {pasteErrors.map((e) => (
            <p className="error" key={e}>{e}</p>
          ))}
        </details>

        <div className="squad-pickers">
          <label className="field">
            <span>Squad default tier</span>
            <select value={defaultTier} onChange={(e) => onDefaultTierChange(e.target.value as NamedTier)}>
              {NAMED_TIERS.map((t) => (
                <option key={t} value={t}>{TIER_DEFS[t].label}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Workout</span>
            <select value={workout ? workoutId : ''} onChange={(e) => onWorkoutIdChange(e.target.value)}>
              <option value="" disabled>Choose a workout…</option>
              {savedWorkouts.length > 0 && (
                <optgroup label="Yours">
                  {savedWorkouts.map((sw) => (
                    <option key={sw.id} value={`saved:${sw.id}`}>{sw.name}</option>
                  ))}
                </optgroup>
              )}
              {PRESET_GROUPS.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.workouts.map((w) => (
                    <option key={w.id} value={`preset:${w.id}`}>{w.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </div>
      </div>

      {rowers.length === 0 ? (
        <p className="hint">Add rowers above to see the sheet.</p>
      ) : !workout ? (
        <p className="hint">Choose a workout to see each rower's splits.</p>
      ) : (
        <div className="squad-sheet">
          <div className="squad-sheet-head">
            <h3>{workout.name}</h3>
            <button type="button" className="select-btn squad-print-btn" onClick={() => window.print()}>
              Print
            </button>
          </div>
          {zones && (
            <p className="hint">
              Zones: UT2 {zones.ut2Pct}% · UT1 {zones.ut1Pct}% of each rower's LT2 power
            </p>
          )}
          {(workout.maxRedline ?? 100) < 100 && (
            <p className="hint">Max Redline {workout.maxRedline}%</p>
          )}
          <div className="squad-table-wrap">
            <table className="squad-table">
              <thead>
                <tr>
                  <th scope="col">Rower</th>
                  {groups.map((g) => {
                    const h = groupHeading(g)
                    return (
                      <th scope="col" key={g.startIdx}>
                        {h.main}
                        <span className="squad-th-sub">{h.sub}</span>
                      </th>
                    )
                  })}
                  <th scope="col">Avg</th>
                  <th scope="col" title="Highest Redline reached in the session">
                    Peak Redline
                  </th>
                  <th scope="col" className="squad-basis">Based on</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ rower, rf, prediction }) => (
                  <tr key={rower.id}>
                    <th scope="row">{rower.name || '—'}</th>
                    {groups.map((g) => (
                      <td key={g.startIdx}>
                        {prediction ? formatSplit(prediction.perIntervalSplitsSeconds[g.startIdx]) : '—'}
                      </td>
                    ))}
                    <td>{prediction ? formatSplit(prediction.avgSplitSeconds) : '—'}</td>
                    <td className={prediction && prediction.peakRedlinePercent > 100.5 ? 'is-over' : ''}>
                      {prediction ? `${Math.max(0, prediction.peakRedlinePercent).toFixed(0)}%` : '—'}
                    </td>
                    <td className="squad-basis" title={rf.warning}>
                      {rf.fit ? rf.basis : rf.warning}
                      {rf.fit && rf.warning ? ' ⚠' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">
            Splits are per 500m. A rower with a 6K gets a personal fit; the rest use the tier
            average, so treat their splits as a starting point.
          </p>
        </div>
      )}
    </div>
  )
}
