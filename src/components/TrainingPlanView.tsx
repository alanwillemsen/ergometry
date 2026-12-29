import { useEffect, useMemo, useRef, useState } from 'react'
import { TRAINING_ZONES, type FittedProfile, type TrainingZone } from '../model/pacing'
import { PHASE_LABEL, type PhaseTargets } from '../model/review'
import {
  addDays,
  parseTable,
  hoursMinutes,
  zoneShares,
  localDate,
  mondayOf,
  parsePlanText,
  planDayMap,
  planWeek,
  testKey,
  testToRecord,
  sessionLoad,
  todayIso,
  weekLoad,
  type PlanDay,
  type PlanSession,
  type SessionLoad,
} from '../model/plan'
import { formatSplit } from '../lib/time'
import { workoutFromShorthand } from '../model/shorthand'
import { BlockName } from './BlockName'
import { TestResultPrompt, type TestProfile } from './TestResultPrompt'
import { useLoggedResults } from '../lib/loggedResultsState'
import { CORE_PHASES, groupSessions } from '../model/review'
import {
  applySwaps,
  isHardSession,
  easySwapText,
  plainSteady,
  steadyOptions,
  type SteadyKind,
  moveTarget,
  swapKey,
  swapOut,
  weekProgress,
  weekVerdict,
  type Swap,
  type Swaps,
  type WeekProgress,
} from '../model/planAdapt'
import { PlanBuilder } from './PlanBuilder'
import { builderFromPlan, builderToRows, emptyBuilderPlan, type BuilderPlan } from '../model/planBuilder'
import type { PlanSheetState } from '../lib/planSheetState'
import { appPlanLink, parseSheetUrl, sheetWebUrl } from '../lib/planSheet'

export interface TrainingPlanViewProps {
  fit: FittedProfile | null
  /** The plan as pasted: spreadsheet rows. Empty = no plan yet. */
  planText: string
  onPlanTextChange: (text: string) => void
  /** The Google Sheet the plan is read from, if one is being followed. */
  sheet: PlanSheetState
  /** The rower's saved workouts as shorthand, offered in the plan builder. */
  library?: string[]
  targets: PhaseTargets
  /** The profile, for taking the result of a planned test. Left out = no prompt. */
  testProfile?: TestProfile
  /** True when the Concept2 Logbook can be read, to look a test's time up. */
  logbookConnected?: boolean
  /** Open a session that is a workout, to see its splits and load it onto the erg. */
  onOpenSession: (session: PlanSession) => void
  /** Today, for tests. */
  now?: Date
}

type CalendarView = 'month' | 'week'

// Tests whose result has been entered or skipped, so each is asked for once.
const TESTS_KEY = 'plan-tests-answered-v1'
function savedAnswered(): Set<string> {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(TESTS_KEY) ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}
const VIEW_KEY = 'plan-view-v1'

/** The calendar the rower last chose; the month until they choose. */
function savedView(): CalendarView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'week' ? 'week' : 'month'
  } catch {
    return 'month'
  }
}

// Hard sessions this rower has swapped for an easy row. Theirs alone: the
// coach's plan is not changed.
const SWAPS_KEY = 'plan-swaps-v1'
function savedSwaps(): Swaps {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SWAPS_KEY) ?? '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const ok = (e: [string, unknown]): e is [string, Swap] =>
      !!e[1] && typeof e[1] === 'object' && typeof (e[1] as Swap).text === 'string'
    return Object.fromEntries(Object.entries(v).filter(ok))
  } catch {
    return {}
  }
}

const km = (meters: number) => `${(meters / 1000).toFixed(meters >= 9950 ? 0 : 1)} km`

const dayLong = (iso: string) =>
  localDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const dayShort = (iso: string) => localDate(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const weekday = (iso: string) => localDate(iso).toLocaleDateString(undefined, { weekday: 'short' })

export function ShareBar({ shares, label }: { shares: Record<TrainingZone, number>; label: string }) {
  const parts = TRAINING_ZONES.filter((z) => shares[z] > 0)
  return (
    <div className="review-bar" role="img" aria-label={`${label}: ${parts.map((z) => `${z} ${shares[z]}%`).join(', ')}`}>
      {parts.map((z) => (
        <span
          key={z}
          className={`review-seg review-seg-${z.toLowerCase()}`}
          style={{ width: `${shares[z]}%` }}
          title={`${z}: ${shares[z]}%`}
        />
      ))}
    </div>
  )
}

const STEADY_KIND_LABEL: Record<SteadyKind, string> = {
  plain: 'Plain steady',
  rate: 'Rate steps',
  drills: 'Technical drills',
  distance: 'By distance',
  saved: 'Your saved workout',
}
const STEADY_KIND_HINT: Record<SteadyKind, string> = {
  plain: 'One rate throughout.',
  rate: '5 minutes at rate 18, 3 at 20 and 2 at 22, over and over.',
  drills: '2 minutes of a drill at rate 18 at every 10-minute mark; row the drills light and ignore the split.',
  distance: 'Each piece set in metres.',
  saved: '',
}

export function SessionChip({ load }: { load: SessionLoad | null | undefined }) {
  if (!load) return null
  const c = load.category
  return <span className={`zone-chip ${c === 'Test' ? 'plan-chip-test' : `zone-chip-${c.toLowerCase()}`}`}>{c}</span>
}

function SessionItem({
  session,
  load,
  detail,
  onOpen,
  onSwap,
  onVary,
  onUndoSwap,
  onDropMoved,
}: {
  session: PlanSession
  load: SessionLoad | null | undefined
  /** Also show time and distance (the Today card). */
  detail?: boolean
  onOpen: (s: PlanSession) => void
  /** Given for a hard session still to come: trade it for an easy row. */
  onSwap?: () => void
  /** Given for a steady session still to come: choose another way to row it. */
  onVary?: () => void
  /** Given for a session the rower swapped: put the coach's one back. */
  onUndoSwap?: () => void
  /** Given where the hard session moved to a later day: drop it instead. */
  onDropMoved?: () => void
}) {
  if (!session.workout) return <li className="plan-session plan-session-text">{session.text}</li>
  return (
    <li>
      <button type="button" className="plan-session plan-session-workout" onClick={() => onOpen(session)}>
        <span className="plan-session-main">
          <SessionChip load={load} />
          <span className="plan-session-name">{session.text}</span>
        </span>
        {load && (
          <span className="plan-session-split">
            {formatSplit(load.avgSplitSeconds)}
            <span className="unit"> /500m</span>
          </span>
        )}
        {detail && load && (
          <span className="plan-session-meta">
            {hoursMinutes(load.workSeconds + load.restSeconds)}
            {load.restSeconds > 0 ? ' with rests' : ''} · about {km(load.meters)}
          </span>
        )}
      </button>
      {session.swappedFrom && (
        <p className="plan-swap">
          {session.sameWork ? (
            <>Your choice in place of <span className="plan-swap-was">{session.swappedFrom}</span>.</>
          ) : session.movedFrom ? (
            <>Moved here from {dayLong(session.movedFrom)}, in place of <span className="plan-swap-was">{session.swappedFrom}</span>.</>
          ) : (
            <>
              Your swap for <span className="plan-swap-was">{session.swappedFrom}</span>
              {session.movedTo
                ? `, which has moved to ${dayLong(session.movedTo)}.`
                : '. It is dropped, not moved to a later day.'}
            </>
          )}{' '}
          {onUndoSwap && <button type="button" className="link-button" onClick={onUndoSwap}>Put it back</button>}
          {onDropMoved && (
            <>
              {' · '}
              <button type="button" className="link-button" onClick={onDropMoved}>Drop it instead</button>
            </>
          )}
        </p>
      )}
      {onVary && (
        <p className="plan-swap">
          <button type="button" className="link-button" onClick={onVary}>Row this a different way</button>
        </p>
      )}
      {onSwap && (
        <p className="plan-swap">
<button type="button" className="link-button" onClick={onSwap}>HRV low or fatigued? Swap this session</button>
        </p>
      )}
    </li>
  )
}

export function TrainingPlanView({ fit, planText, onPlanTextChange, sheet, library = [], targets, testProfile, logbookConnected = false, onOpenSession, now }: TrainingPlanViewProps) {
  const today = useMemo(() => todayIso(now), [now])
  const parsed = useMemo(() => parsePlanText(planText, { today: now }), [planText, now])
  // The coach's plan, and the same plan with this rower's swaps applied. The
  // second is what is shown and paced; the first is what the builder edits.
  const coachPlan = parsed.plan
  const [swaps, setSwaps] = useState(savedSwaps)
  const plan = useMemo(() => applySwaps(coachPlan, swaps), [coachPlan, swaps])
  const days = useMemo(() => planDayMap(plan), [plan])
  const hasPlan = plan.days.length > 0

  // A planned test that has come round and not been answered yet.
  const [answered, setAnswered] = useState(savedAnswered)
  const [testNotice, setTestNotice] = useState<string | null>(null)
  const dueTest = useMemo(
    () => (testProfile ? testToRecord(plan, today, answered) : null),
    [testProfile, plan, today, answered],
  )
  // If the Logbook is connected, the rower's time that day is offered.
  const { state: logged } = useLoggedResults(logbookConnected && dueTest !== null)
  const loggedTest =
    dueTest && logged.status === 'ready'
      ? logged.results.find((r) => r.machine === 'rower' && r.meters === dueTest.meters && todayIso(r.date) === dueTest.date)
      : undefined
  const answerTest = (message: string | null) => {
    if (!dueTest) return
    const next = new Set(answered).add(testKey(dueTest))
    setAnswered(next)
    setTestNotice(message)
    try {
      localStorage.setItem(TESTS_KEY, JSON.stringify([...next].slice(-50)))
    } catch {
      // Storage refused: the prompt comes back next time, which does no harm.
    }
  }

  // Each distinct session is paced once for this rower.
  const loads = useMemo(() => {
    const map = new Map<string, SessionLoad | null>()
    if (!fit) return map
    for (const d of plan.days) {
      for (const s of d.sessions) {
        if (s.workout && !map.has(s.text)) map.set(s.text, sessionLoad(s.workout, fit))
      }
    }
    return map
  }, [plan, fit])
  const loadOf = (s: PlanSession) => loads.get(s.text) ?? null
  // Any session text paced for this rower, and their UT2 pace, for offering other ways to row a steady session.
  const paceText = useMemo(() => {
    const seen = new Map<string, SessionLoad | null>()
    return (text: string) => {
      if (!seen.has(text)) {
        const workout = fit ? workoutFromShorthand(text) : null
        seen.set(text, workout && fit ? sessionLoad(workout, fit) : null)
      }
      return seen.get(text) ?? null
    }
  }, [fit])
  const ut2Pace = useMemo(() => (paceText('10k UT2 r18-20')?.workSeconds ?? 0) / 20, [paceText])

  const saveSwaps = (next: Swaps) => {
    setSwaps(next)
    try {
      localStorage.setItem(SWAPS_KEY, JSON.stringify(next))
    } catch {
      // Storage refused: the swap lasts for this visit only.
    }
  }
  // The swap and undo links for one session, where they apply: a hard session
  // from today on can be traded in, and a swap can always be put back.
  const swapLinks = (date: string, index: number, s: PlanSession) => {
    if (s.swappedFrom) {
      // A session that moved is put back along with the one it traded places with.
      const key = swapKey(date, index, s.swappedFrom)
      const pair = swaps[key]?.pair
      const without = Object.fromEntries(Object.entries(swaps).filter(([k]) => k !== key && k !== pair))
      return {
        onUndoSwap: () => saveSwaps(without),
        // Where the hard session moved to a later day, it can be let go altogether:
        // this day keeps its easy row and the later day gets its own back.
        onDropMoved: s.movedTo ? () => saveSwaps({ ...without, [key]: { text: s.text } }) : undefined,
      }
    }
    const load = loadOf(s)
    if (date < today || !load) return {}
    // A steady row can be rowed another way; the choices are worked out when asked for.
    if (!isHardSession(load)) {
      return s.workout && plainSteady(s.workout.intervals, ut2Pace) ? { onVary: () => setVaryAsk({ date, index, session: s }) } : {}
    }
    // Asked about first: the explanation and what will happen are in a dialog.
    return { onSwap: () => setSwapAsk({ date, index, session: s }) }
  }
  const [swapAsk, setSwapAsk] = useState<{ date: string; index: number; session: PlanSession } | null>(null)
  // Another way to row a steady session: asked for, then chosen from a list.
  const [varyAsk, setVaryAsk] = useState<{ date: string; index: number; session: PlanSession } | null>(null)
  const varyOptions = useMemo(
    () => (varyAsk && fit ? steadyOptions(varyAsk.session.text, library, paceText) : []),
    [varyAsk, fit, library, paceText],
  )
  const chooseVary = (text: string) => {
    if (!varyAsk) return
    const live = Object.entries(swaps).filter(([k]) => k.slice(0, 10) >= today)
    saveSwaps({ ...Object.fromEntries(live), [swapKey(varyAsk.date, varyAsk.index, varyAsk.session.text)]: { text, same: true } })
    setVaryAsk(null)
  }
  const confirmSwap = () => {
    if (!swapAsk) return
    // Swaps for days gone by are dropped as new ones are made.
    const live = Object.entries(swaps).filter(([k]) => k.slice(0, 10) >= today)
    saveSwaps({ ...Object.fromEntries(live), ...swapOut(plan, swapAsk.date, swapAsk.index, loadOf) })
    setSwapAsk(null)
  }
  // Where the session would go, to say so before the rower agrees.
  const swapTo = swapAsk ? moveTarget(plan, swapAsk.date, swapAsk.index, loadOf) : null
  const swapToSession = swapTo ? days.get(swapTo.date)?.sessions[swapTo.index] : null

  const [selected, setSelected] = useState(today)
  const [view, setView] = useState<CalendarView>(savedView)
  const chooseView = (v: CalendarView) => {
    setView(v)
    try {
      localStorage.setItem(VIEW_KEY, v)
    } catch {
      // Private browsing: the choice lasts for this visit only.
    }
  }
  const monday = mondayOf(selected)
  const week = useMemo(() => planWeek(days, monday), [days, monday])
  const load = useMemo(() => weekLoad(week, (s) => loads.get(s.text) ?? null), [week, loads])

  const todayPlan = days.get(today)
  const selectedPlan = days.get(selected)
  const next = plan.days.find((d) => d.date > today && d.sessions.length > 0)

  // Month grid: whole weeks covering the month the chosen day is in.
  const monthStart = `${selected.slice(0, 8)}01`
  const monthLabel = localDate(monthStart).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const gridStart = mondayOf(monthStart)
  const nextMonthStart = (() => {
    const d = localDate(monthStart)
    return todayIso(new Date(d.getFullYear(), d.getMonth() + 1, 1))
  })()
  const prevMonthStart = (() => {
    const d = localDate(monthStart)
    return todayIso(new Date(d.getFullYear(), d.getMonth() - 1, 1))
  })()
  const gridDays: string[] = []
  for (let d = gridStart; d < nextMonthStart || gridDays.length % 7 !== 0; d = addDays(d, 1)) gridDays.push(d)

  const plannedShares = zoneShares(load.zones)

  // What was rowed, for the week on show and the one before it, once the week
  // has started. The last few weeks come from the same read the Review tab
  // makes; an older week is read on its own.
  const thisMonday = mondayOf(today)
  const weekStarted = monday <= today
  const recent = monday >= addDays(thisMonday, -14)
  const wantRowed = logbookConnected && !!fit && hasPlan && view === 'week' && weekStarted
  const olderEnd = useMemo(() => (recent ? null : localDate(addDays(monday, 6))), [recent, monday])
  const { state: rowedState } = useLoggedResults(wantRowed, recent ? undefined : 2, olderEnd)
  const rowedSessions = useMemo(
    () => (rowedState.status === 'ready' && fit ? groupSessions(rowedState.results, fit) : null),
    [rowedState, fit],
  )
  const progress = useMemo(
    () => (rowedSessions && weekStarted ? weekProgress(week, (s) => loads.get(s.text) ?? null, rowedSessions, today) : null),
    [rowedSessions, weekStarted, week, loads, today],
  )
  // Last week's outcome shapes the advice for the week now under way.
  const lastWeek = useMemo(() => {
    if (!rowedSessions || monday !== thisMonday) return null
    const before = planWeek(days, addDays(monday, -7))
    return weekProgress(before, (s) => loads.get(s.text) ?? null, rowedSessions, today)
  }, [rowedSessions, monday, thisMonday, days, loads, today])
  const target = week.block ? targets[week.block] : null

  // A sheet is being followed but has never been read, so the plan on screen
  // is still the one that was here before. Not shown while the first read is
  // under way, which would only flash.
  const stale = sheet.url !== null && sheet.syncedAt === null && STUCK.includes(sheet.status.kind)

  // The plan builder takes over the tab while it is open.
  const [builder, setBuilder] = useState<BuilderPlan | null>(null)
  const openBuilder = () => setBuilder(builderFromPlan(coachPlan) ?? emptyBuilderPlan(today))
  if (builder) {
    return (
      <div className="plan">
        <PlanBuilder
          fit={fit}
          targets={targets}
          initial={builder}
          library={library}
          now={now}
          onCancel={() => setBuilder(null)}
          onDelete={() => {
            // The sheet itself stays in Google Drive; only this browser lets go of it.
            if (sheet.url) sheet.unfollow()
            onPlanTextChange('')
            setBuilder(null)
          }}
          saveLabel={sheet.canEdit ? 'Save to Google Sheet' : undefined}
          onSave={async (text) => {
            // A plan that lives in a sheet this app made is saved to the sheet.
            if (sheet.canEdit) {
              const error = await sheet.saveRows(parseTable(text))
              if (error) return error
            }
            onPlanTextChange(text)
            setBuilder(null)
            return null
          }}
        />
      </div>
    )
  }

  return (
    <div className="plan">
      {!hasPlan && (
        <p className="hint">
          No plan yet. Rowers: follow your coach's Google Sheet below. Coaches: build a plan here, with a guide for
          block periodization, or import one you already have.
        </p>
      )}

      {hasPlan && stale && (
        <div className="plan-stale" role="status">
          <p>
            <strong>This is your previous plan.</strong>{' '}
            {sheet.status.kind === 'needs-signin' && 'The new plan is in a sheet that is not shared by link, so you need to sign in with Google before it can be read.'}
            {sheet.status.kind === 'needs-access' && 'You are signed in, but the new plan’s sheet still has to be chosen in Google’s file chooser before it can be read.'}
            {sheet.status.kind === 'offline' && 'There is no connection, so the new plan has not been read yet. It will load when you are back online.'}
            {sheet.status.kind === 'error' && `The new plan could not be read. ${sheet.status.message}`}
          </p>
          <div className="seg-controls">
            {sheet.status.kind === 'needs-signin' && (
              <button type="button" className="view-primary-btn" onClick={sheet.signIn}>Sign in with Google</button>
            )}
            {sheet.status.kind === 'needs-access' && (
              <button type="button" className="view-primary-btn" onClick={sheet.grantAccess}>Choose the sheet</button>
            )}
            {(sheet.status.kind === 'offline' || sheet.status.kind === 'error') && (
              <button type="button" className="select-btn" onClick={sheet.refresh}>Try again</button>
            )}
            <button type="button" className="select-btn" onClick={sheet.unfollow}>Keep the previous plan</button>
          </div>
        </div>
      )}

      {varyAsk && (
        <div className="leave-prompt-backdrop" onClick={() => setVaryAsk(null)}>
          <div
            className="leave-prompt plan-swap-ask plan-vary-ask"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-vary-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="plan-vary-title">Row this a different way</h3>
            <p className="plan-swap-what">{varyAsk.session.text}</p>
            <p>
              Every choice here is UT2 at the same target split, so your week's time in each zone stays as planned.
              Only your own plan changes, and you can put it back.
            </p>
            {varyOptions.length === 0 ? (
              <p>There is no other way to offer for this session.</p>
            ) : (
              <ul className="plan-vary-list">
                {varyOptions.map((o) => {
                  const planned = loadOf(varyAsk.session)
                  const diff = planned ? Math.round((o.load.workSeconds - planned.workSeconds) / 60) : 0
                  return (
                    <li key={o.text}>
                      <button type="button" className="plan-vary-option" onClick={() => chooseVary(o.text)}>
                        <strong>{STEADY_KIND_LABEL[o.kind]}</strong>
                        <span className="plan-vary-text">{o.text}</span>
                        <span className="plan-vary-meta">
                          {STEADY_KIND_HINT[o.kind] && `${STEADY_KIND_HINT[o.kind]} `}
                          {hoursMinutes(o.load.workSeconds)} of rowing
                          {diff !== 0 && `, ${Math.abs(diff)} min ${diff < 0 ? 'shorter' : 'longer'} than planned`}
                          {`, about ${km(o.load.meters)}.`}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <div className="leave-prompt-actions">
              <button type="button" className="view-secondary-btn" autoFocus onClick={() => setVaryAsk(null)}>
                Keep it as planned
              </button>
            </div>
          </div>
        </div>
      )}

      {swapAsk && (
        <div className="leave-prompt-backdrop" onClick={() => setSwapAsk(null)}>
          <div
            className="leave-prompt plan-swap-ask"
            role="dialog"
            aria-modal="true"
            aria-labelledby="plan-swap-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="plan-swap-title">Swap this hard session?</h3>
            <p className="plan-swap-what">{swapAsk.session.text}</p>
            <p>
              This is for days when you are sick, run down or badly short of sleep, or when your morning HRV has sat
              well below your own normal for several days.
            </p>
            <p>
              One low reading, or feeling flat beforehand, is normal before a hard session and usually passes in the
              warm-up.
            </p>
            <p>
              <strong>What happens:</strong>{' '}
              {swapTo && swapToSession
                ? `it trades places with the easy row on ${dayLong(swapTo.date)} (${swapToSession.text}), so the week keeps its work. That is the nearest day that leaves enough recovery around your other hard sessions.`
                : `it becomes an easy row (${easySwapText(loadOf(swapAsk.session)?.workSeconds ?? 0)}) and the hard work is dropped. No day in the next three could take it without crowding your other hard sessions.`}
            </p>
            <p>Only your own plan changes, and you can put it back.</p>
            <div className="leave-prompt-actions">
              <button type="button" className="leave-prompt-save" onClick={confirmSwap}>
                {swapTo ? 'Swap the two days' : 'Swap for an easy row'}
              </button>
              <button type="button" className="view-secondary-btn" autoFocus onClick={() => setSwapAsk(null)}>
                Keep it as planned
              </button>
            </div>
          </div>
        </div>
      )}
      {dueTest && testProfile && (
        <TestResultPrompt
          key={testKey(dueTest)}
          test={dueTest}
          today={today}
          profile={testProfile}
          loggedSeconds={loggedTest?.seconds}
          onDone={answerTest}
        />
      )}
      {testNotice && (
        <div className="plan-test-done" role="status">
          <p>{testNotice}</p>
          <button type="button" className="select-btn" onClick={() => setTestNotice(null)}>OK</button>
        </div>
      )}

      {hasPlan && (
        <>
          <section className="plan-today" aria-label="Today">
            <div className="plan-head">
              <h3>Today · {dayLong(today)}</h3>
              {todayPlan?.block && <BlockName phase={todayPlan.block} targets={targets} editHint />}
            </div>
            {todayPlan && todayPlan.sessions.length > 0 ? (
              <ul className="plan-sessions">
                {todayPlan.sessions.map((s, i) => (
                  <SessionItem key={i} session={s} load={loadOf(s)} detail onOpen={onOpenSession} {...swapLinks(today, i, s)} />
                ))}
              </ul>
            ) : (
              <p className="plan-empty">
                Nothing planned today.
                {next && (
                  <>
                    {' '}Next:{' '}
                    <button type="button" className="link-button" onClick={() => setSelected(next.date)}>
                      {weekday(next.date)} {dayShort(next.date)}
                    </button>
                    , {next.sessions.map((s) => s.text).join('; ')}.
                  </>
                )}
              </p>
            )}
            {!fit && <p className="hint">Enter your 2K on the Profile tab to see your own splits for each session.</p>}
          </section>

          <div className="plan-viewpick" role="group" aria-label="Calendar view">
            {(['month', 'week'] as const).map((v) => (
              <button key={v} type="button" className="plan-viewpick-btn" aria-pressed={view === v} onClick={() => chooseView(v)}>
                {v === 'month' ? 'Month' : 'Week'}
              </button>
            ))}
          </div>

          {view === 'week' && (
          <section className="plan-week" aria-label="Week">
            <div className="plan-head">
              <h3>
                Week of {dayShort(monday)}
                {monday === mondayOf(today) ? ' · this week' : ''}
              </h3>
              {week.block && <BlockName phase={week.block} targets={targets} editHint />}
              <span className="plan-nav">
                <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => setSelected(addDays(monday, -7))}>‹</button>
                <button type="button" className="select-btn" onClick={() => setSelected(today)} disabled={monday === mondayOf(today)}>
                  This week
                </button>
                <button type="button" className="icon-btn" aria-label="Next week" onClick={() => setSelected(addDays(monday, 7))}>›</button>
              </span>
            </div>

            <ol className="plan-agenda">
              {week.days.map((d: PlanDay | null, i) => {
                const date = addDays(monday, i)
                return (
                  <li key={date} className={`plan-agenda-day${date === today ? ' is-today' : ''}${date === selected ? ' is-selected' : ''}`}>
                    <span className="plan-agenda-date">
                      <span>{weekday(date)}</span> {localDate(date).getDate()}
                    </span>
                    {d && d.sessions.length > 0 ? (
                      <ul className="plan-sessions">
                        {d.sessions.map((s, j) => (
                          <SessionItem key={j} session={s} load={loadOf(s)} onOpen={onOpenSession} {...swapLinks(date, j, s)} />
                        ))}
                      </ul>
                    ) : (
                      <span className="plan-agenda-none">–</span>
                    )}
                  </li>
                )
              })}
            </ol>

            {fit && load.workouts > 0 && (
              <div className="plan-check">
                <p className="plan-check-total">
                  {hoursMinutes(load.workSeconds)} of erg work in {load.workouts} {load.workouts === 1 ? 'session' : 'sessions'}
                  {load.other > 0 && `, plus ${load.other} other ${load.other === 1 ? 'entry' : 'entries'}`}
                </p>
                <div className="review-compare">
                  <span className="review-compare-you">Plan</span>
                  <ShareBar shares={plannedShares} label="Plan" />
                  {target && (
                    <>
                      <span>Target</span>
                      <ShareBar shares={target} label="Target" />
                    </>
                  )}
                </div>
                <table className="zone-table plan-check-table">
                  <thead>
                    <tr>
                      <th scope="col">Zone</th>
                      {TRAINING_ZONES.map((z) => (
                        <th scope="col" key={z} className={`zone-text-${z.toLowerCase()}`}>{z}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Plan</th>
                      {TRAINING_ZONES.map((z) => <td key={z}>{plannedShares[z]}%</td>)}
                    </tr>
                    {target && week.block && (
                      <tr>
                        <th scope="row" title={`${PHASE_LABEL[week.block]} target`}>Target</th>
                        {TRAINING_ZONES.map((z) => <td key={z}>{target[z]}%</td>)}
                      </tr>
                    )}
                  </tbody>
                </table>
                {progress && <RowedAgainstPlan progress={progress} lastWeek={lastWeek} />}
                {wantRowed && rowedState.status === 'loading' && <p className="hint">Reading your Logbook…</p>}
                {wantRowed && rowedState.status === 'error' && (
                  <p className="hint">Your Logbook could not be read, so what you rowed is not shown. {rowedState.error}</p>
                )}
                {weekStarted && !logbookConnected && (
                  <p className="hint">
                    Connect your Concept2 Logbook on the Profile tab to see what you rowed set against the plan.
                  </p>
                )}
                <p className="hint">
                  Percentages are shares of the week's erg work time (rests left out), with each piece placed in the zone
                  your predicted split for it falls in.
                  {load.other > 0 && ' Entries that are not erg workouts, such as weights or water sessions, are not counted.'}
                  {!target && ' This week has no block in the plan, so there is no target to compare with.'}
                </p>
              </div>
            )}
          </section>
          )}

          {view === 'month' && (
          <section className="plan-month" aria-label="Month">
            <div className="plan-head">
              <h3>{monthLabel}</h3>
              <span className="plan-nav">
                <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setSelected(prevMonthStart)}>‹</button>
                <button type="button" className="select-btn" onClick={() => setSelected(today)} disabled={monthStart.slice(0, 7) === today.slice(0, 7)}>
                  This month
                </button>
                <button type="button" className="icon-btn" aria-label="Next month" onClick={() => setSelected(nextMonthStart)}>›</button>
              </span>
            </div>
            <div className="plan-grid">
              {gridDays.slice(0, 7).map((d) => (
                <span className="review-weekday" key={d}>{weekday(d)}</span>
              ))}
              {gridDays.map((date) => {
                const d = days.get(date)
                // A day the plan has no row for, such as a rest day, takes its week's block.
                const block = d?.block ?? (d ? null : planWeek(days, mondayOf(date)).block)
                const letter = block ? PHASE_LABEL[block][0] : null
                const cls = [
                  'plan-cell',
                  letter && `plan-cell-${letter.toLowerCase()}`,
                  date === today && 'is-today',
                  date === selected && date !== today && 'is-selected',
                  date.slice(0, 7) !== monthStart.slice(0, 7) && 'is-outside',
                ].filter(Boolean).join(' ')
                const what = d?.sessions.map((s) => s.text).join('; ')
                return (
                  <button
                    type="button"
                    key={date}
                    className={cls}
                    onClick={() => {
                      setSelected(date)
                      // A day with one erg workout and nothing else opens it straight away.
                      const only = d?.sessions.length === 1 ? d.sessions[0] : null
                      if (only?.workout) onOpenSession(only)
                    }}
                    aria-label={`${dayLong(date)}${block ? `, ${PHASE_LABEL[block]}` : ''}${what ? `: ${what}` : ', nothing planned'}`}
                    aria-pressed={date === selected}
                  >
                    <span className="plan-cell-num">
                      {localDate(date).getDate()}
                      {letter && <span className="plan-cell-block" aria-hidden="true">{letter}</span>}
                    </span>
                    {d?.sessions.map((s, i) => {
                      const c = s.workout ? loads.get(s.text)?.category : undefined
                      const tone = !s.workout ? 'text' : !c ? 'plain' : c === 'Test' ? 'test' : c.toLowerCase()
                      return (
                        <span key={i} className={`plan-mark plan-mark-${tone}`} title={s.text}>
                          {c ?? s.text}
                        </span>
                      )
                    })}
                  </button>
                )
              })}
            </div>
            {gridDays.some((date) => days.get(date)?.block) && (
              <p className="plan-block-key">
                {CORE_PHASES.map((phase) => (
                  <span key={phase} className={`plan-block-key-item plan-cell-${PHASE_LABEL[phase][0].toLowerCase()}`}>
                    <span className="plan-cell-block" aria-hidden="true">{PHASE_LABEL[phase][0]}</span> {PHASE_LABEL[phase]}
                  </span>
                ))}
              </p>
            )}
            {selected !== today && selected.slice(0, 7) === monthStart.slice(0, 7) && (
              <div className="plan-day" aria-live="polite">
                <h4>{dayLong(selected)}</h4>
                {selectedPlan && selectedPlan.sessions.length > 0 ? (
                  <ul className="plan-sessions">
                    {selectedPlan.sessions.map((s, i) => (
                      <SessionItem key={i} session={s} load={loadOf(s)} detail onOpen={onOpenSession} {...swapLinks(selected, i, s)} />
                    ))}
                  </ul>
                ) : (
                  <p className="plan-empty">Nothing planned.</p>
                )}
              </div>
            )}
          </section>
          )}
        </>
      )}

      <PlanSource
        key={planText}
        planText={planText}
        errors={parsed.errors}
        sessions={coachPlan.days.flatMap((d) => d.sessions)}
        open={!hasPlan || ATTENTION.includes(sheet.status.kind)}
        sheet={sheet}
        plan={builderFromPlan(coachPlan)}
        onBuild={openBuilder}
        onPlanTextChange={onPlanTextChange}
        now={now}
      />
    </div>
  )
}

/** The name a new sheet is given; the coach can rename it in Google. */
function sheetTitle(plan: BuilderPlan): string {
  const first = localDate(plan.start).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  return `Training plan from ${first}`
}

// States in which a newly followed sheet has not been read and will not be without help or a connection.
const STUCK = ['needs-signin', 'needs-access', 'offline', 'error']

// States of a followed sheet that need the rower to do something.
const ATTENTION = ['needs-signin', 'needs-access', 'error']

function whenText(ms: number): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return todayIso(d) === todayIso() ? `today at ${time}` : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${time}`
}

/** The followed sheet: where it is, when it was last read, and anything the rower has to do. */
function SheetStatus({ sheet, onBuild }: { sheet: PlanSheetState; onBuild: () => void }) {
  const ref = sheet.url ? parseSheetUrl(sheet.url) : null
  const [copied, setCopied] = useState(false)
  if (!ref) return null
  const k = sheet.status.kind
  const last = sheet.syncedAt ? whenText(sheet.syncedAt) : null
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(appPlanLink(ref))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard refused: the button simply does not change.
    }
  }
  return (
    <div className="plan-sheet">
      <p className="plan-sheet-line">
        <span>
          Following{' '}
          <a href={sheetWebUrl(ref)} target="_blank" rel="noopener noreferrer">this Google Sheet</a>.
        </span>{' '}
        <span className="plan-sheet-when" role="status">
          {k === 'loading' && 'Reading the sheet…'}
          {k === 'ok' && last && `Last read ${last}.`}
          {k === 'offline' && (last ? `No connection: showing the copy read ${last}.` : 'No connection.')}
        </span>
      </p>
      {k === 'needs-signin' && (
        <div className="plan-sheet-ask">
          <p>
            This sheet is not shared by link, so Google needs to know who is asking. Sign in with the Google account the
            sheet is shared with. You do this once: this browser then stays signed in.
          </p>
          <button type="button" className="view-primary-btn" onClick={sheet.signIn}>Sign in with Google</button>
        </div>
      )}
      {k === 'needs-access' && (
        <div className="plan-sheet-ask">
          <p>
            You are signed in. One more step: choose the sheet in Google's file chooser, which lets this app read that
            one file and nothing else in your Drive. If the sheet is not listed, your Google account has not been given
            access to it.
          </p>
          <button type="button" className="view-primary-btn" onClick={sheet.grantAccess}>Choose the sheet</button>
        </div>
      )}
      {sheet.status.kind === 'error' && <p className="error">{sheet.status.message}</p>}
      {sheet.canEdit && (
        <p className="hint">
          This app created the sheet in your Google Drive, so the plan builder saves straight to it. To give it to your
          rowers, open the sheet and use Google's <strong>Share</strong> button. The sheet's top row holds a link that
          opens this app already following the plan; you can also copy that link below and send it yourself. You can
          edit the sheet in Google too: changes show up here.
        </p>
      )}
      <div className="seg-controls">
        {sheet.canEdit && (
          <button type="button" className="select-btn" onClick={onBuild} disabled={k === 'loading'}>Edit in the plan builder</button>
        )}
        <button type="button" className="select-btn" onClick={sheet.refresh} disabled={k === 'loading'}>Read it again now</button>
        <button type="button" className="select-btn" onClick={copyLink} title="A link that opens this app following this sheet">
          {copied ? 'Link copied ✓' : 'Copy link for rowers'}
        </button>
        <button type="button" className="select-btn" onClick={sheet.unfollow}>Stop following</button>
        {sheet.googleSignedIn && (
          <button type="button" className="select-btn" onClick={sheet.signOut}>Sign out of Google</button>
        )}
      </div>
    </div>
  )
}

function PlanSource({
  planText,
  errors,
  sessions,
  open,
  sheet,
  plan,
  onBuild,
  onPlanTextChange,
  now,
}: {
  planText: string
  errors: string[]
  sessions: PlanSession[]
  open: boolean
  sheet: PlanSheetState
  /** The current plan as whole weeks, or null when there is none. */
  plan: BuilderPlan | null
  onBuild: () => void
  onPlanTextChange: (text: string) => void
  now?: Date
}) {
  const [importing, setImporting] = useState(false)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | null>(null)
  const following = sheet.url !== null
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const workouts = sessions.filter((s) => s.workout).length
  // What was kept as written, most frequent first, so a coach can spot a
  // session that was meant to be a workout.
  const asWritten = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of sessions) if (!s.workout) counts.set(s.text, (counts.get(s.text) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [sessions])

  return (
    <details className="plan-source" open={open || undefined}>
      <summary>{planText ? 'Change the plan' : 'Add a plan'}</summary>
      {following ? (
        <SheetStatus sheet={sheet} onBuild={onBuild} />
      ) : (
        <>
          <p className="hint">
            {planText ? 'Three ways to change it. Use whichever suits.' : 'There are three ways to add a plan. Pick one.'}
          </p>
          <div className="plan-ways">
            <section className="plan-way">
              <h4>Build it here</h4>
              <p className="hint">
                {planText
                  ? 'Change the weeks and sessions of this plan in the plan builder.'
                  : 'Lay out the weeks and sessions yourself, or let the ATR guide do it from the date of a test or race.'}
              </p>
              <div className="seg-controls">
                <button type="button" className="select-btn" onClick={onBuild}>
                  {planText ? 'Edit in the plan builder' : 'Build a plan'}
                </button>
              </div>
            </section>
            <section className="plan-way">
              <h4>Follow a Google Sheet</h4>
              <p className="hint">
                Open the plan in Google Sheets, on the tab that holds it, and paste the address from the address bar
                here. The app re-reads the sheet each time you open it, so changes your coach makes show up on their
                own.
              </p>
              <form
                className="plan-link"
                onSubmit={(e) => {
                  e.preventDefault()
                  setLinkError(sheet.follow(link))
                }}
              >
                <input
                  type="url"
                  inputMode="url"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  aria-label="Google Sheet address"
                />
                <button type="submit" className="select-btn" disabled={link.trim() === ''}>Follow this sheet</button>
              </form>
              {linkError && <p className="error" role="alert">{linkError}</p>}
            </section>
            <section className="plan-way">
              <h4>Import</h4>
              <p className="hint">
                {planText
                  ? 'Replace this plan with a file exported from a spreadsheet, or with rows you paste in.'
                  : 'Bring in a plan you already have: a file exported from a spreadsheet, or rows you paste in.'}
              </p>
              <div className="seg-controls">
                <button type="button" className="select-btn" onClick={() => setImporting(true)}>
                  Import a plan
                </button>
              </div>
            </section>
          </div>
          {planText && plan && sheet.googleAvailable && (
            <div className="plan-togoogle">
              <p className="hint plan-or">
                <strong>Save it to Google Sheets.</strong> The app creates a new sheet in your Google Drive holding this
                plan. From then on the builder saves to that sheet, and you share it with your rowers from Google.
                {!sheet.googleSignedIn && ' You sign in once; the app can only see sheets it created or that you pick for it.'}
              </p>
              <div className="seg-controls">
                {sheet.googleSignedIn ? (
                  <button
                    type="button"
                    className="select-btn"
                    disabled={creating}
                    onClick={async () => {
                      setCreating(true)
                      setCreateError(await sheet.createSheet(sheetTitle(plan), builderToRows(plan)))
                      setCreating(false)
                    }}
                  >
                    {creating ? 'Creating the sheet…' : 'Create a Google Sheet from this plan'}
                  </button>
                ) : (
                  <button type="button" className="select-btn" onClick={sheet.signIn}>Sign in with Google</button>
                )}
              </div>
              {createError && <p className="error" role="alert">{createError}</p>}
            </div>
          )}
          {planText && (
            <div className="seg-controls plan-or">
              <button
                type="button"
                className="select-btn"
                onClick={() => {
                  if (confirm('Remove this plan from this browser?')) onPlanTextChange('')
                }}
              >
                Remove plan
              </button>
            </div>
          )}
          {importing && (
            <ImportPlan
              current={planText}
              today={now}
              onImport={onPlanTextChange}
              onClose={() => setImporting(false)}
            />
          )}
        </>
      )}
      {following && <PlanFormat />}
      {errors.map((e) => (
        <p className="error" key={e}>{e}</p>
      ))}
      {sessions.length > 0 && (
        <div className="plan-read">
          <p>
            <strong>{workouts}</strong> of {sessions.length} entries were read as erg workouts, with your splits and
            ready to load onto the erg.
            {asWritten.length > 0 && ' The rest are shown as written:'}
          </p>
          {asWritten.length > 0 && (
            <ul>
              {asWritten.slice(0, 40).map(([text, n]) => (
                <li key={text}>
                  {text}
                  {n > 1 && <span className="plan-read-count"> × {n}</span>}
                </li>
              ))}
              {asWritten.length > 40 && <li>and {asWritten.length - 40} more</li>}
            </ul>
          )}
        </div>
      )}
      {following && <SessionHelp />}
    </details>
  )
}

/** What a plan sheet or file has to look like. */
function PlanFormat() {
  return (
    <p className="hint">
      The sheet needs one row per day: the <strong>date</strong>, then optionally the <strong>block</strong> (A, T or
      R, written only where it changes), then one cell for each session. A header row is fine.
    </p>
  )
}

function SessionHelp() {
  return (
    <details className="plan-help">
      <summary>How to write a session</summary>
      <table className="zone-table">
        <tbody>
          <tr><th scope="row"><code>3 x 30' / 1' UT2 r18-20</code></th><td>3 × 30 min, 1 min rest, in UT2, at rate 18 to 20</td></tr>
          <tr><th scope="row"><code>4 x 2k / 5' AT r24</code></th><td>4 × 2000 m, 5 min rest, in AT, at rate 24</td></tr>
          <tr><th scope="row"><code>8 x 250m / 2'</code></th><td>No zone, so each rower gets their best-effort splits</td></tr>
          <tr><th scope="row"><code>5 x 5:00 / 5:00 TR</code></th><td>Times can be m:ss; TR and AN are best effort up to that zone</td></tr>
          <tr><th scope="row"><code>2 x 20' / 5' UT1 + 10' AT</code></th><td>Sets joined with +</td></tr>
          <tr><th scope="row"><code>3 x (5' r18 + 3' r20 + 2' r22) / 1' UT2</code></th><td>Sets in brackets are rowed as one and repeated; the rest, zone or rate after the brackets is for the whole group</td></tr>
          <tr><th scope="row"><code>10' UT2 r18-20 + 2' UT2 r18 [legs only]</code></th><td>A note in square brackets is shown to the rower during that piece</td></tr>
          <tr><th scope="row"><code>2k test</code></th><td>A single all-out piece</td></tr>
          <tr><th scope="row"><code>Weights</code></th><td>Anything else is shown as written</td></tr>
        </tbody>
      </table>
      <p className="hint">
        Zones are UT2, UT1, AT, TR and AN. Rest follows a slash; a bare number there is minutes up to 10 and seconds
        above (<code>/5</code> is five minutes, <code>/90</code> is ninety seconds). An entry is only treated as a
        workout when every part of it is understood.
      </p>
    </details>
  )
}

// Spreadsheet files that are not text: they have to be exported first.
const BINARY_FILE_RE = /\.(?:xlsx?|xlsm|ods|numbers|pdf|docx?)$/i

/** Import a plan from a file or from pasted rows, checked before it is used. */
function ImportPlan({
  current,
  today,
  onImport,
  onClose,
}: {
  /** The plan in use, offered for editing as text. Empty = none. */
  current: string
  today?: Date
  onImport: (text: string) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(current)
  const [fileName, setFileName] = useState<string | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Closing throws away what was typed or loaded, so it asks first. A click
  // outside the dialog does nothing: it is too easy to do by accident.
  const dirty = draft !== current
  const close = () => {
    if (!dirty || confirm('Close without importing? What you entered will be lost.')) onClose()
  }
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const read = useMemo(() => parsePlanText(draft, { today }), [draft, today])
  const days = read.plan.days
  const sessions = days.flatMap((d) => d.sessions)
  const workouts = sessions.filter((s) => s.workout).length
  const empty = draft.trim() === ''
  const usable = days.length > 0 && sessions.length > 0

  const readFile = async (file: File) => {
    setFileName(null)
    setFileError(null)
    const cannot =
      `"${file.name}" is not a text file, so it cannot be read. In your spreadsheet, export the sheet as CSV ` +
      '(File → Download → Comma-separated values) and choose that file, or copy the rows and paste them below.'
    if (BINARY_FILE_RE.test(file.name)) return setFileError(cannot)
    let text: string
    try {
      text = await file.text()
    } catch {
      return setFileError(`"${file.name}" could not be opened.`)
    }
    if (text.includes('\0')) return setFileError(cannot)
    setFileName(file.name)
    setDraft(text)
  }

  return (
    <div className="modal-backdrop">
      <div className="modal plan-import" role="dialog" aria-modal="true" aria-labelledby="plan-import-title">
        <div className="modal-header">
          <h2 id="plan-import-title">Import a plan</h2>
          <button type="button" className="modal-close" aria-label="Close" onClick={close}>×</button>
        </div>
        <div className="modal-body">
          <PlanFormat />
          <div className="seg-controls plan-import-file">
            <button type="button" className="select-btn" onClick={() => fileInput.current?.click()}>
              Choose a file
            </button>
            <span className="hint">
              {fileName ? `Read from ${fileName}.` : 'A CSV or text file exported from your spreadsheet.'}
            </span>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                // Cleared so the same file can be chosen again after a fix.
                e.target.value = ''
                if (file) void readFile(file)
              }}
            />
          </div>
          {fileError && <p className="error" role="alert">{fileError}</p>}
          <p className="hint plan-or">
            Or copy the rows from any spreadsheet and paste them here. Typing them by hand works too: the date, the
            block if it changes, then the session.
          </p>
          <textarea
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setFileName(null)
            }}
            rows={9}
            spellCheck={false}
            autoFocus
            placeholder={"Date\tBlock\tSession\tSession 2\n2027-01-04\tA\t3 x 30' / 1' UT2 r18-20\tWeights\n2027-01-05\t\t4 x 2k / 5' AT r24"}
            aria-label="Plan rows"
            onKeyDown={(e) => {
              // Tab types a tab, so columns can be entered by hand.
              if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault()
                const el = e.currentTarget
                const { selectionStart: a, selectionEnd: b } = el
                setDraft(draft.slice(0, a) + '\t' + draft.slice(b))
                requestAnimationFrame(() => el.setSelectionRange(a + 1, a + 1))
              }
            }}
          />
          <div className="plan-import-check" role="status">
            {!empty && !usable && (
              <p className="error">
                No plan could be read from this. Each row needs a date in the first column, then that day's sessions
                in the cells after it.
              </p>
            )}
            {usable && (
              <p className="plan-import-ok">
                Read <strong>{days.length}</strong> {days.length === 1 ? 'day' : 'days'}
                {days.length > 1 && `, ${dayShort(days[0].date)} to ${dayShort(days[days.length - 1].date)}`}:{' '}
                <strong>{sessions.length}</strong> {sessions.length === 1 ? 'session' : 'sessions'}, {workouts} of
                them understood as erg workouts.
              </p>
            )}
            {read.errors.length > 0 && (
              <>
                {usable && (
                  <p className="error">
                    {read.errors.length === 1 ? 'One row was' : `${read.errors.length} rows were`} left out:
                  </p>
                )}
                <ul className="plan-import-errors">
                  {read.errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}
                  {read.errors.length > 8 && <li>and {read.errors.length - 8} more</li>}
                </ul>
              </>
            )}
          </div>
          <SessionHelp />
          <div className="modal-actions">
            <div className="modal-footer-actions">
              <div className="modal-footer-left" />
              <div className="modal-footer-right">
                <button type="button" className="view-secondary-btn" onClick={close}>Cancel</button>
                <button
                  type="button"
                  className="view-primary-btn"
                  disabled={!usable || draft === current}
                  onClick={() => onImport(draft)}
                >
                  {current ? 'Replace the plan' : 'Use this plan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

const pct = (part: number, whole: number) => Math.round((100 * part) / whole)

/** What the Logbook holds for a week, beside what the plan set, and what last week suggests. */
function RowedAgainstPlan({ progress: p, lastWeek }: { progress: WeekProgress; lastWeek: WeekProgress | null }) {
  const verdict = lastWeek ? weekVerdict(lastWeek) : null
  const last = lastWeek
    ? `${hoursMinutes(lastWeek.rowedSeconds)} against ${hoursMinutes(lastWeek.plannedSeconds)} planned` +
      (lastWeek.rowedHard !== lastWeek.plannedHard
        ? `, with ${lastWeek.rowedHard} hard ${lastWeek.rowedHard === 1 ? 'session' : 'sessions'} against ${lastWeek.plannedHard}`
        : '')
    : ''
  return (
    <div className="plan-rowed">
      <p className="plan-check-total">
        Rowed {p.complete ? '' : 'so far'}: {hoursMinutes(p.rowedSeconds)}
        {p.plannedSeconds > 0
          ? ` of the ${hoursMinutes(p.plannedSeconds)} planned${p.complete ? '' : ' up to today'} (${pct(p.rowedSeconds, p.plannedSeconds)}% of that planned time)`
          : ', with no erg work planned yet'}
      </p>
      <p className="hint">
        Hard sessions: {p.rowedHard} rowed, {p.plannedHard} planned{p.complete ? '' : ' up to today'}.
        {p.unzoned > 0 && ` ${p.unzoned} Logbook ${p.unzoned === 1 ? 'entry' : 'entries'} could not be placed in zones and ${p.unzoned === 1 ? 'is' : 'are'} not counted.`}
      </p>
      {p.rowedSeconds > 0 && (
        <table className="zone-table plan-check-table">
          <thead>
            <tr>
              <th scope="col">Minutes</th>
              {TRAINING_ZONES.map((z) => (
                <th scope="col" key={z} className={`zone-text-${z.toLowerCase()}`}>{z}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Rowed</th>
              {TRAINING_ZONES.map((z) => <td key={z}>{Math.round(p.rowedZones[z] / 60)}</td>)}
            </tr>
            <tr>
              <th scope="row">Planned</th>
              {TRAINING_ZONES.map((z) => <td key={z}>{Math.round(p.plannedZones[z] / 60)}</td>)}
            </tr>
          </tbody>
        </table>
      )}
      {verdict && (
        <p className={`plan-rowed-advice${verdict === 'over' || verdict === 'well-under' ? ' is-flag' : ''}`}>
          {verdict === 'over' &&
            `Last week you did more than the plan: ${last}. If you feel it this week, swap a hard session for an easy row.`}
          {verdict === 'on' && `Last week was on plan: ${last}.`}
          {verdict === 'under' &&
            `Last week came in under the plan: ${last}. Carry on with this week as written. Missed work is not made up.`}
          {verdict === 'well-under' &&
            `Last week you rowed ${last}. After a light week, ease back in: do not try to make up what was missed, and think about swapping this week's first hard session for an easy row.`}
        </p>
      )}
      <p className="hint">
        Rowed time is every row in your Logbook on those days, warm-ups included, placed in zones by your current
        profile. A week counts as more than the plan at 115% of the planned time or with an extra hard session, and as
        under it below 85%.
      </p>
    </div>
  )
}
