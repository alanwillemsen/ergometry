import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  TRAINING_ZONES,
  formatTimeLeft,
  powerFromSplit,
  splitFromPower,
  timeLeftAtSplit,
  trainingZoneOf,
  zoneMaxSplits,
  zonePillPower,
  type FittedProfile,
  type TrainingZone,
} from '../model/pacing'
import { intervalLimits, pinFromPower, predictForFit, type IntervalLimit } from '../model/wprime'
import type { Band, Workout, WorkoutInterval, WorkoutPrediction, ZoneCap } from '../model/workouts'
import { UNNAMED_WORKOUT_NAME, intervalRate, parseRate, workoutRestSeconds } from '../model/workouts'
import { HEAVY_STROKE_RATIO, strokeLoad } from '../model/strokeRate'
import { STROKE_RANGE, bestCaseForce, limitsFromPeakPower } from '../model/strokeMechanics'
import { RedlineChart } from './RedlineChart'
import { PaceBar } from './PaceBar'
import { Term } from './Term'
import { groupIntervalUnits, intervalIdAt, type IntervalUnit } from './intervalUnits'
import { parseTime, formatSplit, formatDuration } from '../lib/time'

export type RepKind = 'distance' | 'duration'

// restValue is always m:ss — "0:00" means no rest. The input defaults to
// "0:00" and snaps back to that on blur if cleared. The PM5 doesn't support
// distance-based rest, so there's no explicit kind to choose.
export interface EditableInterval {
  id?: string
  workKind: RepKind
  workValue: string
  restValue: string
  // Exactly one of the next four is set, or none for "Auto" (the solver picks
  // the pace). All are profile-relative so a saved workout rescales when the
  // profile changes or the workout is shared.
  band?: Band
  // Set from plan shorthand such as "95% AT": percent of the band's target power.
  bandPercent?: number
  // TR / AN pill: Best effort, but no faster than the zone's target.
  zoneCap?: ZoneCap
  // Anaerobic slider: Redline at the end of this interval, as a percent of
  // the workout's max Redline (100 = this interval takes you to the max).
  redlineTarget?: number
  // Typed split, stored relative: % of CP at or below AT pace…
  cpPercent?: number
  // …or share of the CP → solo all-out span above it.
  effortPercent?: number
  // Stroke-rate target as typed: "20" or "18-20". Empty = none.
  rateValue?: string
  // Free-form coaching note (e.g. "neg split rep 1"). A rate written here
  // ("sr22-24" or "r22-24") is still picked up when the Rate field is empty.
  notes?: string
}

let intervalIdCounter = 0
function newIntervalId(): string {
  intervalIdCounter += 1
  return `iv-${Date.now().toString(36)}-${intervalIdCounter.toString(36)}`
}

export function ensureIntervalIds(intervals: EditableInterval[]): EditableInterval[] {
  const seen = new Set<string>()
  return intervals.map((iv) => {
    if (iv.id && !seen.has(iv.id)) {
      seen.add(iv.id)
      return iv
    }
    const id = newIntervalId()
    seen.add(id)
    return { ...iv, id }
  })
}

export function emptyInterval(): EditableInterval {
  return { id: newIntervalId(), workKind: 'duration', workValue: '5:00', restValue: '0:00' }
}

// Read a typed work length. The unit follows the text: a colon makes it a
// time (5:00), a bare number is meters (2000, or 2000m). Null when it is
// neither, or not positive.
function readWork(raw: string): { workKind: RepKind; workValue: string } | null {
  const t = raw.trim().replace(/\s*m$/i, '')
  const workKind: RepKind = t.includes(':') ? 'duration' : 'distance'
  const n = parseValue(workKind, t)
  return isFinite(n) && n > 0 ? { workKind, workValue: t } : null
}

function parseValue(kind: RepKind, raw: string): number {
  if (kind === 'distance') {
    const n = Number(raw)
    return isFinite(n) && n > 0 ? n : NaN
  }
  return parseTime(raw)
}

export const DEFAULT_MAX_REDLINE = 100
// The most reps one row of the editor can be set to.
const MAX_REPS = 60

export function normalizeMaxRedline(v: unknown): number {
  return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : DEFAULT_MAX_REDLINE
}

// Strip every pace target, leaving an "Auto" interval.
function clearTargets(iv: EditableInterval): EditableInterval {
  const next = { ...iv }
  delete next.band
  delete next.bandPercent
  delete next.zoneCap
  delete next.redlineTarget
  delete next.cpPercent
  delete next.effortPercent
  return next
}

export function workoutToEditableIntervals(workout: Workout): EditableInterval[] {
  const max = normalizeMaxRedline(workout.maxRedline)
  return workout.intervals.map((iv) => {
    const workKind: RepKind = iv.work.kind
    const workValue =
      iv.work.kind === 'distance' ? String(iv.work.meters) : formatDuration(iv.work.seconds)
    const restValue = iv.rest.kind === 'duration' ? formatDuration(iv.rest.seconds) : '0:00'
    const e: EditableInterval = { id: newIntervalId(), workKind, workValue, restValue }
    if (iv.band) {
      e.band = iv.band
      if (typeof iv.bandPercent === 'number') e.bandPercent = iv.bandPercent
    } else if (iv.zoneCap) e.zoneCap = iv.zoneCap
    else if (typeof iv.cpPercent === 'number') e.cpPercent = iv.cpPercent
    else if (typeof iv.effortPercent === 'number') e.effortPercent = iv.effortPercent
    else if (typeof iv.lockedWbalPercent === 'number') {
      e.redlineTarget = max > 0 ? Math.min(100, ((100 - iv.lockedWbalPercent) / max) * 100) : 0
    }
    if (iv.rate) {
      e.rateValue = iv.rate.min === iv.rate.max ? String(iv.rate.min) : `${iv.rate.min}-${iv.rate.max}`
    }
    if (iv.notes) e.notes = iv.notes
    return e
  })
}

export function buildWorkoutFromIntervals(
  name: string,
  intervals: EditableInterval[],
  maxRedline: number = DEFAULT_MAX_REDLINE,
): Workout | null {
  const max = normalizeMaxRedline(maxRedline)
  const built: WorkoutInterval[] = []
  for (const s of intervals) {
    const workVal = parseValue(s.workKind, s.workValue)
    if (!isFinite(workVal) || workVal <= 0) return null
    const work =
      s.workKind === 'distance'
        ? { kind: 'distance' as const, meters: workVal }
        : { kind: 'duration' as const, seconds: workVal }
    let rest: WorkoutInterval['rest']
    const restRaw = s.restValue.trim()
    if (restRaw === '') {
      rest = { kind: 'none' }
    } else {
      const restVal = parseTime(restRaw)
      if (!isFinite(restVal) || restVal < 0) return null
      rest = restVal === 0 ? { kind: 'none' } : { kind: 'duration', seconds: restVal }
    }
    const iv: WorkoutInterval = { work, rest }
    if (s.band) {
      iv.band = s.band
      if (typeof s.bandPercent === 'number') iv.bandPercent = s.bandPercent
    } else if (s.zoneCap) iv.zoneCap = s.zoneCap
    else if (typeof s.cpPercent === 'number') iv.cpPercent = s.cpPercent
    else if (typeof s.effortPercent === 'number') iv.effortPercent = s.effortPercent
    else if (typeof s.redlineTarget === 'number') {
      // The solver locks on W'bal remaining; Redline is the share spent.
      const share = Math.max(0, Math.min(100, s.redlineTarget))
      iv.lockedWbalPercent = 100 - (share / 100) * max
    }
    const rate = parseRate(s.rateValue)
    if (rate) iv.rate = rate
    if (s.notes && s.notes.trim() !== '') iv.notes = s.notes.trim()
    built.push(iv)
  }
  const w: Workout = { id: 'custom', name: name || UNNAMED_WORKOUT_NAME, intervals: built }
  if (max < 100) w.maxRedline = max
  return w
}

// ── WorkoutBuilder ────────────────────────────────────────────────────────────

export interface WorkoutBuilderProps {
  fit: FittedProfile | null
  // The rower's 2K race stroke rate, for the heavy-stroke note. Null = no note.
  raceRate?: number | null
  name: string
  intervals: EditableInterval[]
  maxRedline?: number
  onChange: (patch: { name?: string; intervals?: EditableInterval[]; maxRedline?: number }) => void
  readOnly?: boolean
  /** What the name box is labelled, where a name is not needed. Left out = "Name". */
  nameLabel?: string
  /** Shown in the name box while it is empty. */
  namePlaceholder?: string
  /** A line under the name box, saying what the name is for here. */
  nameHint?: ReactNode
}

export function WorkoutBuilder({
  fit,
  raceRate = null,
  name,
  intervals,
  maxRedline: maxRedlineProp,
  onChange,
  readOnly = false,
  nameLabel = 'Name',
  namePlaceholder,
  nameHint,
}: WorkoutBuilderProps) {
  const maxRedline = normalizeMaxRedline(maxRedlineProp)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // Intervals are one-line rows until opened, so a long session is not a long
  // scroll. While editing, opening one closes the others; when only viewing,
  // any number can be open. A workout with a single interval is always open.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set())
  const toggleOpen = (id: string) =>
    setOpenIds((prev) => {
      if (prev.has(id)) { const s = new Set(prev); s.delete(id); return s }
      if (!readOnly) return new Set([id])
      return new Set(prev).add(id)
    })

  // Repeats are shown as one row. See groupIntervalUnits for what `breaks` is.
  const [breaks, setBreaks] = useState<Set<string>>(new Set())
  const units = useMemo(() => groupIntervalUnits(intervals, breaks), [intervals, breaks])
  const addBreaks = (ids: (string | undefined)[]) =>
    setBreaks((prev) => {
      const fresh = ids.filter((id): id is string => !!id && !prev.has(id))
      return fresh.length === 0 ? prev : new Set([...prev, ...fresh])
    })
  const membersOf = (u: IntervalUnit) => intervals.slice(u.start, u.start + u.count)
  // A row that has been changed by hand stays the row it is: it does not fold
  // into a neighbour it happens to match while it is being typed in.
  const keepApart = (u: IntervalUnit) => {
    const after = u.start + u.count
    addBreaks([u.id, after < intervals.length ? intervalIdAt(intervals, after) : undefined])
  }

  const enterSelectMode = () => setSelectMode(true)
  const exitSelectMode = () => { setSelectMode(false); setSelected(new Set()) }
  const toggleSelect = (id: string) =>
    setSelected(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })

  const copySelected = () => {
    if (selected.size === 0) return
    const chosen = units.filter((u) => selected.has(u.id))
    if (chosen.length === 0) return
    const lastUnit = chosen[chosen.length - 1]
    // Each copied row stays a row of its own, apart from what it was copied from.
    const starts: string[] = []
    const copies = chosen.flatMap((u) => {
      const made = membersOf(u).map((iv) => ({ ...iv, id: newIntervalId() }))
      starts.push(made[0].id)
      return made
    })
    const next = intervals.slice()
    next.splice(lastUnit.start + lastUnit.count, 0, ...copies)
    addBreaks(starts)
    onChange({ intervals: next })
    exitSelectMode()
  }
  const workout = useMemo(
    () => buildWorkoutFromIntervals(name, intervals, maxRedline),
    [name, intervals, maxRedline],
  )
  const buildError = useMemo(() => {
    if (workout) return null
    const hasBadRest = intervals.some((s) => {
      const raw = s.restValue.trim()
      if (raw === '') return false
      const v = parseTime(raw)
      return !isFinite(v) || v < 0
    })
    if (hasBadRest) return 'Invalid rest duration — enter m:ss (use 0:00 for no rest).'
    return 'Fix the inputs above to see a prediction.'
  }, [workout, intervals])
  const prediction = useMemo(() => {
    if (!workout || !fit) return null
    return predictForFit(workout, fit)
  }, [workout, fit])
  // The most reserve this workout can use with Best effort unrestricted. Short
  // sprints are limited by sprint speed, not by reserve, so a workout of them
  // may never get near 100%; settings above this change nothing.
  const reach = useMemo(() => {
    if (!workout || !fit || !prediction) return 100
    const full = maxRedline >= 100 ? prediction : predictForFit({ ...workout, maxRedline: undefined }, fit)
    return Math.max(0, Math.min(100, full.peakRedlinePercent))
  }, [workout, fit, prediction, maxRedline])
  const maxSplits = useMemo(
    () => (prediction && fit ? zoneMaxSplits(prediction.perIntervalSplitsSeconds, fit) : null),
    [prediction, fit],
  )
  // Only the editor shows sliders, so only it needs their stops. One extra
  // prediction per interval, so it trails the edit by a frame while dragging.
  const settled = useDeferredValue(workout)
  const limits = useMemo(
    () => (settled && fit && !readOnly ? intervalLimits(settled, fit) : null),
    [settled, fit, readOnly],
  )

  // Every edit is made to a row, and so to each rep in it.
  const editUnit = (u: IntervalUnit, fn: (s: EditableInterval, idx: number) => EditableInterval) => {
    keepApart(u)
    onChange({
      intervals: intervals.map((s, idx) => (idx >= u.start && idx < u.start + u.count ? fn(s, idx) : s)),
    })
  }
  const setInt = (u: IntervalUnit, patch: Partial<EditableInterval>) => editUnit(u, (s) => ({ ...s, ...patch }))
  // Targets are mutually exclusive; setting one clears the rest.
  // band === undefined is "Auto": no target, the solver picks the pace.
  const setBand = (u: IntervalUnit, band: Band | undefined) =>
    editUnit(u, (s) => (band ? { ...clearTargets(s), band } : clearTargets(s)))
  const setZoneCap = (u: IntervalUnit, zoneCap: ZoneCap) =>
    editUnit(u, (s) => ({ ...clearTargets(s), zoneCap }))
  // Change an interval's length. A split the user set by hand above LT2 is
  // stored relative to the interval's all-out power, which moves with the
  // length, so it is re-pinned here to keep the split where they put it.
  const setWork = (u: IntervalUnit, patch: Pick<EditableInterval, 'workValue'> & { workKind?: RepKind }) =>
    editUnit(u, (s, idx) => {
      const next = { ...s, ...patch }
      const split = prediction?.perIntervalSplitsSeconds[idx]
      if (s.effortPercent == null || !fit || split == null || !isFinite(split)) return next
      const built = buildWorkoutFromIntervals('', [next])
      if (!built) return next
      return { ...clearTargets(next), ...pinFromPower(built.intervals[0], powerFromSplit(split), fit) }
    })
  // Pin an interval to a typed split. The split is converted to a profile-
  // relative target on the spot; the absolute pace is never stored.
  const setSplit = (u: IntervalUnit, splitSeconds: number) => {
    if (!workout || !fit) return
    const power = powerFromSplit(splitSeconds)
    editUnit(u, (s, idx) => ({ ...clearTargets(s), ...pinFromPower(workout.intervals[idx], power, fit) }))
  }
  // Best effort intervals (and reserve settings saved by the old Anaerobic
  // slider) are the only ones the workout max steers.
  const maxIsLive = intervals.some(
    (iv) => !iv.band && iv.cpPercent == null && iv.effortPercent == null,
  )
  const addInt = () => {
    const template = intervals.length > 0
      ? { ...intervals[intervals.length - 1], id: newIntervalId() }
      : emptyInterval()
    // A new interval starts as a copy of the last one, but as a row of its
    // own: it is there to be changed, not to be one more rep.
    addBreaks([template.id])
    onChange({ intervals: [...intervals, template] })
    if (template.id) setOpenIds(new Set([template.id]))
  }
  const duplicateUnit = (u: IntervalUnit) => {
    const copies = membersOf(u).map((iv) => ({ ...iv, id: newIntervalId() }))
    const next = intervals.slice()
    next.splice(u.start + u.count, 0, ...copies)
    addBreaks([copies[0].id])
    onChange({ intervals: next })
  }
  const removeUnit = (u: IntervalUnit) => {
    if (units.length === 1) return
    onChange({ intervals: intervals.filter((_, idx) => idx < u.start || idx >= u.start + u.count) })
  }
  // How many times a row is rowed: more reps are copies of its last one.
  const setReps = (u: IntervalUnit, reps: number) => {
    const n = Math.max(1, Math.min(MAX_REPS, Math.round(reps)))
    if (n === u.count) return
    const next = intervals.slice()
    if (n < u.count) {
      next.splice(u.start + n, u.count - n)
    } else {
      const last = intervals[u.start + u.count - 1]
      const more = Array.from({ length: n - u.count }, () => ({ ...last, id: newIntervalId() }))
      next.splice(u.start + u.count, 0, ...more)
    }
    onChange({ intervals: next })
  }
  // Give each rep of a row a row of its own, to change one of them.
  const separateUnit = (u: IntervalUnit) => addBreaks(membersOf(u).map((iv, k) => iv.id ?? `idx-${u.start + k}`))
  const reorderUnit = (activeId: string, overId: string) => {
    const from = units.findIndex((u) => u.id === activeId)
    const to = units.findIndex((u) => u.id === overId)
    if (from < 0 || to < 0 || from === to) return
    const order = units.slice()
    const [moved] = order.splice(from, 1)
    order.splice(to, 0, moved)
    // Rows keep their shape after a move, whatever they end up next to.
    addBreaks(units.map((u) => u.id))
    onChange({ intervals: order.flatMap(membersOf) })
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      reorderUnit(String(active.id), String(over.id))
    }
  }

  const sortableIds = useMemo(() => units.map((u) => u.id), [units])

  return (
    <div className={`builder${readOnly ? ' is-readonly' : ''}`}>
      {!readOnly && (
        <div className="builder-name">
          <label className="field">
            <span>{nameLabel}</span>
            <input
              type="text"
              value={name}
              placeholder={namePlaceholder}
              onChange={(e) => onChange({ name: e.target.value })}
            />
          </label>
          {nameHint && <p className="hint">{nameHint}</p>}
        </div>
      )}

      {/* How hard Best effort goes. It steers nothing else, so it is only
          shown when the workout has a Best effort interval. */}
      {maxIsLive &&
        (!readOnly ? (
          (() => {
            // The slider moves in steps of 5; its usable range ends at the
            // first step at or above what the workout can reach.
            const limited = reach < 99.5
            const top = limited ? Math.min(100, Math.ceil(reach / 5) * 5) : 100
            const shown = Math.min(maxRedline, top)
            const effective = Math.min(maxRedline, reach)
            return (
              <div className="redline-max">
                <label className="field">
                  <span>
                    Best effort uses up to <code>{effective.toFixed(0)}%</code> of W′
                    <span className="redline-max-what">
                      {' '}(the fixed amount of work you can do above your LT2 pace before you have to slow down)
                    </span>
                  </span>
                  <span className="redline-max-track">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={shown}
                      onChange={(e) => onChange({ maxRedline: Math.min(top, Number(e.target.value)) })}
                      aria-valuemax={top}
                    />
                    {limited && (
                      <span
                        className="redline-max-blocked"
                        style={{ left: `calc(9px + (100% - 18px) * ${top / 100})` }}
                        aria-hidden="true"
                      />
                    )}
                  </span>
                </label>
                <p className="hint">
                  {limited ? (
                    <>
                      <span className="redline-max-swatch" aria-hidden="true" /> Out of reach: the Best effort
                      intervals here are too short to use more than {reach.toFixed(0)}%. Lower it for a
                      session that is not all-out.
                    </>
                  ) : (
                    '100% finishes with nothing left. Lower it for a hard session that is not all-out.'
                  )}
                </p>
              </div>
            )
          })()
        ) : (
          maxRedline < 100 && (
            <p className="hint redline-max-readonly">
              Best effort uses up to <code>{maxRedline.toFixed(0)}%</code> of W′
            </p>
          )
        ))}

      {units.length > 1 && !selectMode && (() => {
        const allOpen = sortableIds.every((id) => openIds.has(id))
        return (
          <div className="seg-expand-all">
            <button
              type="button"
              className="select-btn"
              onClick={() => setOpenIds(allOpen ? new Set() : new Set(sortableIds))}
            >
              {allOpen ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
        )
      })()}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          {units.map((u) => {
            const id = u.id
            const i = u.start
            const lastIdx = u.start + u.count - 1
            // The sliders stop at what the hardest-pressed rep can do.
            let limit: IntervalLimit | null = null
            for (let k = u.start; k <= lastIdx; k++) {
              const l = limits?.[k]
              if (l && (!limit || l.fastestSplit > limit.fastestSplit)) limit = l
            }
            return (
              <SortableIntervalCard
                key={id}
                id={id}
                iv={intervals[i]}
                idx={i}
                reps={u.count}
                readOnly={readOnly}
                open={units.length === 1 || (openIds.has(id) && !selectMode)}
                collapsible={units.length > 1}
                onToggleOpen={() => toggleOpen(id)}
                canRemove={units.length > 1}
                selectMode={selectMode}
                isSelected={selected.has(id)}
                onToggleSelect={() => toggleSelect(id)}
                setInt={(_, patch) => setInt(u, patch)}
                setBand={(_, band) => setBand(u, band)}
                setZoneCap={(_, zoneCap) => setZoneCap(u, zoneCap)}
                setWork={(_, patch) => setWork(u, patch)}
                setSplit={(_, split) => setSplit(u, split)}
                onReps={(n) => setReps(u, n)}
                onSeparate={() => separateUnit(u)}
                onDuplicate={() => duplicateUnit(u)}
                onRemove={() => removeUnit(u)}
                prediction={prediction}
                limit={limit}
                fit={fit}
                raceRate={raceRate}
                maxSplit={maxSplits?.[i] ?? null}
              />
            )
          })}
        </SortableContext>
      </DndContext>

      {!readOnly && !selectMode && (
        <div className="seg-controls">
          <button className="add-seg" type="button" onClick={addInt}>
            + Add interval
          </button>
          {units.length >= 2 && (
            <button className="select-btn" type="button" onClick={enterSelectMode}>
              Select
            </button>
          )}
        </div>
      )}
      {!readOnly && selectMode && (
        <div className="seg-controls">
          <button
            className="copy-selected-btn"
            type="button"
            onClick={copySelected}
            disabled={selected.size === 0}
          >
            {selected.size === 0
              ? 'Select intervals above'
              : `Duplicate ${selected.size} row${selected.size > 1 ? 's' : ''}`}
          </button>
          <button className="cancel-select-btn" type="button" onClick={exitSelectMode}>
            Cancel
          </button>
        </div>
      )}

      {!workout && <p className="error">{buildError}</p>}
      {workout && fit && prediction && (
        <div className="builder-summary">
          <div className="card-split">
            {formatSplit(prediction.avgSplitSeconds)}
            <span className="unit"> /500m</span>
          </div>
          <div className="card-meta">
            {formatDuration(prediction.totalWorkSeconds)} work
            {workoutRestSeconds(workout) > 0 && (
              <> · {formatDuration(prediction.totalWorkSeconds + workoutRestSeconds(workout))} with rests</>
            )}{' '}
            ·{' '}
            {prediction.totalMeters.toFixed(0)}m
          </div>
          <RedlineChart workout={workout} prediction={prediction} fit={fit} />
        </div>
      )}
      {!fit && <p className="error">Enter a 2K time in Profile to see target splits.</p>}
    </div>
  )
}

interface SortableIntervalCardProps {
  id: string
  iv: EditableInterval
  // The first interval of the row; a row of repeats covers `reps` from here.
  idx: number
  reps: number
  readOnly: boolean
  open: boolean
  // False when this is the only interval: nothing to gain from closing it.
  collapsible: boolean
  onToggleOpen: () => void
  canRemove: boolean
  selectMode: boolean
  isSelected: boolean
  onToggleSelect: () => void
  setInt: (i: number, patch: Partial<EditableInterval>) => void
  setBand: (i: number, band: Band | undefined) => void
  setZoneCap: (i: number, zoneCap: ZoneCap) => void
  setWork: (i: number, patch: Pick<EditableInterval, 'workValue'> & { workKind?: RepKind }) => void
  setSplit: (i: number, splitSeconds: number) => void
  onReps: (reps: number) => void
  onSeparate: () => void
  onDuplicate: () => void
  onRemove: () => void
  prediction: WorkoutPrediction | null
  // The hardest this interval can be rowed, if known.
  limit: IntervalLimit | null
  fit: FittedProfile | null
  raceRate: number | null
  // Fastest split still inside the zone for a UT2 / UT1 interval, else null.
  maxSplit: number | null
}

function SortableIntervalCard({
  id,
  iv,
  idx: i,
  reps,
  readOnly,
  open,
  collapsible,
  onToggleOpen,
  canRemove,
  selectMode,
  isSelected,
  onToggleSelect,
  setInt,
  setBand,
  setZoneCap,
  setWork,
  setSplit,
  onReps,
  onSeparate,
  onDuplicate,
  onRemove,
  prediction,
  limit,
  fit,
  raceRate,
  maxSplit,
}: SortableIntervalCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: readOnly || selectMode,
  })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : undefined,
  }
  const lastIdx = i + reps - 1
  // "3", or "3–7" for a row of repeats.
  const indexLabel = reps > 1 ? `${i + 1}–${lastIdx + 1}` : String(i + 1)
  const rowName = reps > 1 ? `intervals ${i + 1} to ${lastIdx + 1}` : `interval ${i + 1}`
  // Reserve used at the end of each rep. Identical reps can still differ in
  // split when Best effort runs short, so the splits are kept per rep too.
  const repUsed = prediction
    ? Array.from({ length: reps }, (_, k) => prediction.perIntervalRedlinePercent[i + k]).filter((v) => v != null)
    : []
  const repSplits = prediction
    ? Array.from({ length: reps }, (_, k) => prediction.perIntervalSplitsSeconds[i + k]).filter(
        (v) => v != null && isFinite(v) && v > 0,
      )
    : []
  const fastestRep = repSplits.length > 0 ? Math.min(...repSplits) : null
  const slowestRep = repSplits.length > 0 ? Math.max(...repSplits) : null
  const splitsVary = fastestRep !== null && slowestRep !== null && slowestRep - fastestRep >= 0.05
  // Opening one card closes another, which can move this one off screen:
  // bring it back into view. Not on first render.
  const nodeRef = useRef<HTMLDivElement | null>(null)
  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) nodeRef.current?.scrollIntoView({ block: 'nearest' })
    wasOpen.current = open
  }, [open])
  const setRefs = (el: HTMLDivElement | null) => {
    nodeRef.current = el
    setNodeRef(el)
  }
  const collapseButton = collapsible && !selectMode && (
    <button
      type="button"
      className="icon-btn seg-collapse"
      aria-label={`Collapse ${rowName}`}
      title="Collapse"
      aria-expanded={true}
      onClick={onToggleOpen}
    >
      ▴
    </button>
  )

  // Duplicate and delete, shown on open and compact cards alike while editing.
  const actionButtons = !readOnly && !selectMode && (
    <>
      <button
        type="button"
        className="icon-btn"
        aria-label={reps > 1 ? 'Duplicate these intervals' : 'Duplicate interval'}
        title={reps > 1 ? 'Duplicate these intervals' : 'Duplicate interval'}
        onClick={(e) => { e.stopPropagation(); onDuplicate() }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
      </button>
      <button
        type="button"
        className="icon-btn icon-btn-danger"
        aria-label={reps > 1 ? 'Remove these intervals' : 'Remove interval'}
        title={reps > 1 ? 'Remove these intervals' : 'Remove interval'}
        onClick={(e) => { e.stopPropagation(); onRemove() }}
        disabled={!canRemove}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="3 6 5 6 21 6" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          <path d="M10 11v6M14 11v6" />
          <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
        </svg>
      </button>
    </>
  )

  if (!open) {
    const split = prediction?.perIntervalSplitsSeconds[i]
    const hasSplit = split != null && isFinite(split) && split > 0
    const zone = fit && hasSplit ? trainingZoneOf(powerFromSplit(split), fit) : (iv.band ?? null)
    const work = iv.workKind === 'distance' ? `${iv.workValue}m` : iv.workValue
    const restNum = parseTime(iv.restValue)
    const rest = isFinite(restNum) && restNum > 0 ? ` · ${iv.restValue}r` : ''
    // A stroke rate set for the interval is part of what to row, so it shows without opening the row.
    const rateSet = intervalRate({ rate: parseRate(iv.rateValue) ?? undefined, notes: iv.notes })
    const rate = rateSet ? (rateSet.min === rateSet.max ? `sr${rateSet.min}` : `sr${rateSet.min}-${rateSet.max}`) : ''
    const used = prediction?.perIntervalRedlinePercent[lastIdx]
    const act = selectMode ? onToggleSelect : onToggleOpen
    return (
      <div
        ref={setRefs}
        style={style}
        className={`builder-seg is-compact${isDragging ? ' is-dragging' : ''}${isSelected ? ' is-selected' : ''}`}
      >
        <div
          className="seg-compact"
          role="button"
          tabIndex={0}
          aria-expanded={selectMode ? undefined : false}
          aria-label={selectMode ? `Select ${rowName}` : `Open ${rowName}`}
          onClick={act}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() }
          }}
        >
          {selectMode && (
            <input
              type="checkbox"
              className="seg-checkbox"
              checked={isSelected}
              onChange={onToggleSelect}
              onClick={(e) => e.stopPropagation()}
              aria-label={`Select ${rowName}`}
            />
          )}
          <span className="seg-index">{indexLabel}</span>
          {!readOnly && !selectMode && (
            <button
              type="button"
              className="drag-handle"
              aria-label="Reorder interval"
              title="Drag to reorder"
              onClick={(e) => e.stopPropagation()}
              {...attributes}
              {...listeners}
            >
              ⠿
            </button>
          )}
          {zone && <span className={`seg-compact-zone zone-text-${zone.toLowerCase()}`}>{zone}</span>}
          <span className="seg-compact-text">
            {reps > 1 && <span className="seg-compact-reps">{reps} × </span>}
            {work}
            {hasSplit && (splitsVary && fastestRep !== null && slowestRep !== null
              ? ` @ ${formatSplit(fastestRep)}–${formatSplit(slowestRep)}`
              : ` @ ${formatSplit(split)}`)}
            {rate && <> <span className="seg-compact-rate" title={`Stroke rate ${rate.slice(1)} strokes a minute`}>{rate}</span></>}
            {rest && <> <span className="seg-compact-rest">{rest.trim()}</span></>}
          </span>
          {actionButtons && <span className="seg-actions">{actionButtons}</span>}
          {!selectMode && <span className="seg-compact-chev" aria-hidden="true">▾</span>}
        </div>
        {used != null && (
          <div
            className="redline-bar seg-compact-bar"
            title={reps > 1
              ? `W′ used after each rep: ${repUsed.map((v) => `${Math.max(0, v).toFixed(0)}%`).join(', ')}`
              : `${Math.max(0, used).toFixed(0)}% of W′ used by the end of this interval`}
          >
            <div className="redline-bar-unused" style={{ left: `${Math.max(0, Math.min(100, used))}%` }} />
            {/* A mark where each earlier rep ended. */}
            {repUsed.slice(0, -1).map((v, k) => (
              <span key={k} className="redline-bar-rep" style={{ left: `${Math.max(0, Math.min(100, v))}%` }} />
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={setRefs}
      style={style}
      className={`builder-seg${isDragging ? ' is-dragging' : ''}${isSelected ? ' is-selected' : ''}`}
    >
      {!readOnly && (
        <div className="seg-toolbar">
          <div className="seg-toolbar-left">
            {selectMode && (
              <input
                type="checkbox"
                className="seg-checkbox"
                checked={isSelected}
                onChange={onToggleSelect}
                aria-label={`Select ${rowName}`}
              />
            )}
            <span className="seg-index">{indexLabel}</span>
            <button
              type="button"
              className="drag-handle"
              aria-label="Reorder interval"
              title="Drag to reorder"
              {...attributes}
              {...listeners}
            >
              ⠿
            </button>
          </div>
          <div className="seg-actions">
            {actionButtons}
            {collapseButton}
          </div>
        </div>
      )}
      {readOnly && (
        <div className="seg-toolbar">
          <div className="seg-toolbar-left">
            <span className="seg-index">{indexLabel}</span>
          </div>
          <div className="seg-actions">{collapseButton}</div>
        </div>
      )}
      {/* Looking at a workout, not editing it: the interval is set out as
          plain figures, so nothing on screen looks as if it can be typed in. */}
      {readOnly ? (
        <dl className="seg-facts">
          {reps > 1 && (
            <div>
              <dt>Reps</dt>
              <dd>{reps}</dd>
            </div>
          )}
          <div>
            <dt>Work</dt>
            <dd>{iv.workKind === 'distance' ? `${iv.workValue} m` : iv.workValue}</dd>
          </div>
          <div>
            <dt>Rest</dt>
            <dd>{parseTime(iv.restValue) > 0 ? iv.restValue : 'none'}</dd>
          </div>
          {(iv.rateValue ?? '').trim() !== '' && (
            <div>
              <dt>Rate</dt>
              <dd>{iv.rateValue}</dd>
            </div>
          )}
          <div>
            <dt>Target</dt>
            <dd>
              {iv.band ?? iv.zoneCap ?? (
                iv.cpPercent == null && iv.effortPercent == null && typeof iv.redlineTarget !== 'number'
                  ? 'Best effort'
                  : 'set split'
              )}
            </dd>
          </div>
          {(iv.notes ?? '').trim() !== '' && (
            <div className="seg-facts-notes">
              <dt>Notes</dt>
              <dd>{iv.notes}</dd>
            </div>
          )}
        </dl>
      ) : (<>
      <div className="seg-reps">
        {/* A bare number between two boxed buttons: a minus sign beside the
            figure read as "−1", and "1 ×" read as a close button. */}
        <span className="seg-reps-label" id={`seg-reps-${i}`}>Reps</span>
        <div className="seg-stepper" role="group" aria-labelledby={`seg-reps-${i}`}>
          <button type="button" className="seg-stepper-btn" aria-label="One rep fewer" title="One rep fewer" onClick={() => onReps(reps - 1)} disabled={reps <= 1}>−</button>
          <span className="seg-stepper-value" aria-live="polite">{reps}</span>
          <button type="button" className="seg-stepper-btn" aria-label="One rep more" title="One rep more" onClick={() => onReps(reps + 1)}>+</button>
        </div>
        {reps > 1 && (
          <>
            <span className="seg-reps-note">Changes below apply to all {reps} reps.</span>
            <button type="button" className="link-button" onClick={onSeparate}>Edit reps separately</button>
          </>
        )}
      </div>
      <div className="seg-row">
        <label className="seg-work">
          <span>Work</span>
          <CommitInput
            value={iv.workValue}
            isValid={(v) => readWork(v) !== null}
            onCommit={(v) => {
              const w = readWork(v)
              if (w) setWork(i, w)
            }}
            placeholder="m:ss or meters"
            title="A time (5:00) or a distance in meters (2000). The unit follows what you type."
            disabled={readOnly}
          />
          <select
            value={iv.workKind}
            onChange={(e) => {
              // Switching unit keeps the interval the same length: the value
              // is converted at the current target split, not reset.
              const workKind = e.target.value as RepKind
              const split = prediction?.perIntervalSplitsSeconds[i]
              const now = parseValue(iv.workKind, iv.workValue)
              const known = split != null && isFinite(split) && split > 0 && isFinite(now) && now > 0
              const workValue =
                workKind === 'distance'
                  ? known ? String(Math.max(100, Math.round((500 * now) / split / 5) * 5)) : '2000'
                  : known ? formatDuration((now * split) / 500) : '5:00'
              setWork(i, { workKind, workValue })
            }}
            disabled={readOnly}
          >
            <option value="distance">meters</option>
            <option value="duration">time</option>
          </select>
        </label>
        {(() => {
          const restNum = parseTime(iv.restValue)
          const restIsZero = isFinite(restNum) && restNum === 0
          return (
            <label className={`seg-rest${restIsZero ? ' is-zero' : ''}`}>
              <span>Rest</span>
              <CommitInput
                value={iv.restValue}
                isValid={(v) => {
                  const n = parseTime(v)
                  return isFinite(n) && n >= 0
                }}
                emptyValue="0:00"
                onCommit={(v) => setInt(i, { restValue: v })}
                placeholder="m:ss"
                disabled={readOnly}
              />
            </label>
          )
        })()}
      </div>
      <label className="seg-notes">
        <span>Rate</span>
        <input
          type="text"
          className={`seg-rate-input${
            (iv.rateValue ?? '').trim() !== '' && !parseRate(iv.rateValue) ? ' is-invalid' : ''
          }`}
          inputMode="numeric"
          value={iv.rateValue ?? ''}
          onChange={(e) => setInt(i, { rateValue: e.target.value })}
          placeholder="e.g. 20"
          title="Stroke rate target, e.g. 20 or 18-20. Does not change the target split."
          aria-label={`Stroke rate for interval ${i + 1}`}
          disabled={readOnly}
        />
        <span>Notes</span>
        <input
          type="text"
          value={iv.notes ?? ''}
          onChange={(e) => setInt(i, { notes: e.target.value })}
          disabled={readOnly}
        />
      </label>
      {(() => {
        // "Best effort" is the absence of any target: the app works out the
        // fastest splits the whole workout allows. Every other state is a
        // pace, and the zone pill that lights up is the zone the split lands
        // in, however it was set (pill, dragged or typed).
        const bestActive =
          !iv.band && !iv.zoneCap && iv.cpPercent == null && iv.effortPercent == null && typeof iv.redlineTarget !== 'number'
        const predictedSplit = prediction?.perIntervalSplitsSeconds[i]
        const landed: TrainingZone | null =
          fit && predictedSplit != null
            ? trainingZoneOf(powerFromSplit(predictedSplit), fit)
            : (iv.band ?? iv.zoneCap ?? null)
        const pick = (z: TrainingZone) => {
          if (z === 'UT2' || z === 'UT1' || z === 'AT') setBand(i, z)
          else setZoneCap(i, z)
        }
        // A TR / AN interval that cannot reach its zone target is being paced
        // by Best effort: that pill is outlined, the mirror of how Best effort
        // outlines the zone it lands in.
        const eased = zoneCapEased(iv.zoneCap, predictedSplit, fit)
        return (
          <div className="seg-bands" role="group" aria-label="Pace target">
            <span className="seg-bands-label">Target</span>
            {TRAINING_ZONES.map((z) => {
              const here = landed === z
              return (
                <button
                  key={z}
                  type="button"
                  className={`band-pill zone-pill-${z.toLowerCase()}${
                    here ? (bestActive ? ' is-landed' : ' is-active') : ''
                  }`}
                  onClick={() => pick(z)}
                  title={zoneDescription(z)}
                  disabled={readOnly}
                  aria-pressed={here && !bestActive}
                >
                  {z}
                </button>
              )
            })}
            <button
              type="button"
              className={`band-pill${bestActive ? ' is-active' : eased ? ' is-landed' : ''}`}
              onClick={() => setBand(i, undefined)}
              title={
                eased
                  ? `This interval is too long to hold the ${iv.zoneCap} target, so it is paced as Best effort: the fastest this whole workout allows, up to its max.`
                  : 'Best effort: the app works out the fastest splits this whole workout allows, up to its max. The zone it lands in is outlined.'
              }
              disabled={readOnly}
              aria-pressed={bestActive}
            >
              Best effort
            </button>
          </div>
        )
      })()}
      </>)}
      {prediction && prediction.perIntervalSplitsSeconds[i] != null && (() => {
        const split = prediction.perIntervalSplitsSeconds[i]
        const workVal = parseValue(iv.workKind, iv.workValue)
        if (!isFinite(workVal) || workVal <= 0) return null
        const repDetail =
          iv.workKind === 'distance'
            ? `interval ${formatDuration((workVal * split) / 500)}`
            : `interval ≈ ${((500 * workVal) / split).toFixed(0)}m`
        const redline = prediction.perIntervalRedlinePercent[lastIdx]
        // Long enough for cardiac drift to matter (20 minutes of work).
        const longPiece =
          (iv.workKind === 'distance' ? (workVal * split) / 500 : workVal) >= 20 * 60
        // The zone the split lands in, however the split was set.
        const targetSuffix = fit ? ` @ ${trainingZoneOf(powerFromSplit(split), fit)}` : iv.band ? ` @ ${iv.band}` : ''
        const rateParsed = intervalRate({ rate: parseRate(iv.rateValue) ?? undefined, notes: iv.notes })
        const rateLabel = rateParsed
          ? rateParsed.min === rateParsed.max
            ? ` · sr${rateParsed.min}`
            : ` · sr${rateParsed.min}-${rateParsed.max}`
          : ''
        // A prescribed rate that makes every stroke much heavier than the 2K
        // race stroke gets a note (see strokeRate.ts). No rate is suggested.
        const watts = powerFromSplit(split)
        const load =
          fit && raceRate && rateParsed ? strokeLoad(watts, rateParsed.max, fit.p2kWatts, raceRate) : null
        // Beyond heavy: more force than one all-out stroke has, even at full
        // reach on the heaviest drag (the teaching model in strokeMechanics.ts,
        // with the ceiling scaled from the profile's peak power).
        const best =
          fit && rateParsed
            ? bestCaseForce(
                watts,
                rateParsed.max,
                limitsFromPeakPower(fit.cpWatts + fit.wPrimeMortonJoules / fit.kSeconds),
              )
            : null
        const beyond = best !== null && best.needed > best.available
        return (
          <div className="seg-target">
            <div className="seg-target-row">
              <div>
                target{' '}
                <span className="seg-split-hi">
                  {readOnly ? (
                    formatSplit(split)
                  ) : (
                    <SplitInput
                      split={split}
                      label={`Target split for interval ${i + 1}`}
                      onCommit={(v) => setSplit(i, v)}
                    />
                  )}
                  <span className="seg-split-unit">/500m</span>
                </span>
                {targetSuffix}
                {maxSplit !== null && (
                  <span
                    title={
                      iv.band === 'UT2'
                        ? 'Fastest split still in UT2: your first lactate threshold (LT1)'
                        : 'Fastest split still in UT1: your second lactate threshold (LT2)'
                    }
                  >
                    {' '}· <Term term="Max">max</Term> {formatSplit(maxSplit)}
                  </span>
                )}
                {' '}· {repDetail}{rateLabel}
              </div>
            </div>
            {fit && (
              <PaceBar
                split={split}
                fit={fit}
                fastestSplit={limit?.fastestSplit}
                onChange={readOnly ? undefined : (v) => setSplit(i, v)}
              />
            )}
            {(() => {
              if (!iv.zoneCap || !fit || !zoneCapEased(iv.zoneCap, split, fit)) return null
              const zone = trainingZoneOf(powerFromSplit(split), fit)
              const target = formatSplit(splitFromPower(zonePillPower(iv.zoneCap, fit)))
              return (
                <div className="seg-per-stroke seg-eased">
                  {zone === iv.zoneCap
                    ? `Limited by Best effort: too long to hold the ${iv.zoneCap} target of ${target}, so this is the fastest the workout allows.`
                    : `Too long for ${iv.zoneCap}: the fastest the workout allows is in ${zone}. Shorten the interval, add rest, or pick ${zone}.`}
                </div>
              )
            })()}
            {splitsVary && fastestRep !== null && slowestRep !== null && (
              <div className="seg-per-stroke">
                The reps are not all the same split: from {formatSplit(fastestRep)} to {formatSplit(slowestRep)}.
                The target above is rep 1.
              </div>
            )}
            {redline != null && (
              <RedlineIndicator
                pct={redline}
                split={prediction.perIntervalSplitsSeconds[lastIdx]}
                fit={fit}
                hint={reps > 1 ? 'W′ used by the end of the last rep' : undefined}
              />
            )}
            {reps > 1 && repUsed.length === reps && (
              <div className="seg-per-stroke">
                after each rep: {repUsed.map((v) => `${Math.max(0, v).toFixed(0)}%`).join(' · ')}
              </div>
            )}

            {maxSplit !== null && longPiece && (
              <div className="seg-per-stroke">
                Effort rises during long rows even at a steady split. If it gets harder to
                talk late in the piece, ease toward the target.
              </div>
            )}
            {beyond && best && rateParsed ? (
              <div
                className="seg-per-stroke seg-eased"
                title={`Needs an average of ${Math.round(best.needed)} N through a ${STROKE_RANGE.length.max} cm drive. The most one all-out stroke can average at that handle speed is about ${Math.round(best.available)} N, on the heaviest drag. A rough check scaled from your peak power, not a measurement.`}
              >
                <Term term="Heavy stroke" />: rate {rateParsed.max} at this split asks for more than one stroke can give, even at full
                reach. Raise the rate or slow the split.
              </div>
            ) : load !== null && rateParsed && load > HEAVY_STROKE_RATIO && (
              <div className="seg-per-stroke seg-eased">
                <Term term="Heavy stroke" />: at rate {rateParsed.max} each stroke must do {Math.round(load * 100)}% of the work of your 2K
                race stroke (rate {raceRate}).
              </div>
            )}
          </div>
        )
      })()}
    </div>
  )
}

// True when a TR / AN interval is slower than its zone target, i.e. Best
// effort, not the zone, is setting the pace. A twentieth of a second per
// 500 m of slack keeps solver noise from tripping it.
function zoneCapEased(
  zoneCap: ZoneCap | undefined,
  split: number | undefined,
  fit: FittedProfile | null,
): boolean {
  if (!zoneCap || !fit || split == null || !isFinite(split)) return false
  return split > splitFromPower(zonePillPower(zoneCap, fit)) + 0.05
}

// Text field that applies its value on Enter or on leaving the field, not on
// every keystroke: typing 1205 would otherwise pass through 1 m, 12 m and
// 120 m, redrawing the whole card each time. Escape, or leaving an invalid
// value, puts the last good value back.
function CommitInput({
  value,
  onCommit,
  isValid,
  emptyValue,
  ...rest
}: {
  value: string
  onCommit: (value: string) => void
  isValid: (value: string) => boolean
  // What an emptied field becomes. Without it, empty restores the old value.
  emptyValue?: string
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'>) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = draft.trim() === '' && emptyValue !== undefined ? emptyValue : draft.trim()
    if (v !== value && isValid(v)) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      {...rest}
      type="text"
      className={draft !== null && draft.trim() !== '' && !isValid(draft.trim()) ? 'is-invalid' : undefined}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        else if (e.key === 'Escape') setDraft(null)
      }}
    />
  )
}

// Editable split. Shows the predicted pace; typing a new one and leaving the
// field (or pressing Enter) pins the interval to it.
function SplitInput({
  split,
  label,
  onCommit,
}: {
  split: number
  label: string
  onCommit: (splitSeconds: number) => void
}) {
  const shown = formatSplit(split)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const v = parseTime(draft)
    // 1:00–10:00 /500m covers every plausible erg pace; anything else is a typo.
    if (isFinite(v) && v >= 60 && v <= 600 && draft.trim() !== shown) onCommit(v)
    setDraft(null)
  }
  return (
    <input
      className="seg-split-input"
      type="text"
      inputMode="decimal"
      aria-label={label}
      title="Type a split to pin this interval"
      value={draft ?? shown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

// Redline at the end of an interval: 0% = reserve untouched, 100% = empty.
// Turns red when it passes the workout max (or 100%, which is unachievable).
// Reserve at the end of an interval: a thin, read-only bar on its own row.
// It is derived from the split and cannot be dragged: letting both bars be
// set made the editor harder to follow than it was worth. Scale (Fresh on the left, exhaustion on the right)
// and same gradient, with the share of W' used as the caption. How long the
// split could still be held is in the tooltip only: shown on the card, "80 s
// left" was too easily read as time left in the workout.
function RedlineIndicator({
  pct,
  split,
  fit,
  hint = 'W′ used by the end of this interval',
}: {
  pct: number
  split: number
  fit: FittedProfile | null
  hint?: string
}) {
  const shown = Math.max(0, pct)
  // Only a split that cannot be held is flagged. Going past the Best effort
  // setting with a pace the rower chose is their decision, not an error.
  const impossible = shown > 100.5
  const over = impossible
  const left = fit ? timeLeftAtSplit(shown, split, fit) : null
  const hold =
    !left || impossible
      ? ''
      : left.kind === 'sustainable'
        ? ' This split is at or below LT2, so it does not drain the reserve.'
        : left.kind === 'empty'
          ? ' Nothing is left: this split could not be held any longer.'
          : ` From here this split could be held for ${formatTimeLeft(left).replace(' left', ' more')}.`
  const title = impossible
    ? `${shown.toFixed(0)}% of W′ used at the end of this interval: past exhaustion, not achievable.`
    : `${shown.toFixed(0)}% of W′ (your reserve above LT2) is used at the end of this interval. ` +
      'The bar runs from fresh to exhaustion.' +
      hold
  return (
    <div className={`redline-indicator${over ? ' is-over' : ''}`} title={title} aria-label={title}>
      <div className="bar-caption">
        <span><Term term="Reserve used" /></span>
        <span className="bar-caption-hint">{hint}</span>
      </div>
      <div className="redline-bar">
        <div className="redline-bar-unused" style={{ left: `${Math.min(100, shown)}%` }} />
      </div>
      <div className="redline-ends" aria-hidden="true">
        <span>Fresh</span>
        <span className="redline-caption">
          {over ? '⚠ ' : ''}
          {impossible ? 'not achievable' : `${shown.toFixed(0)}% of W′ used`}
        </span>
        <span>Exhaustion</span>
      </div>
    </div>
  )
}

function zoneDescription(z: TrainingZone): string {
  switch (z) {
    case 'UT2':
      return 'UT2: below LT1. Sets the UT2 target from Training zones on the Profile tab.'
    case 'UT1':
      return 'UT1: between LT1 and LT2. Sets the UT1 target from Training zones on the Profile tab.'
    case 'AT':
      return 'AT: at LT2, where the reserve neither drains nor refills.'
    case 'TR':
      return 'TR: above LT2, up to 2K pace. Aims for the middle of the zone, eased to Best effort if the interval is too long to hold it. Drag the pace bar to set your own.'
    case 'AN':
      return 'AN: 2K pace and faster. Aims for 2K pace, eased to Best effort if the interval is too long to hold it. Drag the pace bar or type a split to go faster.'
  }
}

