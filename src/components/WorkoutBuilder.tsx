import { useMemo, useState } from 'react'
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
import { bandMaxPower, powerFromSplit, splitFromPower, type FittedProfile } from '../model/pacing'
import { pinFromPower, predictForFit } from '../model/wprime'
import type { Band, Workout, WorkoutInterval, WorkoutPrediction } from '../model/workouts'
import { BANDS, intervalRate, parseRate } from '../model/workouts'
import { RedlineChart } from './RedlineChart'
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
  // ("r22-24") is still picked up when the Rate field is empty.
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

function parseValue(kind: RepKind, raw: string): number {
  if (kind === 'distance') {
    const n = Number(raw)
    return isFinite(n) && n > 0 ? n : NaN
  }
  return parseTime(raw)
}

export const DEFAULT_MAX_REDLINE = 100

export function normalizeMaxRedline(v: unknown): number {
  return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : DEFAULT_MAX_REDLINE
}

// Strip every pace target, leaving an "Auto" interval.
function clearTargets(iv: EditableInterval): EditableInterval {
  const next = { ...iv }
  delete next.band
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
    if (iv.band) e.band = iv.band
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
    if (s.band) iv.band = s.band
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
  const w: Workout = { id: 'custom', name: name || 'Custom workout', intervals: built }
  if (max < 100) w.maxRedline = max
  return w
}

// ── WorkoutBuilder ────────────────────────────────────────────────────────────

export interface WorkoutBuilderProps {
  fit: FittedProfile | null
  name: string
  intervals: EditableInterval[]
  maxRedline?: number
  onChange: (patch: { name?: string; intervals?: EditableInterval[]; maxRedline?: number }) => void
  readOnly?: boolean
}

export function WorkoutBuilder({
  fit,
  name,
  intervals,
  maxRedline: maxRedlineProp,
  onChange,
  readOnly = false,
}: WorkoutBuilderProps) {
  const maxRedline = normalizeMaxRedline(maxRedlineProp)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const enterSelectMode = () => setSelectMode(true)
  const exitSelectMode = () => { setSelectMode(false); setSelected(new Set()) }
  const toggleSelect = (id: string) =>
    setSelected(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })

  const copySelected = () => {
    if (selected.size === 0) return
    const entries = intervals
      .map((iv, i) => ({ iv, i, id: iv.id ?? `idx-${i}` }))
      .filter(({ id }) => selected.has(id))
    if (entries.length === 0) return
    const lastIdx = entries[entries.length - 1].i
    const copies = entries.map(({ iv }) => ({ ...iv, id: newIntervalId() }))
    const next = intervals.slice()
    next.splice(lastIdx + 1, 0, ...copies)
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

  const setInt = (i: number, patch: Partial<EditableInterval>) => {
    onChange({ intervals: intervals.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) })
  }
  const replaceInt = (i: number, fn: (s: EditableInterval) => EditableInterval) => {
    onChange({ intervals: intervals.map((s, idx) => (idx === i ? fn(s) : s)) })
  }
  // The four targets are mutually exclusive; setting one clears the rest.
  const setRedlineTarget = (i: number, pct: number) =>
    replaceInt(i, (s) => ({ ...clearTargets(s), redlineTarget: pct }))
  // band === undefined is "Auto": no target, the solver picks the pace.
  const setBand = (i: number, band: Band | undefined) =>
    replaceInt(i, (s) => (band ? { ...clearTargets(s), band } : clearTargets(s)))
  // Toggle the "Anaerobic" pill. Starts the slider where the interval already
  // is, so switching it on doesn't move the pace until the user drags.
  const setAnaerobic = (i: number, on: boolean) => {
    if (!on) {
      setBand(i, undefined)
      return
    }
    const current = prediction?.perIntervalRedlinePercent[i]
    let share = 50
    if (current != null && maxRedline > 0) {
      const s = Math.round((current / maxRedline) * 100)
      if (s >= 1) share = Math.min(100, s)
    }
    setRedlineTarget(i, share)
  }
  // Pin an interval to a typed split. The split is converted to a profile-
  // relative target on the spot; the absolute pace is never stored.
  const setSplit = (i: number, splitSeconds: number) => {
    if (!workout || !fit) return
    const pin = pinFromPower(workout.intervals[i], powerFromSplit(splitSeconds), fit)
    replaceInt(i, (s) => ({ ...clearTargets(s), ...pin }))
  }
  // Auto and Anaerobic intervals are the only ones the workout max steers.
  const maxIsLive = intervals.some(
    (iv) => !iv.band && iv.cpPercent == null && iv.effortPercent == null,
  )
  const addInt = () => {
    const template = intervals.length > 0
      ? { ...intervals[intervals.length - 1], id: newIntervalId() }
      : emptyInterval()
    onChange({ intervals: [...intervals, template] })
  }
  const duplicateInt = (i: number) => {
    const source = intervals[i]
    if (!source) return
    const copy = { ...source, id: newIntervalId() }
    const next = intervals.slice()
    next.splice(i + 1, 0, copy)
    onChange({ intervals: next })
  }
  const removeInt = (i: number) => {
    if (intervals.length === 1) return
    onChange({ intervals: intervals.filter((_, idx) => idx !== i) })
  }
  const reorderInt = (activeId: string, overId: string) => {
    const from = intervals.findIndex((iv) => iv.id === activeId)
    const to = intervals.findIndex((iv) => iv.id === overId)
    if (from < 0 || to < 0 || from === to) return
    const next = intervals.slice()
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    onChange({ intervals: next })
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      reorderInt(String(active.id), String(over.id))
    }
  }

  const sortableIds = useMemo(
    () => intervals.map((iv, idx) => iv.id ?? `idx-${idx}`),
    [intervals],
  )

  return (
    <div className={`builder${readOnly ? ' is-readonly' : ''}`}>
      {!readOnly && (
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
        </label>
      )}

      {!readOnly ? (
        <div className="redline-max">
          <label className="field">
            <span>
              Max Redline: <code>{maxRedline.toFixed(0)}%</code>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={maxRedline}
              onChange={(e) => onChange({ maxRedline: Number(e.target.value) })}
            />
          </label>
          <p className="hint">
            Redline is how much of your above-threshold reserve is used: 0% is
            untouched, 100% is the end of an all-out race.{' '}
            {maxIsLive
              ? 'Auto intervals are paced so the workout peaks at this level.'
              : 'Every interval here has a fixed pace, so this only flags overshoot.'}
          </p>
        </div>
      ) : (
        maxRedline < 100 && (
          <p className="hint redline-max-readonly">
            Max Redline <code>{maxRedline.toFixed(0)}%</code>
          </p>
        )
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          {intervals.map((iv, i) => {
            const id = iv.id ?? `idx-${i}`
            return (
              <SortableIntervalCard
                key={id}
                id={id}
                iv={iv}
                idx={i}
                readOnly={readOnly}
                canRemove={intervals.length > 1}
                selectMode={selectMode}
                isSelected={selected.has(id)}
                onToggleSelect={() => toggleSelect(id)}
                setInt={setInt}
                setBand={setBand}
                setRedlineTarget={setRedlineTarget}
                setAnaerobic={setAnaerobic}
                setSplit={setSplit}
                maxRedline={maxRedline}
                onDuplicate={() => duplicateInt(i)}
                onRemove={() => removeInt(i)}
                prediction={prediction}
                maxSplit={(() => {
                  const w = iv.band && fit ? bandMaxPower(iv.band, fit) : null
                  return w === null ? null : splitFromPower(w)
                })()}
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
          {intervals.length >= 2 && (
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
              : `Duplicate ${selected.size} interval${selected.size > 1 ? 's' : ''}`}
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
            {formatDuration(prediction.totalWorkSeconds)} work ·{' '}
            {prediction.totalMeters.toFixed(0)}m
          </div>
          <RedlineChart prediction={prediction} maxRedline={maxRedline} />
        </div>
      )}
      {!fit && <p className="error">Enter a 2K time in Profile to see predictions.</p>}
    </div>
  )
}

interface SortableIntervalCardProps {
  id: string
  iv: EditableInterval
  idx: number
  readOnly: boolean
  canRemove: boolean
  selectMode: boolean
  isSelected: boolean
  onToggleSelect: () => void
  setInt: (i: number, patch: Partial<EditableInterval>) => void
  setBand: (i: number, band: Band | undefined) => void
  setRedlineTarget: (i: number, pct: number) => void
  setAnaerobic: (i: number, on: boolean) => void
  setSplit: (i: number, splitSeconds: number) => void
  maxRedline: number
  onDuplicate: () => void
  onRemove: () => void
  prediction: WorkoutPrediction | null
  // Fastest split still inside the zone for a UT2 / UT1 interval, else null.
  maxSplit: number | null
}

function SortableIntervalCard({
  id,
  iv,
  idx: i,
  readOnly,
  canRemove,
  selectMode,
  isSelected,
  onToggleSelect,
  setInt,
  setBand,
  setRedlineTarget,
  setAnaerobic,
  setSplit,
  maxRedline,
  onDuplicate,
  onRemove,
  prediction,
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

  return (
    <div
      ref={setNodeRef}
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
                aria-label={`Select interval ${i + 1}`}
              />
            )}
            <span className="seg-index">{i + 1}</span>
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
            <button
              type="button"
              className="icon-btn"
              aria-label="Duplicate interval"
              title="Duplicate interval"
              onClick={onDuplicate}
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
              aria-label="Remove interval"
              title="Remove interval"
              onClick={onRemove}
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
          </div>
        </div>
      )}
      <div className="seg-row">
        <label className="seg-work">
          <span>Work</span>
          <input
            type="text"
            value={iv.workValue}
            onChange={(e) => setInt(i, { workValue: e.target.value })}
            placeholder={iv.workKind === 'distance' ? 'meters' : 'm:ss'}
            disabled={readOnly}
          />
          <select
            value={iv.workKind}
            onChange={(e) =>
              setInt(i, {
                workKind: e.target.value as RepKind,
                workValue: e.target.value === 'distance' ? '2000' : '5:00',
              })
            }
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
              <input
                type="text"
                value={iv.restValue}
                onChange={(e) => setInt(i, { restValue: e.target.value })}
                onBlur={(e) => {
                  if (e.target.value.trim() === '') setInt(i, { restValue: '0:00' })
                }}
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
          title="Stroke rate target, e.g. 20 or 18-20. Does not change the predicted split."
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
        const splitActive = !iv.band && (iv.cpPercent != null || iv.effortPercent != null)
        const anaerobicActive = !iv.band && !splitActive && typeof iv.redlineTarget === 'number'
        const autoActive = !iv.band && !splitActive && !anaerobicActive
        const predictedSplit = prediction?.perIntervalSplitsSeconds[i]
        return (
          <div className="seg-bands" role="group" aria-label="Pace target">
            <span className="seg-bands-label">Target</span>
            {BANDS.map((b) => {
              const active = iv.band === b
              return (
                <button
                  key={b}
                  type="button"
                  className={`band-pill${active ? ' is-active' : ''}`}
                  onClick={() => setBand(i, iv.band === b ? undefined : b)}
                  title={bandDescription(b)}
                  disabled={readOnly}
                >
                  {b}
                </button>
              )
            })}
            <button
              type="button"
              className={`band-pill${anaerobicActive ? ' is-active' : ''}`}
              onClick={() => setAnaerobic(i, !anaerobicActive)}
              title="Anaerobic — set how far toward the workout's max Redline this interval takes you"
              disabled={readOnly}
            >
              Anaerobic
            </button>
            <button
              type="button"
              className={`band-pill${splitActive ? ' is-active' : ''}`}
              onClick={() => {
                if (splitActive) setBand(i, undefined)
                else if (predictedSplit != null) setSplit(i, predictedSplit)
              }}
              title="Split — hold the pace you type. Saved relative to your profile, so it rescales for other rowers."
              disabled={readOnly || (!splitActive && predictedSplit == null)}
            >
              Split
            </button>
            <button
              type="button"
              className={`band-pill${autoActive ? ' is-active' : ''}`}
              onClick={() => setBand(i, undefined)}
              title="Auto — the app picks the pace so the workout peaks at its max Redline"
              disabled={readOnly}
            >
              Auto
            </button>
          </div>
        )
      })()}
      {!readOnly &&
        !iv.band &&
        iv.cpPercent == null &&
        iv.effortPercent == null &&
        typeof iv.redlineTarget === 'number' && (
          <RedlineSlider
            share={iv.redlineTarget}
            maxRedline={maxRedline}
            actualRedline={prediction?.perIntervalRedlinePercent[i]}
            onChange={(v) => setRedlineTarget(i, v)}
          />
        )}
      {prediction && prediction.perIntervalSplitsSeconds[i] != null && (() => {
        const split = prediction.perIntervalSplitsSeconds[i]
        const workVal = parseValue(iv.workKind, iv.workValue)
        if (!isFinite(workVal) || workVal <= 0) return null
        const repDetail =
          iv.workKind === 'distance'
            ? `interval ${formatDuration((workVal * split) / 500)}`
            : `interval ≈ ${((500 * workVal) / split).toFixed(0)}m`
        const redline = prediction.perIntervalRedlinePercent[i]
        // Long enough for cardiac drift to matter (20 minutes of work).
        const longPiece =
          (iv.workKind === 'distance' ? (workVal * split) / 500 : workVal) >= 20 * 60
        const targetSuffix = iv.band
          ? ` @ ${iv.band}`
          : iv.cpPercent != null
            ? ` @ ${iv.cpPercent.toFixed(0)}% of CP`
            : iv.effortPercent != null
              ? ` @ ${iv.effortPercent.toFixed(0)}% effort`
              : ''
        const rateParsed = intervalRate({ rate: parseRate(iv.rateValue) ?? undefined, notes: iv.notes })
        const rateLabel = rateParsed
          ? rateParsed.min === rateParsed.max
            ? ` · r${rateParsed.min}`
            : ` · r${rateParsed.min}-${rateParsed.max}`
          : ''
        // Split and rate together fix what each stroke has to deliver. The
        // higher rate gives the smaller per-stroke figure.
        const perStroke = rateParsed
          ? (() => {
              const watts = powerFromSplit(split)
              const mps = 500 / split
              const fmt = (lo: number, hi: number, digits: number) =>
                Math.abs(hi - lo) < 10 ** -digits / 2
                  ? lo.toFixed(digits)
                  : `${lo.toFixed(digits)}–${hi.toFixed(digits)}`
              return {
                joules: fmt((watts * 60) / rateParsed.max, (watts * 60) / rateParsed.min, 0),
                meters: fmt((mps * 60) / rateParsed.max, (mps * 60) / rateParsed.min, 1),
              }
            })()
          : null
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
                    {' '}· max {formatSplit(maxSplit)}
                  </span>
                )}
                {' '}· {repDetail}{rateLabel}
              </div>
              {redline != null && <RedlineIndicator pct={redline} maxRedline={maxRedline} />}
            </div>
            {maxSplit !== null && longPiece && (
              <div className="seg-per-stroke">
                Effort rises during long rows even at a steady split. If it gets harder to
                talk late in the piece, ease toward the target.
              </div>
            )}
            {perStroke && (
              <div
                className="seg-per-stroke"
                title="What each stroke must deliver to hold this split at this rate"
              >
                per stroke: {perStroke.joules} J · {perStroke.meters} m
              </div>
            )}
          </div>
        )
      })()}
    </div>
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
function RedlineIndicator({ pct, maxRedline }: { pct: number; maxRedline: number }) {
  const shown = Math.max(0, pct)
  const over = shown > maxRedline + 0.5
  const title = over
    ? shown > 100.5
      ? `Redline ${shown.toFixed(0)}% at end of interval — past empty, not achievable`
      : `Redline ${shown.toFixed(0)}% at end of interval — above the workout max of ${maxRedline.toFixed(0)}%`
    : `Redline ${shown.toFixed(0)}% at end of interval`
  return (
    <div className={`redline-indicator${over ? ' is-over' : ''}`} title={title} aria-label={title}>
      <span className="redline-caption">{over ? '⚠ ' : ''}Redline</span>
      <div className="redline-bar">
        <div className="redline-fill" style={{ width: `${Math.min(100, shown)}%` }} />
        <div className="redline-text">{shown.toFixed(0)}%</div>
      </div>
    </div>
  )
}

function bandDescription(b: Band): string {
  switch (b) {
    case 'UT2':
      return 'Utilisation 2 — deep aerobic. Anchor is set under Training zones on the Profile tab.'
    case 'UT1':
      return 'Utilisation 1 — top aerobic. Anchor is set under Training zones on the Profile tab.'
    case 'AT':
      return 'Threshold. At your threshold power by default, where Redline neither rises nor falls.'
  }
}

// Slider for the "Anaerobic" pill. The value is the Redline to reach by the
// end of this interval, as a share of the workout max: 0 = finish with the
// reserve full again, 100 = this interval takes you to the max.
function RedlineSlider({
  share,
  maxRedline,
  actualRedline,
  onChange,
}: {
  share: number
  maxRedline: number
  actualRedline: number | undefined
  onChange: (share: number) => void
}) {
  const wanted = (Math.max(0, Math.min(100, share)) / 100) * maxRedline
  return (
    <div className="anaerobic-slider">
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={share}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Redline at the end of this interval, as a percent of the workout max"
      />
      <div className="anaerobic-slider-ticks" aria-hidden="true">
        {Array.from({ length: 11 }).map((_, k) => (
          <span key={k} />
        ))}
      </div>
      <div className="anaerobic-slider-ends">
        <span>0</span>
        <span>
          {share.toFixed(0)}% of max → Redline {wanted.toFixed(0)}%
        </span>
        <span>Max</span>
      </div>
      {actualRedline != null && Math.abs(wanted - actualRedline) > 1 && (
        <p className="lock-panel-warning">
          ⚠ can’t be reached from where the earlier intervals leave you — this
          interval will end at Redline {Math.round(Math.max(0, actualRedline))}%.
        </p>
      )}
    </div>
  )
}
