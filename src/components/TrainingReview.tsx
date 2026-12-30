import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Concept2State } from '../lib/concept2State'
import { useLoggedResults } from '../lib/loggedResultsState'
import { formatSplit } from '../lib/time'
import {
  TRAINING_ZONES,
  splitFromPower,
  trainingZoneFloors,
  type FittedProfile,
  type TrainingZone,
} from '../model/pacing'
import {
  HIGH_MIN_SECONDS,
  PHASE_LABEL,
  REVIEW_WEEKS,
  monthWindow,
  CORE_PHASES,
  MAX_HARD_PER_7_DAYS,
  RECOVERY_HOURS,
  SAME_SESSION_GAP_HOURS,
  THRESHOLD_MIN_SECONDS,
  reviewTraining,
  type ReviewDay,
  type ReviewFlag,
  type ReviewedSession,
  type SessionKind,
  type TrainingPhase,
  type LoggedResult,
  type PhaseTargets,
  type ZoneSeconds,
} from '../model/review'
import { sampleLoggedResults } from '../model/reviewSample'
import { BlockName } from './BlockName'
import { Term } from './Term'

const KIND_LABEL: Record<SessionKind, string> = {
  easy: 'Easy',
  threshold: 'Threshold',
  high: 'High intensity',
  unzoned: 'Other machine',
}
// The one-letter mark in each day of the calendar, so a day's kind is never
// told by colour alone.
const KIND_MARK: Record<SessionKind, string> = { easy: 'E', threshold: 'T', high: 'H', unzoned: 'O' }

const MACHINE_LABEL: Record<string, string> = {
  rower: 'Row',
  dynamic: 'Dynamic row',
  slides: 'Row on slides',
  bike: 'BikeErg',
  skierg: 'SkiErg',
}

function hoursMinutes(seconds: number): string {
  const total = Math.round(seconds / 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} min`
}

/** Whole-number percentages that add up to exactly 100 (largest remainders get the spare points). */
function wholePercents(values: number[]): number[] {
  const total = values.reduce((sum, v) => sum + v, 0)
  if (!(total > 0)) return values.map(() => 0)
  const exact = values.map((v) => (v / total) * 100)
  const out = exact.map(Math.floor)
  const spare = 100 - out.reduce((sum, v) => sum + v, 0)
  exact
    .map((v, i) => ({ i, rest: v - Math.floor(v) }))
    .sort((a, b) => b.rest - a.rest)
    .slice(0, spare)
    .forEach(({ i }) => { out[i] += 1 })
  return out
}

const weekdayDate = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** A stacked bar of time in zone. `scale` is the seconds a full-width bar stands for. */
function ZoneBar({ zones, unzoned = 0, scale, unit }: { zones: ZoneSeconds; unzoned?: number; scale: number; unit?: '%' }) {
  const amount = (v: number) => (unit === '%' ? `${v}%` : hoursMinutes(v))
  const parts: Array<{ key: string; label: string; seconds: number }> = [
    ...TRAINING_ZONES.map((z) => ({ key: z.toLowerCase(), label: z, seconds: zones[z] })),
    { key: 'other', label: 'Other machines', seconds: unzoned },
  ].filter((p) => p.seconds > 0)
  return (
    <div className="review-bar" role="img" aria-label={parts.map((p) => `${p.label} ${amount(p.seconds)}`).join(', ')}>
      {parts.map((p) => (
        <span
          key={p.key}
          className={`review-seg review-seg-${p.key}`}
          style={{ width: `${(p.seconds / scale) * 100}%` }}
          title={`${p.label}: ${amount(p.seconds)}`}
        />
      ))}
    </div>
  )
}

/** What was done on a day, inside its calendar cell: time, distance, and a thin bar of time in zone. */
function DayDetail({ day }: { day: ReviewDay }) {
  const meters = day.sessions.reduce((sum, s) => sum + s.meters, 0)
  const parts: Array<{ key: string; seconds: number }> = TRAINING_ZONES.map((z) => ({
    key: z.toLowerCase(),
    seconds: day.sessions.reduce((sum, s) => sum + (s.zoneSeconds?.[z] ?? 0), 0),
  }))
  parts.push({
    key: 'other',
    seconds: day.sessions.reduce(
      (sum, s) => sum + s.results.reduce((t, r) => t + (r.samples ? 0 : r.seconds), 0),
      0,
    ),
  })
  const total = parts.reduce((sum, p) => sum + p.seconds, 0)
  // Average split over the day's rowing: work time over work distance. Other
  // machines are left out, since their pace is not a rowing split.
  const rows = day.sessions.flatMap((s) => s.results).filter((r) => r.samples && r.meters > 0)
  const rowMeters = rows.reduce((sum, r) => sum + r.meters, 0)
  const split = rowMeters > 0 ? formatSplit(rows.reduce((sum, r) => sum + r.seconds, 0) / (rowMeters / 500)) : null
  return (
    <>
      <span className="review-day-what">
        {Math.round(day.seconds / 60)}′
        {meters > 0 && <span className="review-day-km"> · {(meters / 1000).toFixed(1)} km</span>}
        {day.sessions.length > 1 && <span className="review-day-km"> · {day.sessions.length}×</span>}
      </span>
      {split && (
        <span className="review-day-what" title="Average split per 500 m">
          {split.slice(0, -2)}<span className="review-day-km">{split.slice(-2)}</span>
          <span className="review-day-km"> /500m</span>
        </span>
      )}
      {total > 0 && (
        <span className="review-day-zones">
          {parts.filter((p) => p.seconds > 0).map((p) => (
            <span key={p.key} className={`review-seg-${p.key}`} style={{ width: `${(p.seconds / total) * 100}%` }} />
          ))}
        </span>
      )}
    </>
  )
}

function flagText(flag: ReviewFlag): { title: string; body: string } {
  if (flag.kind === 'spacing') {
    const first = KIND_LABEL[flag.first.kind].toLowerCase()
    const second = KIND_LABEL[flag.second.kind].toLowerCase()
    return {
      title: `${weekdayDate(flag.second.date)}: hard session ${Math.round(flag.gapHours)} h after the last one`,
      body: `A ${second} session at ${clock(flag.second.date)}, after a ${first} session on ${weekdayDate(flag.first.date)} at ${clock(flag.first.date)}. Recovery from ${first} work takes ${flag.neededHours === 48 ? 'at least 48 h' : 'about 24 h'}.`,
    }
  }
  if (flag.kind === 'density') {
    return {
      title: `${flag.count} hard sessions in 7 days`,
      body: `From ${weekdayDate(flag.from)} to ${weekdayDate(flag.to)}. Athletes who train every day typically do two, at most ${MAX_HARD_PER_7_DAYS}, a week.`,
    }
  }
  return {
    title: 'No hard sessions',
    body: `None of your ${flag.sessions} rowing sessions reached threshold or high intensity. Programmes built on easy volume still make roughly one session in five hard.`,
  }
}

function sessionWhat(s: ReviewedSession): string {
  const machines = [...new Set(s.results.map((r) => MACHINE_LABEL[r.machine] ?? r.machine))].join(' + ')
  const km = s.meters >= 1000 ? `${(s.meters / 1000).toFixed(1)} km` : `${Math.round(s.meters)} m`
  return `${machines}, ${km}`
}

/**
 * A session's rowing two ways: the Logbook's own average (work time over
 * distance), and the time and pace actually counted towards the zones. They
 * differ when the clock ran with nobody rowing, or the stroke data disagrees
 * with the totals, which is what explains a zone that the average does not.
 */
const minutes = (seconds: number) => `${Math.round(seconds / 60)} min`

/**
 * A session's stroke rate (averaged over its rowing by time) and the drag
 * factors it was rowed at, where the Logbook recorded them. Neither enters any
 * calculation: they are shown so two rows at the same split can be told apart.
 */
function sessionRateAndDrag(s: ReviewedSession): { rate: string; drag: string } {
  const rows = s.results.filter((r) => r.samples)
  const rated = rows.filter((r) => r.strokeRate)
  const ratedSeconds = rated.reduce((sum, r) => sum + r.seconds, 0)
  const rate =
    ratedSeconds > 0
      ? String(Math.round(rated.reduce((sum, r) => sum + r.strokeRate! * r.seconds, 0) / ratedSeconds))
      : '—'
  const drags = rows.flatMap((r) => (r.dragFactor ? [Math.round(r.dragFactor)] : []))
  const lo = Math.min(...drags)
  const hi = Math.max(...drags)
  const drag = drags.length === 0 ? '—' : lo === hi ? String(lo) : `${lo}–${hi}`
  return { rate, drag }
}

function sessionPaces(s: ReviewedSession): { average: string; counted: string } {
  const rows = s.results.filter((r) => r.samples)
  const meters = rows.reduce((sum, r) => sum + r.meters, 0)
  const seconds = rows.reduce((sum, r) => sum + r.seconds, 0)
  if (!(meters > 0)) return { average: '—', counted: '—' }
  let countedSeconds = 0
  let countedMeters = 0
  for (const r of rows) {
    for (const sample of r.samples ?? []) {
      if (!(sample.watts > 0)) continue
      countedSeconds += sample.seconds
      countedMeters += (sample.seconds * 500) / splitFromPower(sample.watts)
    }
  }
  return {
    average: formatSplit(seconds / (meters / 500)),
    counted:
      countedMeters > 0
        ? `${minutes(countedSeconds)} at ${formatSplit(countedSeconds / (countedMeters / 500))}`
        : '—',
  }
}


export interface TrainingReviewReportProps {
  results: ReadonlyArray<LoggedResult>
  fit: FittedProfile
  now: Date
  /** Time-in-zone target for each block, percent of rowing time. */
  targets: PhaseTargets
  /** How many calendar weeks the calendar shows, this week included. */
  weeks?: number
  /** Asks for that many more weeks before the ones shown. */
  onShowEarlier?: (weeks: number) => void
  loadingEarlier?: boolean
  /** A day in the last week to show, when looking at an earlier month. Today otherwise. */
  end?: Date
  /** The month being looked at (`month` is 0 for January), when it is not simply the latest weeks. */
  month?: { year: number; month: number } | null
  onGoToMonth?: (year: number, month: number) => void
  onGoToToday?: () => void
}

export function TrainingReviewReport({
  results,
  fit,
  now,
  targets,
  weeks = REVIEW_WEEKS,
  onShowEarlier,
  loadingEarlier = false,
  end,
  month = null,
  onGoToMonth,
  onGoToToday,
}: TrainingReviewReportProps) {
  // The weeks on the calendar. A run of days is picked on it the way a
  // date-range field works: tap the first day then the last, or drag across
  // them, or take a preset. The rest of the page covers the days picked.
  const full = useMemo(() => reviewTraining(results, fit, now, { weeks, end }), [results, fit, now, weeks, end])
  const lastDay = full.days.length - 1
  // Kept as days before today, so the choice stays on the same dates when
  // earlier weeks are added above it. Null is the default: the last four weeks.
  const [pickedAgo, setPickedAgo] = useState<{ first: number; last: number } | null>(null)
  const setPicked = (range: { first: number; last: number } | null) =>
    setPickedAgo(range && { first: lastDay - range.first, last: lastDay - range.last })
  // Which end of the range the next tap sets.
  const [next, setNext] = useState<'from' | 'to'>('from')
  const [hover, setHover] = useState<number | null>(null)
  const drag = useRef<{ start: number | null; moved: boolean }>({ start: null, moved: false })
  // Until days are picked: the month being looked at, or the last four weeks.
  const indexOf = (d: Date) =>
    Math.min(lastDay, Math.max(0, Math.round((d.getTime() - full.days[0].date.getTime()) / (24 * 3600_000))))
  const monthDays = month ? monthWindow(month.year, month.month, now) : null
  const defaultFirst = monthDays ? indexOf(monthDays.first) : Math.max(0, (weeks - REVIEW_WEEKS) * 7)
  const defaultLast = monthDays ? indexOf(monthDays.last) : lastDay
  const first = pickedAgo ? lastDay - pickedAgo.first : defaultFirst
  const last = pickedAgo ? lastDay - pickedAgo.last : defaultLast
  const review = useMemo(
    () => reviewTraining(results, fit, now, { only: { from: full.days[first].date, to: full.days[last].date } }),
    [results, fit, now, full, first, last],
  )
  const span = (a: number, b: number) => ({ first: Math.min(a, b), last: Math.max(a, b) })
  const pickDay = (i: number) => {
    // The click that ends a drag has already been dealt with.
    if (drag.current.moved) return
    if (next === 'from') {
      setPicked({ first: i, last: i })
      setNext('to')
    } else {
      setPicked(span(first, i))
      setNext('from')
    }
  }
  const pickRange = (range: { first: number; last: number } | null) => {
    setPicked(range)
    setNext('from')
  }
  // Dragging with a mouse picks the days dragged across. Touch is left alone,
  // so a finger on the calendar still scrolls the page.
  const dragOver = (i: number, buttons: number) => {
    setHover(i)
    const d = drag.current
    if (d.start === null || !(buttons & 1) || (!d.moved && i === d.start)) return
    d.moved = true
    pickRange(span(d.start, i))
  }
  useEffect(() => {
    const end = () => {
      drag.current.start = null
      // After the click that follows the release, if there is one.
      setTimeout(() => { drag.current.moved = false }, 0)
    }
    window.addEventListener('pointerup', end)
    return () => window.removeEventListener('pointerup', end)
  }, [])
  // While the last day is being chosen, the days it would take in.
  const preview = next === 'to' && hover !== null ? span(first, hover) : null
  const monthLabel = month
    ? new Date(month.year, month.month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : null
  const presets: Array<{ label: string; range: { first: number; last: number } | null }> = [
    ...(monthLabel
      ? [{ label: monthLabel, range: null }]
      : [
          { label: 'Last 4 weeks', range: null },
          { label: 'This week', range: { first: weeks * 7 - 7, last: lastDay } },
          { label: 'Last week', range: { first: weeks * 7 - 14, last: weeks * 7 - 8 } },
        ]),
    ...(defaultFirst > 0 || defaultLast < lastDay
      ? [{ label: `All ${weeks} weeks shown`, range: { first: 0, last: lastDay } }]
      : []),
  ]
  const shownMonth = month ?? { year: now.getFullYear(), month: now.getMonth() }
  const monthOf = (week: number) => {
    // A week belongs to the month its Thursday falls in.
    const d = full.days[0].date
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + week * 7 + 3)
  }

  const floors = trainingZoneFloors(fit)
  const lt2 = fit.bandWatts?.AT ?? fit.cpWatts
  const split = (watts: number) => formatSplit(splitFromPower(watts))
  const zoneRange: Record<TrainingZone, string> = {
    UT2: `slower than ${split(floors.UT1)}`,
    UT1: `${split(floors.UT1)} to ${split(floors.AT)}`,
    AT: `${split(floors.AT)} to ${split(floors.TR)}`,
    TR: `${split(floors.TR)} to ${split(floors.AN)}`,
    AN: `faster than ${split(floors.AN)}`,
  }
  const zonePercents = wholePercents(TRAINING_ZONES.map((z) => review.zoneSeconds[z]))
  // The block whose target the rowing sits nearest to: smallest total gap, in
  // points of rowing time, across the five zones.
  const gap = (p: TrainingPhase) =>
    TRAINING_ZONES.reduce((sum, z, i) => sum + Math.abs(zonePercents[i] - targets[p][z]), 0)
  const closest = [...CORE_PHASES].sort((a, b) => gap(a) - gap(b))[0]
  const sessionsNewestFirst = [...review.sessions].reverse()
  const dayCount = review.days.length

  return (
    <div className="review">
      <div className="review-range">
        <button
          type="button"
          className={`review-range-field${next === 'from' ? ' is-next' : ''}`}
          aria-pressed={next === 'from'}
          onClick={() => setNext('from')}
        >
          <span>From</span>
          <strong>{weekdayDate(full.days[first].date)}</strong>
        </button>
        <span className="review-range-arrow" aria-hidden="true">→</span>
        <button
          type="button"
          className={`review-range-field${next === 'to' ? ' is-next' : ''}`}
          aria-pressed={next === 'to'}
          onClick={() => setNext('to')}
        >
          <span>To</span>
          <strong>{weekdayDate(full.days[last].date)}</strong>
        </button>
        <span className="review-range-count" role="status">
          {dayCount} {dayCount === 1 ? 'day' : 'days'}
        </span>
      </div>
      <div className="review-presets">
        {presets.map((p) => {
          const want = p.range ?? { first: defaultFirst, last: defaultLast }
          const active = first === want.first && last === want.last
          return (
            <button
              type="button"
              key={p.label}
              className={`review-preset${active ? ' active' : ''}`}
              aria-pressed={active}
              onClick={() => pickRange(p.range)}
            >
              {p.label}
            </button>
          )
        })}
      </div>
      {onShowEarlier && (
        <div className="review-earlier">
          {loadingEarlier ? (
            <span role="status">Reading earlier weeks…</span>
          ) : (
            <>
              <span>Show earlier:</span>
              <button type="button" className="pm5-link" onClick={() => onShowEarlier(4)}>4 more weeks</button>
              <button type="button" className="pm5-link" onClick={() => onShowEarlier(12)}>12 more weeks</button>
            </>
          )}
        </div>
      )}
      {onGoToMonth && (
        <div className="review-earlier">
          <span>Go to:</span>
          <select
            aria-label="Month"
            value={shownMonth.month}
            onChange={(e) => onGoToMonth(shownMonth.year, Number(e.target.value))}
          >
            {Array.from({ length: 12 }, (_, m) => (
              <option key={m} value={m}>
                {new Date(2000, m, 1).toLocaleDateString(undefined, { month: 'long' })}
              </option>
            ))}
          </select>
          <select
            aria-label="Year"
            value={shownMonth.year}
            onChange={(e) => onGoToMonth(Number(e.target.value), shownMonth.month)}
          >
            {Array.from({ length: 20 }, (_, y) => now.getFullYear() - y).map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
          {month && onGoToToday && (
            <button type="button" className="pm5-link" onClick={onGoToToday}>Back to the last 4 weeks</button>
          )}
        </div>
      )}
      <div className="review-days" onPointerLeave={() => setHover(null)}>
        {full.days.slice(0, 7).map((d) => (
          <span className="review-weekday" key={d.date.getTime()}>
            {d.date.toLocaleDateString(undefined, { weekday: 'short' })}
          </span>
        ))}
        {Array.from({ length: weeks }, (_, w) => {
          const month = monthOf(w)
          const newMonth = w === 0 || month.getMonth() !== monthOf(w - 1).getMonth()
          return (
            <Fragment key={w}>
              {newMonth && (
                <span className="review-month">
                  {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                </span>
              )}
              {Array.from({ length: 7 }, (_, col) => {
                const i = w * 7 + col
                const d = full.days[i]
                if (!d) return <span key={i} className="review-cell"><span className="review-day review-day-later" /></span>
                const inside = i >= first && i <= last
                const previewed = !!preview && i >= preview.first && i <= preview.last
                const cell = [
                  'review-cell',
                  inside && 'is-in',
                  inside && (i === first || col === 0) && 'is-start',
                  inside && (i === last || col === 6) && 'is-end',
                ].filter(Boolean).join(' ')
                return (
                  <span key={i} className={cell}>
                    <button
                      type="button"
                      className={`review-day${d.kind ? ` review-day-${d.kind}` : ''}${inside ? '' : ' is-out'}${previewed ? ' is-preview' : ''}`}
                      aria-pressed={inside}
                      aria-label={`${weekdayDate(d.date)}, ${d.kind ? d.sessions.map((s) => KIND_LABEL[s.kind]).join(' and ') : 'no training'}`}
                      onClick={() => pickDay(i)}
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button === 0) drag.current = { start: i, moved: false }
                      }}
                      onPointerEnter={(e) => dragOver(i, e.buttons)}
                      title={
                        d.kind
                          ? `${weekdayDate(d.date)}: ${d.sessions.map((s) => `${KIND_LABEL[s.kind]} (${hoursMinutes(s.seconds)})`).join(', ')}`
                          : `${weekdayDate(d.date)}: no training logged`
                      }
                    >
                      <span className="review-day-top">
                        <span className="review-day-num">{d.date.getDate()}</span>
                        {d.kind && <span className="review-day-mark">{KIND_MARK[d.kind]}</span>}
                      </span>
                      {d.kind && <DayDetail day={d} />}
                    </button>
                  </span>
                )
              })}
            </Fragment>
          )
        })}
      </div>
      <p className="hint">
        {next === 'to'
          ? 'Now tap the last day.'
          : 'Tap the first day of the stretch you want and then the last, or drag across the days. The outlined days are the ones everything below covers. Each day shows its minutes, distance, average split and time in zone.'}
      </p>
      <p className="review-legend">
        {(['easy', 'threshold', 'high', 'unzoned'] as const).map((k) => (
          <span key={k}><span className={`review-key review-day-${k}`}>{KIND_MARK[k]}</span>{KIND_LABEL[k]}</span>
        ))}
      </p>

      <dl className="review-tiles">
        <div><dt>Sessions</dt><dd>{review.sessions.length}</dd></div>
        <div><dt>Time</dt><dd>{hoursMinutes(review.seconds)}</dd></div>
        <div><dt>Distance</dt><dd>{(review.meters / 1000).toFixed(0)} km</dd></div>
        <div><dt>Hard sessions</dt><dd>{review.hardSessions}</dd></div>
      </dl>

      <h3>What stands out</h3>
      {review.sessions.length === 0 ? (
        <p className="hint">No training logged on these days.</p>
      ) : review.flags.length === 0 ? (
        <p className="hint">
          Nothing flagged: no more than {MAX_HARD_PER_7_DAYS} hard sessions in any 7 days, and each hard session had
          time to clear before the next.
        </p>
      ) : (
        <ul className="review-flags">
          {review.flags.map((flag, i) => {
            const t = flagText(flag)
            return (
              <li key={i}>
                <strong>{t.title}</strong>
                <span>{t.body}</span>
              </li>
            )
          })}
        </ul>
      )}

      <h3>Time in each zone</h3>
      {review.zonedSeconds > 0 ? (
        <>
          <div className="review-compare">
            <span className="review-compare-you">You</span>
            <ZoneBar zones={review.zoneSeconds} scale={review.zonedSeconds} />
            <span className="review-compare-head">Targets</span>
            {CORE_PHASES.map((p) => (
              <Fragment key={p}>
                <BlockName phase={p} targets={targets} editHint />
                <ZoneBar zones={targets[p]} scale={100} unit="%" />
              </Fragment>
            ))}
          </div>
          <table className="zone-table review-zones">
            <thead>
              <tr>
                <th rowSpan={2}>Zone</th>
                <th rowSpan={2} className="review-split">Split /500m</th>
                <th rowSpan={2}>Time</th>
                <th rowSpan={2}>You</th>
                <th colSpan={3} className="review-target-head">Target</th>
              </tr>
              <tr>
                {CORE_PHASES.map((p) => (
                  <th key={p}><BlockName phase={p} targets={targets} short editHint /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {TRAINING_ZONES.map((z, i) => (
                <tr key={z}>
                  <th><span className={`review-key review-seg-${z.toLowerCase()}`} /><Term term={z} /></th>
                  <td className="review-split">{zoneRange[z]}</td>
                  <td>{hoursMinutes(review.zoneSeconds[z])}</td>
                  <td className="review-you">{zonePercents[i]}%</td>
                  {CORE_PHASES.map((p) => <td key={p}>{targets[p][z]}%</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Total</th>
                <td className="review-split" />
                <td>{hoursMinutes(review.zonedSeconds)}</td>
                <td>100%</td>
                {CORE_PHASES.map((p) => <td key={p}>100%</td>)}
              </tr>
            </tfoot>
          </table>
          <p className="review-verdict">Closest to the {PHASE_LABEL[closest]} target.</p>
          <p className="hint">
            Every column is a percentage of rowing time and adds up to 100%. A, T and R are the accumulation,
            transmutation and realization blocks of block periodization: tap a name to read about it. The targets are
            your training plan's, or the starting values when it sets none.
          </p>
        </>
      ) : (
        <p className="hint">No rowing on these days, so there is nothing to place in a zone.</p>
      )}
      {review.unzonedSeconds > 0 && (
        <p className="hint">
          Another {hoursMinutes(review.unzonedSeconds)} on other machines is counted as training time but not placed in
          a zone: your profile's watts only describe rowing.
        </p>
      )}

      <details className="review-details">
        <summary>All {review.sessions.length} sessions</summary>
        <table className="zone-table review-sessions">
          <thead>
            <tr><th>When</th><th>What</th><th>Time</th><th>Avg split</th><th>Rate</th><th>Drag</th><th>Counted in zones</th><th>Kind</th><th>AT or above</th></tr>
          </thead>
          <tbody>
            {sessionsNewestFirst.map((s) => (
              <tr key={s.results[0].id}>
                <td>{weekdayDate(s.date)}, {clock(s.date)}</td>
                <td>{sessionWhat(s)}</td>
                <td>{minutes(s.seconds)}</td>
                <td>{sessionPaces(s).average}</td>
                <td>{sessionRateAndDrag(s).rate}</td>
                <td>{sessionRateAndDrag(s).drag}</td>
                <td>{sessionPaces(s).counted}</td>
                <td>{s.kind === 'unzoned' ? 'Other' : KIND_LABEL[s.kind]}{s.detail === 'average' ? ' *' : ''}</td>
                <td>{s.zoneSeconds ? minutes(s.zoneSeconds.AT + s.zoneSeconds.TR + s.zoneSeconds.AN) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          Rate is the average strokes per minute and Drag the drag factor, as the Logbook recorded them. Neither changes
          a zone or a target: they are here so rows at the same split can be compared.
        </p>
        {review.sessions.some((s) => s.detail === 'average') && (
          <p className="hint">
            * Read from the average pace only: the Logbook has no strokes or splits for this row, so any hard work
            inside it is not seen.
          </p>
        )}
      </details>

      <details className="review-details">
        <summary>How this is worked out</summary>
        <ul>
          <li>
            Zones are those of your profile as it is now, even for rows from months ago (LT1 {split(floors.UT1)}, LT2 {split(lt2)}, 2K{' '}
            {split(fit.p2kWatts)}), applied to every day shown. Change the profile and this page changes with it.
          </li>
          <li>
            Power is read from every stroke where the Logbook has stroke data, averaged over 30 seconds so one strong
            stroke does not count as time in a harder zone. Without stroke data it comes from the splits or intervals,
            and failing that from the average pace, which hides any hard work inside an easy row.
          </li>
          <li>Only work time counts. Rest between intervals is left out.</li>
          <li>Results logged within {SAME_SESSION_GAP_HOURS} hours of each other are one session.</li>
          <li>
            A session is <strong>high intensity</strong> with at least {HIGH_MIN_SECONDS / 60} minutes in TR or AN, and{' '}
            <strong>threshold</strong> with at least {THRESHOLD_MIN_SECONDS / 60} minutes in AT or above. Both count as
            hard. These cut-offs are this app's convention, not a published standard.
          </li>
          <li>
            A hard session is flagged when it starts well inside the recovery time of the hard session before it:{' '}
            {RECOVERY_HOURS.threshold} h after a threshold session, {RECOVERY_HOURS.high} h after a high-intensity one,
            the time heart-rate variability takes to return to baseline (Stanley, Peake &amp; Buchheit 2013,{' '}
            <em>Sports Med</em> 43:1259). Coaches do sometimes stack hard days on purpose; the flag only shows where it
            happened.
          </li>
          <li>
            More than {MAX_HARD_PER_7_DAYS} hard sessions in 7 days is flagged because athletes who train every day
            typically do two or three a week (Seiler 2010, <em>Int J Sports Physiol Perform</em> 5:276).
          </li>
          <li>
            The Logbook only holds what was logged on a Concept2 machine. Water sessions, weights and other training
            are missing here.
          </li>
        </ul>
      </details>
    </div>
  )
}

export interface TrainingReviewProps {
  fit: FittedProfile | null
  concept2: Concept2State
  targets: PhaseTargets
}

// In development, /logbook?sample shows a made-up month without a Logbook.
const SAMPLE = import.meta.env.DEV && new URLSearchParams(location.search).has('sample')

export function TrainingReview({ fit, concept2, targets }: TrainingReviewProps) {
  const connected =
    concept2.status === 'connected' || concept2.status === 'uploading' || concept2.status === 'upload-done'
  // What the calendar shows: the latest weeks, or one earlier month (and any
  // weeks added before it). Only that stretch is read from the Logbook.
  const [view, setView] = useState<{ weeks: number; month: { year: number; month: number } | null }>({
    weeks: REVIEW_WEEKS,
    month: null,
  })
  const end = useMemo(
    () => (view.month ? monthWindow(view.month.year, view.month.month, new Date()).end : undefined),
    [view.month],
  )
  const { state, refresh } = useLoggedResults(connected && !!fit && !SAMPLE, view.weeks, end)
  const navigation = {
    end,
    month: view.month,
    onShowEarlier: (more: number) => setView((v) => ({ ...v, weeks: v.weeks + more })),
    onGoToMonth: (year: number, month: number) => {
      const today = new Date()
      // A month still to come is this month.
      const ahead = year > today.getFullYear() || (year === today.getFullYear() && month > today.getMonth())
      const m = ahead ? { year: today.getFullYear(), month: today.getMonth() } : { year, month }
      setView({ weeks: monthWindow(m.year, m.month, today).weeks, month: m })
    },
    onGoToToday: () => setView({ weeks: REVIEW_WEEKS, month: null }),
  }
  // A new month starts the day choice afresh.
  const viewKey = view.month ? `${view.month.year}-${view.month.month}` : 'latest'

  const sample = useMemo(() => {
    if (!SAMPLE || !fit) return null
    const now = new Date()
    return { results: sampleLoggedResults(fit, now), now }
  }, [fit])

  if (!fit) return <p className="error">Enter your 2K on the Profile tab first: the zones come from it.</p>
  if (sample) return <TrainingReviewReport key={viewKey} results={sample.results} fit={fit} now={sample.now} targets={targets} weeks={view.weeks} {...navigation} />

  if (concept2.status === 'unconfigured') {
    return (
      <p className="hint">
        Concept2 Logbook integration isn't configured. Set <code>VITE_CONCEPT2_*</code> in <code>.env.local</code>.
      </p>
    )
  }
  if (!connected) {
    return (
      <>
        <p className="hint">Connect your Concept2 Logbook and this tab reads your training from it.</p>
        <ul className="empty-what">
          <li><strong>Totals</strong> for the weeks shown: sessions, time, distance and how many sessions were hard.</li>
          <li><strong>Time in each zone</strong>, set beside the target mix for each training block.</li>
          <li><strong>What stands out</strong>: hard sessions rowed too close together, or too many in seven days.</li>
        </ul>
        <button
          type="button"
          className="view-primary-btn empty-what-action"
          onClick={concept2.connect}
          disabled={concept2.status === 'connecting'}
        >
          {concept2.status === 'connecting' ? 'Redirecting…' : 'Connect Concept2 Logbook'}
        </button>
        {concept2.error && <p className="error">{concept2.error}</p>}
      </>
    )
  }
  if (state.status === 'error') {
    return (
      <>
        <p className="error">Could not read your Logbook. {state.error}</p>
        <button type="button" className="share-button" onClick={refresh}>Try again</button>
      </>
    )
  }
  if (state.status !== 'ready') {
    const progress = state.status === 'loading' && state.total > 0 ? ` ${state.done} of ${state.total} results` : ''
    return <p className="hint" role="status">Reading your Logbook…{progress}</p>
  }
  return (
    <>
      <div className="review-period">
        <span>Read from your Logbook</span>
        <button type="button" className="pm5-link" onClick={refresh}>Refresh</button>
      </div>
      <TrainingReviewReport
        results={state.results}
        fit={fit}
        now={state.now}
        targets={targets}
        weeks={state.weeks}
        loadingEarlier={state.loadingMore}
        {...navigation}
        key={viewKey}
      />
    </>
  )
}
