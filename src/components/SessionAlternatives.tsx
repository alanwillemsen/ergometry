import { useCallback, useMemo, useState } from 'react'
import type { FittedProfile } from '../model/pacing'
import { hoursMinutes, kilometres, localDate, parsePlanText, sessionLoad, todayIso, type PlanSession, type SessionLoad } from '../model/plan'
import {
  applySwaps,
  changedNames,
  editSwap,
  liveSwaps,
  plannedText,
  sessionAlternatives,
  swapKey,
  swapOut,
  undoSwap,
  zoneMinutes,
  type AlternativeKind,
  type Swaps,
} from '../model/planAdapt'
import { splitTitle, workoutFromShorthand } from '../model/shorthand'
import { savedSwaps, storeSwaps } from '../lib/planSwapsState'
import { PlanSessionDialog } from './PlanSessionDialog'

// One session of the plan, and what the rower can row in its place: similar
// workouts (the same work rowed another way, or one of their own saved
// workouts of the same kind), their own edit of it, and for a hard session an
// easy day. Opened from the session itself, so it is there whichever calendar
// the rower came by.

const KIND_LABEL: Record<AlternativeKind, string> = {
  ladder: 'Ladder',
  pyramid: 'Pyramid',
  castle: 'Castle',
  plain: 'Plain steady',
  rate: 'Rate steps',
  drills: 'Technical drills',
  distance: 'By distance',
  saved: 'Your saved workout',
}
const KIND_HINT: Record<AlternativeKind, string> = {
  ladder: 'Each piece steps up a zone at a time and finishes fastest.',
  pyramid: 'Each piece steps up a zone at a time, then back down.',
  castle: 'Each piece goes back and forth between under and over: a little either side of the AT pace, or AT and AN in a TR piece.',
  plain: 'One rate throughout.',
  rate: '5 minutes at rate 18, 3 at 20 and 2 at 22, over and over.',
  drills: '2 minutes of a drill at rate 18 at every 10-minute mark; row the drills light and ignore the split.',
  distance: 'Each piece set in metres.',
  saved: '',
}

const km = kilometres
const dayLong = (iso: string) =>
  localDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
export interface SessionAlternativesProps {
  fit: FittedProfile
  planText: string
  /** The rower's saved workouts as shorthand. */
  library: string[]
  date: string
  index: number
  /** Called with the session now in that place on the rower's plan, after they change it. */
  onChanged: (session: PlanSession | null) => void
  onClose: () => void
  /** The rower's 2K race stroke rate, which a ladder, pyramid or castle takes its rates from. */
  raceRate?: number
  /** Today, for tests. */
  now?: Date
}

export function SessionAlternatives({ fit, planText, library, date, index, onChanged, onClose, raceRate, now }: SessionAlternativesProps) {
  const today = useMemo(() => todayIso(now), [now])
  const coachPlan = useMemo(() => parsePlanText(planText, { today: now }).plan, [planText, now])
  const [swaps] = useState(savedSwaps)
  const plan = useMemo(() => applySwaps(coachPlan, swaps), [coachPlan, swaps])
  // Any session text paced for this rower.
  const paceText = useCallback(
    (text: string): SessionLoad | null => {
      const workout = workoutFromShorthand(text)
      return workout ? sessionLoad(workout, fit) : null
    },
    [fit],
  )
  const found = useMemo(
    () => sessionAlternatives(plan, date, index, library, paceText, today, raceRate),
    [plan, date, index, library, paceText, today, raceRate],
  )

  // Keep the change, and hand back whatever is in this place now.
  const save = (next: Swaps) => {
    storeSwaps(next)
    onChanged(applySwaps(coachPlan, next).days.find((d) => d.date === date)?.sessions[index] ?? null)
  }

  // The rower's own edit of the session, made in the workout editor over this dialog's place.
  const [editing, setEditing] = useState(false)
  const canEdit = !!found && date >= today
  const editButton = (
    <button type="button" className="view-secondary-btn" onClick={() => setEditing(true)}>
      Edit this session
    </button>
  )
  if (editing && found && canEdit) {
    const { session } = found
    return (
      <PlanSessionDialog
        start="editor"
        text={session.text}
        place={dayLong(date)}
        fit={fit}
        raceRate={raceRate}
        planned={paceText(plannedText(swaps, date, index, session))}
        onUse={(text) => save(editSwap(liveSwaps(swaps, today), date, index, session, text))}
        onClose={() => setEditing(false)}
      />
    )
  }

  const body = () => {
    if (!found) return <p>This session is no longer on your plan.</p>
    const { session, load, hard, similar, swap } = found
    const shown = session.workout?.name ?? session.text
    if (session.swappedFrom) {
      const key = swapKey(date, index, session.swappedFrom)
      const without = undoSwap(swaps, date, index, session)
      const names = changedNames(session)
      return (
        <>
          <p className="plan-swap-what">{names.now}</p>
          <p>
            {session.sameWork
              ? 'This is the workout you chose in place of the planned one:'
              : session.movedFrom
                ? `This hard session moved here from ${dayLong(session.movedFrom)}, in place of the planned one:`
                : session.movedTo
                  ? `This is the easy row you swapped in. The planned session has moved to ${dayLong(session.movedTo)}:`
                  : 'This is the easy row you swapped in. The planned session is dropped, not moved to a later day:'}
          </p>
          <p className="plan-swap-what">{names.was}</p>
          <div className="leave-prompt-actions">
            <button type="button" className="leave-prompt-save" onClick={() => save(without)}>Put the planned session back</button>
            {canEdit && editButton}
            {session.movedTo && (
              <button type="button" className="view-secondary-btn" onClick={() => save({ ...without, [key]: { text: session.text } })}>
                Drop the hard session instead of moving it
              </button>
            )}
          </div>
        </>
      )
    }
    if (date < today) return <p>This day has gone by, so there is nothing to change.</p>
    return (
      <>
        <p className="plan-swap-what">{shown}</p>
        {/* With nothing similar to offer the heading goes too, so the dialog opens on what it can do. */}
        {similar.length > 0 && (
          <>
            <h4 className="plan-alt-heading">Similar workouts</h4>
            <p>
              {hard
                ? 'About the same work as planned. Where a choice moves minutes into another zone, the time in each zone is shown under it.'
                : "Each is UT2 at the same target split, so your week's time in each zone stays as planned."}
            </p>
            <ul className="plan-vary-list">
              {similar.map((o) => {
                const diff = load ? Math.round((o.load.workSeconds - load.workSeconds) / 60) : 0
                const text = splitTitle(o.text)
                return (
                  <li key={o.text}>
                    <button
                      type="button"
                      className="plan-vary-option"
                      onClick={() => save({ ...liveSwaps(swaps, today), [swapKey(date, index, session.text)]: { text: o.text, same: true } })}
                    >
                      <strong>{o.kind === 'saved' && text.title ? text.title : KIND_LABEL[o.kind]}</strong>
                      <span className="plan-vary-text">{text.body}</span>
                      <span className="plan-vary-meta">
                        {KIND_HINT[o.kind] && `${KIND_HINT[o.kind]} `}
                        {hoursMinutes(o.load.workSeconds)} of rowing
                        {diff !== 0 && `, ${Math.abs(diff)} min ${diff < 0 ? 'shorter' : 'longer'} than planned`}
                        {`, about ${km(o.load.meters)}.`}
                        {hard && load && ` ${zoneMinutes(o.load.zones)}; planned ${zoneMinutes(load.zones)}.`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <h4 className="plan-alt-heading">Edit it yourself</h4>
        <p>Take a rep off, lengthen the rests or change a target. The editor says how far that is from what was planned.</p>
        <div className="leave-prompt-actions">{editButton}</div>
        {swap && (
          <>
            <h4 className="plan-alt-heading">An easy day instead</h4>
            <p>
              For days when you are sick, run down or badly short of sleep, or when your morning HRV has sat well below
              your own normal for several days. One low reading, or feeling flat beforehand, is normal before a hard
              session and usually passes in the warm-up.
            </p>
            <p>
              {swap.to
                ? `This session trades places with the easy row on ${dayLong(swap.to.date)} (${swap.to.session.workout?.name ?? swap.to.session.text}), so the week keeps its work. That is the nearest day that leaves enough recovery around your other hard sessions.`
                : `This session becomes an easy row (${swap.easyText}) and the hard work is dropped. No day in the next three could take it without crowding your other hard sessions.`}
            </p>
            <div className="leave-prompt-actions">
              <button
                type="button"
                className="view-secondary-btn"
                onClick={() => save({ ...liveSwaps(swaps, today), ...swapOut(plan, date, index, (s) => (s.workout ? paceText(s.text) : null)) })}
              >
                {swap.to ? `Swap with ${dayLong(swap.to.date)}` : 'Swap for an easy row'}
              </button>
            </div>
          </>
        )}
      </>
    )
  }

  return (
    <div className="leave-prompt-backdrop" onClick={onClose}>
      <div
        className="leave-prompt plan-swap-ask plan-vary-ask"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-alt-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="plan-alt-title">Change session</h3>
        {body()}
        <p>Only your own plan changes, and you can put it back.</p>
        <div className="leave-prompt-actions">
          <button type="button" className="view-secondary-btn" autoFocus onClick={onClose}>
            {found?.session.swappedFrom ? 'Keep it as it is' : 'Keep it as planned'}
          </button>
        </div>
      </div>
    </div>
  )
}
