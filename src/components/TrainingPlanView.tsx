import { useMemo, useState } from 'react'
import { TRAINING_ZONES, type FittedProfile, type TrainingZone } from '../model/pacing'
import { PHASE_LABEL, type PhaseTargets } from '../model/review'
import {
  addDays,
  examplePlanText,
  parseTable,
  hoursMinutes,
  zoneShares,
  localDate,
  mondayOf,
  parsePlanText,
  planDayMap,
  planWeek,
  sessionLoad,
  todayIso,
  weekLoad,
  type PlanDay,
  type PlanSession,
  type SessionLoad,
} from '../model/plan'
import { formatSplit } from '../lib/time'
import { BlockName } from './BlockName'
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
  /** Open a session that is a workout, to see its splits and load it onto the erg. */
  onOpenSession: (session: PlanSession) => void
  /** Today, for tests. */
  now?: Date
}

type CalendarView = 'month' | 'week'
const VIEW_KEY = 'plan-view-v1'

/** The calendar the rower last chose; the month until they choose. */
function savedView(): CalendarView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'week' ? 'week' : 'month'
  } catch {
    return 'month'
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
}: {
  session: PlanSession
  load: SessionLoad | null | undefined
  /** Also show time and distance (the Today card). */
  detail?: boolean
  onOpen: (s: PlanSession) => void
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
    </li>
  )
}

export function TrainingPlanView({ fit, planText, onPlanTextChange, sheet, library = [], targets, onOpenSession, now }: TrainingPlanViewProps) {
  const today = useMemo(() => todayIso(now), [now])
  const parsed = useMemo(() => parsePlanText(planText, { today: now }), [planText, now])
  const plan = parsed.plan
  const days = useMemo(() => planDayMap(plan), [plan])
  const hasPlan = plan.days.length > 0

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
  const target = week.block ? targets[week.block] : null

  // A sheet is being followed but has never been read, so the plan on screen
  // is still the one that was here before. Not shown while the first read is
  // under way, which would only flash.
  const stale = sheet.url !== null && sheet.syncedAt === null && STUCK.includes(sheet.status.kind)

  // The plan builder takes over the tab while it is open.
  const [builder, setBuilder] = useState<BuilderPlan | null>(null)
  const openBuilder = () => setBuilder(builderFromPlan(plan) ?? emptyBuilderPlan(today))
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
          No plan yet. Rowers: add the link to your coach's Google Sheet below. Coaches: build a plan here, with a guide
          for block periodization, or try the example to see how it works.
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
                  <SessionItem key={i} session={s} load={loadOf(s)} detail onOpen={onOpenSession} />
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
                          <SessionItem key={j} session={s} load={loadOf(s)} onOpen={onOpenSession} />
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
                const cls = [
                  'plan-cell',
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
                    aria-label={`${dayLong(date)}${what ? `: ${what}` : ', nothing planned'}`}
                    aria-pressed={date === selected}
                  >
                    <span className="plan-cell-num">{localDate(date).getDate()}</span>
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
            {selected !== today && selected.slice(0, 7) === monthStart.slice(0, 7) && (
              <div className="plan-day" aria-live="polite">
                <h4>{dayLong(selected)}</h4>
                {selectedPlan && selectedPlan.sessions.length > 0 ? (
                  <ul className="plan-sessions">
                    {selectedPlan.sessions.map((s, i) => (
                      <SessionItem key={i} session={s} load={loadOf(s)} detail onOpen={onOpenSession} />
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
        sessions={plan.days.flatMap((d) => d.sessions)}
        open={!hasPlan || ATTENTION.includes(sheet.status.kind)}
        sheet={sheet}
        plan={builderFromPlan(plan)}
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
  const [draft, setDraft] = useState(planText)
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
            <strong>Build it here.</strong> {planText
              ? 'Change the weeks and sessions of this plan in the plan builder.'
              : 'Lay out the weeks and sessions yourself, or let the ATR guide do it from a race date.'}
          </p>
          <div className="seg-controls">
            <button type="button" className="select-btn" onClick={onBuild}>
              {planText ? 'Edit in the plan builder' : 'Build a plan'}
            </button>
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
          <p className="hint plan-or">
            <strong>Follow a Google Sheet.</strong> Open the plan in Google Sheets, on the tab that holds it, copy the
            address from the address bar and paste it here. The app re-reads the sheet each time you open it, so changes
            your coach makes show up on their own.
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
          {linkError && <p className="error">{linkError}</p>}
          <p className="hint plan-or"><strong>Or paste the rows.</strong> Copy them from any spreadsheet and paste them below.</p>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={8}
            spellCheck={false}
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
          <div className="seg-controls">
            <button type="button" className="select-btn" onClick={() => onPlanTextChange(draft)} disabled={draft.trim() === '' || draft === planText}>
              {planText ? 'Update plan' : 'Use this plan'}
            </button>
            {!planText && (
              <button type="button" className="select-btn" onClick={() => onPlanTextChange(examplePlanText(now))}>
                Try the example
              </button>
            )}
            {planText && (
              <button
                type="button"
                className="select-btn"
                onClick={() => {
                  if (confirm('Remove this plan from this browser?')) onPlanTextChange('')
                }}
              >
                Remove plan
              </button>
            )}
          </div>
        </>
      )}
      <p className="hint">
        The sheet needs one row per day: the <strong>date</strong>, then optionally the <strong>block</strong> (A, T or
        R, written only where it changes), then one cell for each session. A header row is fine.
      </p>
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
      <details className="plan-help">
        <summary>How to write a session</summary>
        <table className="zone-table">
          <tbody>
            <tr><th scope="row"><code>3 x 30' / 1' UT2 r18-20</code></th><td>3 × 30 min, 1 min rest, in UT2, at rate 18 to 20</td></tr>
            <tr><th scope="row"><code>4 x 2k / 5' AT r24</code></th><td>4 × 2000 m, 5 min rest, in AT, at rate 24</td></tr>
            <tr><th scope="row"><code>8 x 250m / 2'</code></th><td>No zone, so each rower gets their best-effort splits</td></tr>
            <tr><th scope="row"><code>5 x 5:00 / 5:00 TR</code></th><td>Times can be m:ss; TR and AN are best effort up to that zone</td></tr>
            <tr><th scope="row"><code>2 x 20' / 5' UT1 + 10' AT</code></th><td>Sets joined with +</td></tr>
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
    </details>
  )
}
