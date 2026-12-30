import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FittedProfile } from '../model/pacing'
import { sessionLoad, type SessionLoad } from '../model/plan'
import { againstPlanned } from '../model/planAdapt'
import { WORKOUT_CATEGORIES, type WorkoutCategory } from '../model/category'
import { formatShorthand, readShorthand, sessionName, withTitle, workoutFromShorthand } from '../model/shorthand'
import { formatSplit, sessionLength } from '../lib/time'
import { SessionChip } from './TrainingPlanView'
import { ShorthandTerm } from './ShorthandHelp'
import {
  DEFAULT_MAX_REDLINE,
  WorkoutBuilder,
  buildWorkoutFromIntervals,
  emptyInterval,
  normalizeMaxRedline,
  workoutToEditableIntervals,
  type EditableInterval,
} from './WorkoutBuilder'

// One session of the plan being built, chosen or made in a dialog over the
// week grid. It opens on the coach's library, to pick a saved workout or
// start a new one, or on the workout editor with the session as it is now.
//
// The plan is rows of text, so whatever is chosen or made here is written
// into the session as a line of shorthand, under its name when it has one.
// It is a copy: the library workout and the session go their own ways after.
//
// A rower changing a session on their own plan uses the same editor (see
// `planned`). There is no library to choose from then, and in place of the
// line of shorthand the editor says how the edit differs from what was planned.

/** A workout in the editor. */
interface Draft {
  name: string
  intervals: EditableInterval[]
  maxRedline: number
}

/** A session's line laid out for the editor. Text that is not a workout, or none, is a new workout. */
function draftOf(text: string): Draft {
  const read = readShorthand(text)
  if (!read) return { name: '', intervals: [emptyInterval()], maxRedline: DEFAULT_MAX_REDLINE }
  const maxRedline = normalizeMaxRedline(read.maxRedline)
  return {
    name: read.title ?? '',
    intervals: workoutToEditableIntervals({ id: 'plan', name: read.title ?? '', intervals: read.intervals, maxRedline }),
    maxRedline,
  }
}

const tidyName = (name: string) => name.replace(/\s+/g, ' ').trim()

export interface PlanSessionDialogProps {
  /** What the dialog opens on: the library to choose from, or the editor on this session. */
  start: 'library' | 'editor'
  /** The session as it is written now. Empty for a new one. */
  text: string
  /** Where the session is, for the heading: "Monday, week 1". */
  place: string
  fit: FittedProfile | null
  /** The rower's 2K race stroke rate, for the editor's heavy-stroke note. */
  raceRate?: number | null
  /** The coach's saved workouts as lines of a plan, each under its name when it has one. */
  library?: string[]
  /** Sessions always on offer that are not in the library: tests, weights, a day off. */
  others?: string[]
  /**
   * Given when a rower is changing a session on their own plan, not a coach
   * writing one: the session as planned, paced for this rower, or null when it
   * cannot be paced. Opens on the editor only.
   */
  planned?: SessionLoad | null
  /** Write this in the session's place, and close. */
  onUse: (text: string) => void
  /** Keep a workout made here in the library as well. Left out = not offered. */
  onSaveWorkout?: (name: string, intervals: EditableInterval[], maxRedline: number) => void
  onClose: () => void
}

const NONE: string[] = []

export function PlanSessionDialog({ start, text, place, fit, raceRate = null, library = NONE, others = NONE, planned, onUse, onSaveWorkout, onClose }: PlanSessionDialogProps) {
  // The rower's own plan: see `planned`.
  const own = planned !== undefined
  const [mode, setMode] = useState(own ? 'editor' : start)
  // The line the editor was opened on. Empty for a new workout.
  const [editing, setEditing] = useState(() => (start === 'editor' && readShorthand(text) ? text.replace(/\s+/g, ' ').trim() : ''))
  const [draft, setDraft] = useState<Draft>(() => draftOf(start === 'editor' ? text : ''))
  const [opened, setOpened] = useState(() => JSON.stringify(draft))
  const [keep, setKeep] = useState(false)

  const workout = useMemo(() => buildWorkoutFromIntervals(draft.name, draft.intervals, draft.maxRedline), [draft])
  const line = workout ? formatShorthand(workout) : null
  const name = tidyName(draft.name)
  const dirty = mode === 'editor' && JSON.stringify(draft) !== opened
  // What goes into the plan. A session opened and left as it was keeps the words it was written in.
  const written = !line ? null : !dirty && editing !== '' ? editing : withTitle(name, line)
  // What rowers see with no name given: the line itself, or the app's short name for a long one.
  const unnamed = line ? sessionName(line) : ''
  const named = written !== null && readShorthand(written)?.title != null
  // The edit paced for the rower, to set against the planned session.
  const load = useMemo(() => (planned && workout && fit ? sessionLoad(workout, fit) : null), [planned, workout, fit])

  // Read by the Escape handler, which outlives a render.
  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  const mayLeave = () => !dirtyRef.current || confirm('Discard your changes to this session?')
  const requestClose = () => {
    if (mayLeave()) onClose()
  }
  // Escape closes the dialog. Heard on the way back up, so a note opened from
  // the editor (which takes Escape on the way down) closes first.
  const closeRef = useRef(requestClose)
  useEffect(() => {
    closeRef.current = requestClose
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const openEditor = (on: string) => {
    const next = draftOf(on)
    setEditing(readShorthand(on) ? on : '')
    setDraft(next)
    setOpened(JSON.stringify(next))
    setKeep(false)
    setMode('editor')
  }

  const use = () => {
    if (!written || !line) return
    if (keep && onSaveWorkout) onSaveWorkout(name || unnamed, draft.intervals, draft.maxRedline)
    onUse(written)
  }

  // The library, each workout paced for this rower so it can be filed by zone.
  const items = useMemo(
    () =>
      library.map((entry) => {
        const w = workoutFromShorthand(entry)
        return {
          text: entry,
          name: w?.name ?? entry,
          body: readShorthand(entry)?.body ?? entry,
          load: w && fit ? sessionLoad(w, fit) : null,
        }
      }),
    [library, fit],
  )
  const present = WORKOUT_CATEGORIES.filter((c) => items.some((it) => it.load?.category === c))
  const [filter, setFilter] = useState<WorkoutCategory | null>(null)
  const active = filter && present.includes(filter) ? filter : null
  const shown = active ? items.filter((it) => it.load?.category === active) : items

  const libraryBody = () => (
    <>
      <div className="session-dialog-head">
        <h3 id="session-dialog-title">Choose a session</h3>
        <p>
          {place}
          {text.trim() !== '' && (
            <>
              , in place of <span className="plan-vary-text">{sessionName(text)}</span>
            </>
          )}
        </p>
      </div>
      <div className="session-dialog-row">
        <button type="button" className="add-workout-btn" onClick={() => openEditor('')}>
          + New workout
        </button>
        {others.map((t) => (
          <button key={t} type="button" className="select-btn" onClick={() => onUse(t)}>
            {t}
          </button>
        ))}
      </div>
      <h4 className="plan-alt-heading">Your workouts</h4>
      {present.length > 1 && (
        <div className="zone-filter" role="group" aria-label="Show workouts by zone">
          <button type="button" className={`band-pill${active === null ? ' is-active' : ''}`} aria-pressed={active === null} onClick={() => setFilter(null)}>
            All
          </button>
          {present.map((c) => (
            <button
              key={c}
              type="button"
              className={`band-pill${c === 'Test' ? '' : ` zone-pill-${c.toLowerCase()}`}${active === c ? ' is-active' : ''}`}
              aria-pressed={active === c}
              onClick={() => setFilter(active === c ? null : c)}
            >
              {c}
            </button>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p className="hint">No saved workouts yet. Build one here with + New workout, or on the Library tab.</p>
      ) : (
        <ul className="plan-vary-list">
          {shown.map((it, i) => (
            <li key={i}>
              <button type="button" className="plan-vary-option" onClick={() => onUse(it.text)}>
                <span className="session-pick-head">
                  <SessionChip load={it.load} />
                  {/* A workout with no name of its own is known by its line. */}
                  <strong className={it.name === it.body ? 'plan-vary-text' : undefined}>{it.name}</strong>
                </span>
                {it.name !== it.body && <span className="plan-vary-text">{it.body}</span>}
                {it.load && (
                  <span className="plan-vary-meta">
                    {formatSplit(it.load.avgSplitSeconds)} /500m · {sessionLength(it.load.workSeconds, it.load.restSeconds, true)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        The workout is copied into the plan, under its name. Changing it in the library later does not change the plan.
      </p>
      <div className="session-dialog-actions">
        <span className="session-dialog-buttons">
          <button type="button" className="view-secondary-btn" onClick={requestClose}>
            Cancel
          </button>
        </span>
      </div>
    </>
  )

  const editorBody = () => (
    <>
      <div className="session-dialog-head">
        <h3 id="session-dialog-title">{editing === '' ? 'New workout' : 'Edit session'}</h3>
        <p>{place}</p>
      </div>
      <WorkoutBuilder
        fit={fit}
        raceRate={raceRate}
        name={draft.name}
        intervals={draft.intervals}
        maxRedline={draft.maxRedline}
        // The label says where the name is used. With none, the box shows what
        // the calendar lists the session as anyway, so the two never disagree.
        nameLabel="Name on the calendar (optional)"
        namePlaceholder={unnamed || 'Listed on the calendar in place of the line'}
        nameHint={
          !written || named ? undefined : name !== '' ? (
            'A name needs a letter in it, so this one is left off.'
          ) : unnamed === line ? (
            <>
              Left empty, the session is listed by its line: <strong>{unnamed}</strong>.
            </>
          ) : (
            <>
              Left empty, the session is listed as <strong>{unnamed}</strong>: a short name made from its pieces, which
              follows the workout as you change it.
            </>
          )
        }
        onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
      />
      {own
        ? load && planned && <p className="session-dialog-line session-dialog-against">{againstPlanned(load, planned)}</p>
        : written && (
            <p className="session-dialog-line">
              Written in the plan, in <ShorthandTerm />, as <code>{written}</code>
            </p>
          )}
      {onSaveWorkout && (
        <label className="session-dialog-keep">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          Also save to my library
        </label>
      )}
      <div className="session-dialog-actions">
        {!own && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              if (mayLeave()) setMode('library')
            }}
          >
            Choose from the library
          </button>
        )}
        <span className="session-dialog-buttons">
          <button type="button" className="view-secondary-btn" onClick={requestClose}>
            Cancel
          </button>
          {/* On the rower's own plan there is nothing to use until the session has been changed. */}
          <button
            type="button"
            className="view-primary-btn"
            onClick={use}
            disabled={!written || (own && !dirty)}
            title={written ? undefined : 'Fix the workout first'}
          >
            {own ? 'Use on my plan' : 'Use in plan'}
          </button>
        </span>
      </div>
    </>
  )

  return createPortal(
    <div className="leave-prompt-backdrop session-dialog-backdrop" onClick={requestClose}>
      <div
        className={`session-dialog${mode === 'editor' ? ' is-editor' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        {mode === 'library' ? libraryBody() : editorBody()}
      </div>
    </div>,
    document.body,
  )
}
