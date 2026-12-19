import { useEffect, useMemo, useRef, useState } from 'react'
import { intervalZones, zoneMaxSplits, type FittedProfile } from '../model/pacing'
import {
  WorkoutBuilder,
  buildWorkoutFromIntervals,
  emptyInterval,
  ensureIntervalIds,
  normalizeMaxRedline,
  type EditableInterval,
} from './WorkoutBuilder'
import { PM5Controls } from './PM5Controls'
import { predictForFit } from '../model/wprime'
import type { PM5State } from '../lib/pm5State'
import type { Concept2State } from '../lib/concept2State'

export type WorkoutViewMode = 'create' | 'edit' | 'view-saved' | 'view-preset'
type SubTab = 'builder' | 'pm5'

export interface WorkoutViewProps {
  mode: WorkoutViewMode
  fit: FittedProfile | null
  /** The rower's 2K race stroke rate, for the heavy-stroke note. Null = no note. */
  raceRate?: number | null
  pm5: PM5State
  concept2: Concept2State
  initialName?: string
  initialIntervals?: EditableInterval[]
  initialMaxRedline?: number
  onSave?: (name: string, intervals: EditableInterval[], maxRedline: number) => void
  onDelete?: () => void
  onEdit?: () => void
  onCopy?: () => void
  onClose: () => void
  /** Lets the app ask before the browser's Back button closes the view. The
   *  function returns true when it has stopped the close to ask about unsaved
   *  changes. */
  registerLeaveGuard?: (guard: (() => boolean) | null) => void
}

function titleFor(mode: WorkoutViewMode, name: string): string {
  switch (mode) {
    case 'create': return 'Create workout'
    case 'edit': return 'Edit workout'
    case 'view-saved':
    case 'view-preset':
      return name
  }
}

export function WorkoutView({
  mode,
  fit,
  raceRate = null,
  pm5,
  concept2,
  initialName,
  initialIntervals,
  initialMaxRedline,
  onSave,
  onDelete,
  onEdit,
  onCopy,
  onClose,
  registerLeaveGuard,
}: WorkoutViewProps) {
  const [name, setName] = useState(initialName ?? 'New workout')
  const [intervals, setIntervals] = useState<EditableInterval[]>(() => {
    const src = initialIntervals && initialIntervals.length > 0 ? initialIntervals : [emptyInterval()]
    return ensureIntervalIds(src)
  })
  const [maxRedline, setMaxRedline] = useState(() => normalizeMaxRedline(initialMaxRedline))
  const [subTab, setSubTab] = useState<SubTab>('builder')

  const workout = useMemo(
    () => buildWorkoutFromIntervals(name, intervals, maxRedline),
    [name, intervals, maxRedline],
  )
  const prediction = useMemo(() => {
    if (!workout || !fit) return null
    return predictForFit(workout, fit)
  }, [workout, fit])

  const maxSplits = useMemo(
    () => (prediction && fit ? zoneMaxSplits(prediction.perIntervalSplitsSeconds, fit) : undefined),
    [prediction, fit],
  )
  const zones = useMemo(
    () => (prediction && fit ? intervalZones(prediction.perIntervalSplitsSeconds, fit) : undefined),
    [prediction, fit],
  )

  const isView = mode === 'view-saved' || mode === 'view-preset'

  // Unsaved changes: anything different from what the editor opened with.
  const snapshot = useMemo(() => JSON.stringify({ name, intervals, maxRedline }), [name, intervals, maxRedline])
  const [opened] = useState(snapshot)
  const dirty = !isView && snapshot !== opened
  // Read by handlers that outlive a render (Back button, Escape).
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  const [asking, setAsking] = useState(false)
  const requestClose = () => {
    if (dirtyRef.current) setAsking(true)
    else onClose()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (asking) setAsking(false)
      else if (dirtyRef.current) setAsking(true)
      else onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose, asking])

  // The browser's Back button, and closing or reloading the tab.
  useEffect(() => {
    registerLeaveGuard?.(() => {
      if (!dirtyRef.current) return false
      setAsking(true)
      return true
    })
    return () => registerLeaveGuard?.(null)
  }, [registerLeaveGuard])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const handleDelete = () => {
    if (!onDelete) return
    if (!confirm('Delete this workout?')) return
    onDelete()
  }

  const showDelete = (mode === 'edit' || mode === 'view-saved') && !!onDelete

  let primaryBtn: { label: string; onClick: () => void } | null = null
  if (mode === 'view-saved' && onEdit) {
    primaryBtn = { label: 'Edit', onClick: onEdit }
  } else if (mode === 'view-preset' && onCopy) {
    primaryBtn = { label: 'Copy to my workouts', onClick: onCopy }
  } else if (mode === 'edit' && onSave) {
    primaryBtn = { label: 'Update workout', onClick: () => onSave(name, intervals, maxRedline) }
  } else if (mode === 'create' && onSave) {
    primaryBtn = { label: 'Save', onClick: () => onSave(name, intervals, maxRedline) }
  }

  return (
    <section className="workout-view">
      {asking && (
        <div className="leave-prompt-backdrop" onClick={() => setAsking(false)}>
          <div
            className="leave-prompt"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="leave-prompt-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="leave-prompt-title">Save your changes?</h3>
            <p>
              {mode === 'create'
                ? 'This workout has not been saved.'
                : 'You changed this workout and have not updated it.'}
            </p>
            <div className="leave-prompt-actions">
              {onSave && (
                <button
                  type="button"
                  className="leave-prompt-save"
                  disabled={!workout}
                  title={workout ? undefined : 'Fix the workout before saving'}
                  onClick={() => onSave(name, intervals, maxRedline)}
                  autoFocus
                >
                  {mode === 'create' ? 'Save' : 'Update workout'}
                </button>
              )}
              <button type="button" className="view-secondary-btn" onClick={onClose}>
                Discard changes
              </button>
              <button type="button" className="view-secondary-btn" onClick={() => setAsking(false)}>
                Keep editing
              </button>
            </div>
          </div>
        </div>
      )}
      <header className="view-header">
        <button
          type="button"
          className="view-back-btn"
          onClick={requestClose}
          aria-label="Back to workouts"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          Back
        </button>
        <h2>{titleFor(mode, name)}</h2>
        <div className="view-header-spacer" />
      </header>

      <nav className="view-tab-bar" role="tablist">
        <button
          role="tab"
          aria-selected={subTab === 'builder'}
          className={`tab-btn${subTab === 'builder' ? ' active' : ''}`}
          onClick={() => setSubTab('builder')}
        >
          Workout
        </button>
        <button
          role="tab"
          aria-selected={subTab === 'pm5'}
          className={`tab-btn${subTab === 'pm5' ? ' active' : ''}`}
          onClick={() => setSubTab('pm5')}
        >
          PM5
        </button>
      </nav>

      {subTab === 'builder' && (
        <div className="view-panel">
          <WorkoutBuilder
            fit={fit}
            raceRate={raceRate}
            name={name}
            intervals={intervals}
            maxRedline={maxRedline}
            readOnly={isView}
            onChange={(patch) => {
              if (patch.name !== undefined) setName(patch.name)
              if (patch.intervals !== undefined) setIntervals(patch.intervals)
              if (patch.maxRedline !== undefined) setMaxRedline(patch.maxRedline)
            }}
          />
          {(showDelete || primaryBtn) && (
            <div className="view-footer-actions">
              <div className="view-footer-left">
                {showDelete && (
                  <button
                    type="button"
                    className="view-secondary-btn"
                    onClick={handleDelete}
                  >
                    Delete
                  </button>
                )}
              </div>
              <div className="view-footer-right">
                {mode === 'view-saved' && onCopy && (
                  <button type="button" className="view-secondary-btn" onClick={onCopy}>
                    Duplicate
                  </button>
                )}
                {primaryBtn && (
                  <button
                    type="button"
                    className="view-primary-btn"
                    onClick={primaryBtn.onClick}
                  >
                    {primaryBtn.label}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'pm5' && (
        <div className="view-panel">
          <PM5Controls
            workout={workout}
            prediction={prediction}
            maxSplits={maxSplits}
            zones={zones}
            pm5={pm5}
            concept2={concept2}
          />
          {!workout && (
            <p className="error">Fix the workout before uploading.</p>
          )}
        </div>
      )}
    </section>
  )
}
