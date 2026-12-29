import { useMemo, useState } from 'react'
import { TRAINING_ZONES, type FittedProfile, type TrainingZone } from '../model/pacing'
import { PHASE_LABEL, TRAINING_PHASES, type PhaseTargets, type TrainingPhase } from '../model/review'
import { addDays, daysBetween, hoursMinutes, isIsoDate, localDate, mondayOf, sessionLoad, todayIso, zoneShares, type SessionLoad } from '../model/plan'
import { workoutFromShorthand } from '../model/shorthand'
import {
  ATR_BACK_PAIN_PIECE_MINUTES,
  ATR_DEFAULT_PIECE_MINUTES,
  ATR_DEFAULT_SESSION_MINUTES,
  ATR_MAX_PIECE_MINUTES,
  ATR_MIN_PIECE_MINUTES,
  ATR_MAX_SESSION_MINUTES,
  ATR_MAX_SESSIONS,
  ATR_MIN_SESSION_MINUTES,
  ATR_MAX_CYCLE_WEEKS,
  ATR_MAX_WEEKS,
  ATR_MIN_SESSIONS,
  ATR_MIN_WEEKS,
  atrCycles,
  atrMidTests,
  atrRecommendedCycleWeeks,
  ATR_USUAL_CYCLE_WEEKS,
  builderToText,
  emptyWeek,
  generateAtrPlan,
  hasSessions,
  RCA_STAGES,
  STEADY_VARIATIONS,
  type AtrOptions,
  type BuilderPlan,
  type BuilderWeek,
  type FinalDay,
  type MidTest,
  type SteadyVariation,
} from '../model/planBuilder'
import { SessionChip, ShareBar } from './TrainingPlanView'
import { IsoDateInput } from './IsoDateInput'
import { checkPlan, type PlanFlag } from '../model/planCheck'
import { HIGH_MIN_SECONDS, MAX_HARD_PER_7_DAYS, THRESHOLD_MIN_SECONDS } from '../model/review'

export interface PlanBuilderProps {
  fit: FittedProfile | null
  targets: PhaseTargets
  /** The plan to start from: the current one, or empty weeks. */
  initial: BuilderPlan
  /** Session texts offered as the coach types: their saved workouts as shorthand. */
  library: string[]
  /** Save the plan. May resolve to an error message, in which case the builder stays open. */
  onSave: (text: string) => Promise<string | null> | void
  /** What the save button says; the default is "Save plan". */
  saveLabel?: string
  /** Remove the saved plan altogether and leave the builder. */
  onDelete: () => void
  onCancel: () => void
  now?: Date
}

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6].map((i) =>
  // 4 January 2027 is a Monday.
  new Date(2027, 0, 4 + i).toLocaleDateString(undefined, { weekday: 'long' }),
)
const shortDay = (iso: string) => localDate(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })
const dayMonth = (iso: string) => localDate(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

const STEADY_VARIETY_LABELS: [SteadyVariation, string][] = [
  ['rate', 'Rate steps'],
  ['drills', 'Technical drills'],
  ['distance', 'Pieces by distance'],
]

const ALWAYS_OFFERED = ['2k test', '6k test', '1k test', 'Weights', 'Rest']

/** What one session text is: a workout (with this rower's load), or plain text. */
interface Reading {
  isWorkout: boolean
  load: SessionLoad | null
}

// Each distinct text is read and paced once per profile, however often the
// builder redraws while the coach types.
const readings = new WeakMap<object, Map<string, Reading>>()
const NO_PROFILE = {}

function readSession(text: string, fit: FittedProfile | null): Reading {
  const owner = fit ?? NO_PROFILE
  let map = readings.get(owner)
  if (!map) readings.set(owner, (map = new Map()))
  const key = text.trim()
  let r = map.get(key)
  if (!r) {
    const workout = workoutFromShorthand(key)
    r = { isWorkout: !!workout, load: workout && fit ? sessionLoad(workout, fit) : null }
    map.set(key, r)
  }
  return r
}

const KIND_WORD = { threshold: 'threshold', high: 'high-intensity' } as const

/** A recovery flag in words, with days counted from the plan's first Monday. */
function flagText(flag: PlanFlag, start: string): { title: string; body: string } {
  const day = (n: number) => localDate(addDays(start, n)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
  if (flag.kind === 'density') {
    return {
      title: `${flag.count} hard sessions in 7 days`,
      body: `From ${day(flag.fromDay)} to ${day(flag.toDay)}. Athletes who train every day typically do two, at most ${MAX_HARD_PER_7_DAYS}, a week.`,
    }
  }
  const { first, second, neededHours } = flag
  const recovery = `Recovery from ${KIND_WORD[first.kind]} work takes ${neededHours === 48 ? 'at least 48 hours' : 'about 24 hours'}.`
  if (flag.gapHours === 0) {
    return {
      title: `${day(second.day)}: two hard sessions on one day`,
      body: `${first.text} and ${second.text}. ${recovery}`,
    }
  }
  return {
    title: `${day(second.day)}: hard session ${flag.gapHours} hours after the last one`,
    body: `${second.text} follows ${first.text} on ${day(first.day)}. ${recovery}`,
  }
}

const TEST_NAME = { '2k test': '2K', '6k test': '6K' } as const

function cycleText(guide: AtrOptions): string {
  const cycles = atrCycles(guide.weeks, guide.cycleWeeks)
  const one = (c: (typeof cycles)[number]) =>
    `${c.accumulation} accumulation, ${c.transmutation} transmutation, ${c.realization} realization`
  if (cycles.length === 1) return `One cycle. Weeks: ${one(cycles[0])}.`
  const tests = atrMidTests(cycles.length, guide.finalDay, guide.midTest)
  const ends = tests.every((t) => t === null)
    ? 'The earlier ones end on a taper week with no test.'
    : `The earlier ones end on a test: ${tests.map((t) => TEST_NAME[t!]).join(', then ')}.`
  return `${cycles.length} cycles. ${ends} Weeks: ${cycles.map(one).join('; then ')}.`
}

export function PlanBuilder({ fit, targets, initial, library, onSave, saveLabel = 'Save plan', onDelete, onCancel, now }: PlanBuilderProps) {
  const [plan, setPlan] = useState<BuilderPlan>(initial)
  const [opened] = useState(() => builderToText(initial))
  const dirty = builderToText(plan) !== opened

  // The guide's answers. It starts as ten weeks: from the coming Monday
  // (today, on a Monday) to the Saturday of the tenth week. The longest cycle is the guide's own suggestion
  // for the dates until the coach types one.
  const firstMonday = () => {
    const today = todayIso(now)
    return mondayOf(today) === today ? today : addDays(mondayOf(today), 7)
  }
  const [startDate, setStartDate] = useState(firstMonday)
  const [answers, setAnswers] = useState<Omit<AtrOptions, 'weeks'>>(() => ({
    endDate: addDays(firstMonday(), 9 * 7 + 5),
    sessionsPerWeek: 6,
    restDay: 6,
    finalDay: '2k test',
    midTest: 'alternate',
    maxSessionMinutes: ATR_DEFAULT_SESSION_MINUTES,
    maxPieceMinutes: ATR_DEFAULT_PIECE_MINUTES,
    steadyVariety: STEADY_VARIATIONS,
  }))
  const datesOk = isIsoDate(startDate) && isIsoDate(answers.endDate)
  // Whole weeks, Monday to Sunday, from the week of the first day to the week of the last.
  const weeks = datesOk ? daysBetween(mondayOf(startDate), mondayOf(answers.endDate)) / 7 + 1 : NaN
  const weeksOk = weeks >= ATR_MIN_WEEKS && weeks <= ATR_MAX_WEEKS
  const suggestedCycle = weeksOk ? atrRecommendedCycleWeeks(weeks) : ATR_USUAL_CYCLE_WEEKS
  const guide: AtrOptions = { ...answers, weeks, cycleWeeks: answers.cycleWeeks ?? suggestedCycle }
  // A Rowing Canada stage, when the sessions a week were taken from one.
  const [stageId, setStageId] = useState('')
  const stage = RCA_STAGES.find((s) => s.id === stageId)
  const guideOk =
    weeksOk &&
    guide.cycleWeeks! >= ATR_MIN_WEEKS && guide.cycleWeeks! <= ATR_MAX_CYCLE_WEEKS &&
    guide.sessionsPerWeek >= ATR_MIN_SESSIONS && guide.sessionsPerWeek <= ATR_MAX_SESSIONS &&
    guide.maxSessionMinutes! >= ATR_MIN_SESSION_MINUTES && guide.maxSessionMinutes! <= ATR_MAX_SESSION_MINUTES &&
    guide.maxPieceMinutes! >= ATR_MIN_PIECE_MINUTES && guide.maxPieceMinutes! <= ATR_MAX_PIECE_MINUTES
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const save = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const error = await onSave(builderToText(plan))
      if (error) setSaveError(error)
    } finally {
      setSaving(false)
    }
  }

  // Each distinct text is read and paced once, and kept while the profile stays the same.
  const read = (text: string) => readSession(text, fit)

  const editWeek = (w: number, change: (week: BuilderWeek) => BuilderWeek) =>
    setPlan((p) => ({ ...p, weeks: p.weeks.map((week, i) => (i === w ? change(week) : week)) }))
  const editDay = (w: number, d: number, change: (sessions: string[]) => string[]) =>
    editWeek(w, (week) => ({ ...week, days: week.days.map((s, i) => (i === d ? change(s) : s)) }))

  const fill = () => {
    if (!guideOk) return
    if (hasSessions(plan) && !confirm('Replace the sessions below with a new plan from the guide?')) return
    setPlan(generateAtrPlan(guide, fit ? { targets, zonesOf: (text) => readSession(text, fit).load?.zones ?? null } : undefined))
  }

  const cancel = () => {
    if (dirty && !confirm('Leave the builder without saving your changes?')) return
    onCancel()
  }

  const copyRows = async () => {
    try {
      await navigator.clipboard.writeText(builderToText(plan))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard refused: nothing to show, the button simply does not change.
    }
  }

  // Hard sessions too close together or too many in a week, by the Review tab's rules.
  const flags = useMemo(() => (fit ? checkPlan(plan, (text) => readSession(text, fit).load?.zones ?? null) : []), [plan, fit])

  const number = (v: string) => (v === '' ? NaN : Number(v))

  return (
    <div className="plan-builder">
      <div className="plan-head">
        <h3>Plan builder</h3>
        <span className="plan-nav">
          <button type="button" className="view-secondary-btn" onClick={cancel}>Cancel</button>
          <button type="button" className="view-primary-btn" onClick={save} disabled={!hasSessions(plan) || saving}>
            {saving ? 'Saving…' : saveLabel}
          </button>
        </span>
      </div>

      {saveError && <p className="error" role="alert">Not saved. {saveError}</p>}

      <details className="plan-guide" open={!hasSessions(initial) || undefined}>
        <summary>ATR guide: lay out a plan that builds to a test or race</summary>
        <p className="hint">
          Block periodization builds to a test or a race in three blocks: <strong>accumulation</strong> (volume),{' '}
          <strong>transmutation</strong> (race fitness) and <strong>realization</strong> (taper). One run through the
          three is a cycle. A plan longer than the longest cycle you allow, such as a whole winter, is split into
          several cycles, and each can end on a test so rowers can bring their profile up to date. Answer these and
          the guide sets out the blocks and fills each week. Then change anything you like below.
        </p>
        <div className="plan-guide-fields">
          <label className="field">
            <span>First day</span>
            <IsoDateInput label="first day" value={startDate} max={answers.endDate} onChange={setStartDate} />
          </label>
          <label className="field">
            <span>Final test (or race) day</span>
            <IsoDateInput label="final day" value={answers.endDate} min={startDate} onChange={(v) => setAnswers({ ...answers, endDate: v })} />
          </label>
          <label className="field">
            <span>Longest cycle, weeks ({ATR_MIN_WEEKS} to {ATR_MAX_CYCLE_WEEKS})</span>
            <input
              type="number"
              min={ATR_MIN_WEEKS}
              max={ATR_MAX_CYCLE_WEEKS}
              value={isNaN(guide.cycleWeeks!) ? '' : guide.cycleWeeks}
              onChange={(e) => setAnswers({ ...answers, cycleWeeks: number(e.target.value) })}
            />
            {answers.cycleWeeks !== undefined && weeksOk && answers.cycleWeeks !== suggestedCycle && (
              <button
                type="button"
                className="link-button"
                onClick={() => setAnswers({ ...answers, cycleWeeks: undefined })}
              >
                Use the suggested {suggestedCycle}
              </button>
            )}
          </label>
          <label className="field">
            <span>Rowing Canada stage (optional)</span>
            <select
              value={stageId}
              onChange={(e) => {
                const next = RCA_STAGES.find((s) => s.id === e.target.value)
                setStageId(next?.id ?? '')
                if (next) setAnswers({ ...answers, sessionsPerWeek: next.preset })
              }}
            >
              <option value="">Not set</option>
              {RCA_STAGES.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Erg sessions a week ({ATR_MIN_SESSIONS} to {ATR_MAX_SESSIONS})</span>
            <input
              type="number"
              min={ATR_MIN_SESSIONS}
              max={ATR_MAX_SESSIONS}
              value={isNaN(guide.sessionsPerWeek) ? '' : guide.sessionsPerWeek}
              onChange={(e) => setAnswers({ ...answers, sessionsPerWeek: number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Longest session, minutes ({ATR_MIN_SESSION_MINUTES} to {ATR_MAX_SESSION_MINUTES})</span>
            <input
              type="number"
              min={ATR_MIN_SESSION_MINUTES}
              max={ATR_MAX_SESSION_MINUTES}
              step={5}
              value={isNaN(guide.maxSessionMinutes!) ? '' : guide.maxSessionMinutes}
              onChange={(e) => setAnswers({ ...answers, maxSessionMinutes: number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Longest steady piece in a session of an hour or more, minutes ({ATR_MIN_PIECE_MINUTES} to {ATR_MAX_PIECE_MINUTES})</span>
            <input
              type="number"
              min={ATR_MIN_PIECE_MINUTES}
              max={ATR_MAX_PIECE_MINUTES}
              step={5}
              value={isNaN(guide.maxPieceMinutes!) ? '' : guide.maxPieceMinutes}
              onChange={(e) => setAnswers({ ...answers, maxPieceMinutes: number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Rest day</span>
            <select value={guide.restDay} onChange={(e) => setAnswers({ ...answers, restDay: Number(e.target.value) })}>
              {WEEKDAYS.map((name, i) => <option key={i} value={i}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>On the final day</span>
            <select value={guide.finalDay} onChange={(e) => setAnswers({ ...answers, finalDay: e.target.value as FinalDay })}>
              <option value="2k test">2K test</option>
              <option value="6k test">6K test</option>
              <option value="1k test">1K test</option>
              <option value="Race">Race (2000 m)</option>
              <option value="1k race">Race (1000 m, masters)</option>
            </select>
          </label>
          <label className="field">
            <span>At the end of each earlier cycle</span>
            <select
              value={guide.midTest}
              disabled={!guideOk || atrCycles(guide.weeks, guide.cycleWeeks).length === 1}
              onChange={(e) => setAnswers({ ...answers, midTest: e.target.value as MidTest })}
            >
              <option value="alternate">A test, 2K and 6K in turn</option>
              <option value="2k test">A 2K test</option>
              <option value="6k test">A 6K test</option>
              <option value="none">No test</option>
            </select>
          </label>
        </div>
        <fieldset className="plan-guide-variety">
          <legend>Change up the UT2 rows with</legend>
          {STEADY_VARIETY_LABELS.map(([kind, label]) => (
            <label key={kind}>
              <input
                type="checkbox"
                className="seg-checkbox"
                checked={!!guide.steadyVariety?.includes(kind)}
                disabled={kind === 'distance' && !fit}
                onChange={(e) =>
                  setAnswers({
                    ...answers,
                    steadyVariety: STEADY_VARIATIONS.filter((v) => (v === kind ? e.target.checked : guide.steadyVariety?.includes(v))),
                  })
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
        <p className="hint">
          The ticked ways are taken in turn through each week's easy rows; with none ticked, every row is plain steady
          rowing. All of them are the same UT2 work at the same target split. Rate steps go 5 minutes at rate 18, 3 at
          20 and 2 at 22, over and over. Drills are 2 minutes at rate 18 at every 10-minute mark, a different drill
          each time, shown to the rower in square brackets; row them light and ignore the split. Pieces by distance
          are the nearest 500 m to the piece's minutes at {fit ? 'your' : "the rower's"} UT2 pace{fit ? '' : ', so they need a profile'}.
          Steady rowing around a harder set, and the week of a test, stay plain.
        </p>
        {stage && (
          <p className="hint">
            Rowing Canada's athlete development pathway puts {stage.name} at {stage.sessions[0]} to {stage.sessions[1]}{' '}
            rows or ergs a week ({stage.hours}), with {stage.strength}, {stage.cross} and {stage.peaks}.{stage.who ? ` Typically ${stage.who}.` : ''} The guide starts
            you at {stage.preset} sessions{stage.sessions[1] > ATR_MAX_SESSIONS ? `, the most it lays out` : ''}; change
            the number if you like. It counts water sessions too, so plan fewer ergs in weeks on the water. Strength and
            cross-training are not planned here.
          </p>
        )}
        <p className="hint">
          In a session of an hour or more, steady rowing is written in pieces with a minute's break between them, to
          stand up and straighten the back. A shorter session is left in one piece.
          World Rowing's 2021 guidance on low back pain links erg sessions of more than 30 minutes without a break to a
          higher risk of back pain.
        </p>
        {guide.maxPieceMinutes! > ATR_BACK_PAIN_PIECE_MINUTES && guide.maxPieceMinutes! <= ATR_MAX_PIECE_MINUTES && (
          <ul className="review-flags">
            <li>
              <strong>Pieces of up to {guide.maxPieceMinutes} minutes without a break may raise the risk of low back pain</strong>
              <span>
                In surveys of rowers, erg pieces longer than {ATR_BACK_PAIN_PIECE_MINUTES} minutes without a break go with
                more back pain, and studies of hour-long erg rows find the lower back flexing further as it tires. This
                is an association, not a proven limit. The risk matters most for rowers who have had back pain before.
              </span>
            </li>
          </ul>
        )}
        {guideOk ? (
          <p className="plan-guide-layout">
            {guide.weeks} weeks, starting Monday {dayMonth(mondayOf(startDate))}. {cycleText(guide)}
            {answers.cycleWeeks === undefined && guide.weeks > ATR_MAX_CYCLE_WEEKS &&
              ` The longest cycle is set to ${suggestedCycle} weeks, which gives cycles of about ${ATR_USUAL_CYCLE_WEEKS}; change it if you want them longer or shorter.`}
          </p>
        ) : (
          <p className="error">
            {!datesOk
              ? 'Enter the first day and the final day as real dates, written year-month-day: 2027-01-31.'
              : weeks < ATR_MIN_WEEKS
                ? `The guide needs at least ${ATR_MIN_WEEKS} weeks, counting the week of the first day and the week of the final day. Move one of the dates.`
                : weeks > ATR_MAX_WEEKS
                  ? `That is ${weeks} weeks. The guide lays out ${ATR_MAX_WEEKS} at most: move the first day later, or plan the year in two parts.`
                  : 'Check the longest cycle, the sessions a week and the longest session.'}
          </p>
        )}
        <div className="seg-controls">
          <button type="button" className="select-btn" onClick={fill} disabled={!guideOk}>Fill the plan</button>
        </div>
        <p className="hint">
          The sessions it writes are common rowing sessions for each block, growing week by week. They are a starting
          point, not a published programme.{' '}
          {fit
            ? `Each week is then fitted to the block's target from your Profile tab. Reps are added to or taken off the UT1, AT, TR and AN sets to match the target's mix, and a zone the week lacks is added as a short set. Easy rowing is added to the easy rows, then as steady rowing around the main set on harder days: up to 30 minutes before it, and beyond that 20 minutes before and the rest after. No session goes past the longest you allow, and a week is never made shorter than first written. Test weeks are left as they are.`
            : `Add a result on the Profile tab and the guide will also fit each week's time in zone to the block's target.`}{' '}
          Each week below shows how its time in zone compares with the target.
        </p>
      </details>

      <label className="field plan-start">
        <span>First week starts (Monday)</span>
        <IsoDateInput
          label="first week"
          value={plan.start}
          onChange={(v) => {
            if (isIsoDate(v)) setPlan({ ...plan, start: mondayOf(v) })
          }}
        />
      </label>

      {plan.weeks.map((week, w) => {
        const monday = addDays(plan.start, w * 7)
        const zones: Record<TrainingZone, number> = { UT2: 0, UT1: 0, AT: 0, TR: 0, AN: 0 }
        let work = 0
        let other = 0
        for (const text of week.days.flat()) {
          if (text.trim() === '') continue
          const r = read(text)
          if (!r.load) {
            other++
            continue
          }
          for (const z of TRAINING_ZONES) {
            zones[z] += r.load.zones[z]
            work += r.load.zones[z]
          }
        }
        const shares = zoneShares(zones)
        const target = week.block ? targets[week.block] : null
        return (
          <section className="plan-bweek" key={w} aria-label={`Week ${w + 1}`}>
            <div className="plan-head">
              <h3>
                Week {w + 1} <span className="plan-bweek-dates">{dayMonth(monday)} to {dayMonth(addDays(monday, 6))}</span>
              </h3>
              <select
                className="plan-bweek-block"
                value={week.block ?? ''}
                aria-label={`Block for week ${w + 1}`}
                onChange={(e) => editWeek(w, (wk) => ({ ...wk, block: (e.target.value || null) as TrainingPhase | null }))}
              >
                <option value="">No block</option>
                {TRAINING_PHASES.map((p) => <option key={p} value={p}>{PHASE_LABEL[p]}</option>)}
              </select>
              <span className="plan-nav">
                <button
                  type="button"
                  className="select-btn"
                  title="Add a copy of this week after it"
                  onClick={() =>
                    setPlan((p) => ({
                      ...p,
                      weeks: [...p.weeks.slice(0, w + 1), { block: week.block, days: week.days.map((d) => [...d]) }, ...p.weeks.slice(w + 1)],
                    }))
                  }
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="select-btn"
                  title={plan.weeks.length === 1 ? 'Clear this week' : undefined}
                  onClick={() => {
                    if (week.days.flat().some((s) => s.trim() !== '') && !confirm(`Remove week ${w + 1} and its sessions?`)) return
                    // The only week left is emptied, since a plan has at least one.
                    setPlan((p) => ({ ...p, weeks: p.weeks.length === 1 ? [emptyWeek()] : p.weeks.filter((_, i) => i !== w) }))
                  }}
                >
                  Remove
                </button>
              </span>
            </div>

            <ol className="plan-bdays">
              {week.days.map((sessions, d) => {
                const date = addDays(monday, d)
                return (
                  <li key={d} className="plan-bday">
                    <span className="plan-agenda-date">{shortDay(date)}</span>
                    <div className="plan-bsessions">
                      {sessions.map((text, i) => {
                        const r = text.trim() === '' ? null : read(text)
                        return (
                          <div className="plan-bsession" key={i}>
                            <input
                              type="text"
                              value={text}
                              spellCheck={false}
                              placeholder="4 x 2k / 5' AT r24, or any text"
                              aria-label={`${WEEKDAYS[d]} week ${w + 1}, session ${i + 1}`}
                              autoFocus={text === ''}
                              onChange={(e) => editDay(w, d, (s) => s.map((t, j) => (j === i ? e.target.value : t)))}
                            />
                            <select
                              className="plan-bpick"
                              value=""
                              aria-label={`Choose a session for ${WEEKDAYS[d]} week ${w + 1}, session ${i + 1}`}
                              title="Choose from your workouts"
                              onChange={(e) => {
                                const picked = e.target.value
                                if (picked) editDay(w, d, (s) => s.map((t, j) => (j === i ? picked : t)))
                              }}
                            >
                              <option value="">Choose…</option>
                              {library.length > 0 && (
                                <optgroup label="Your workouts">
                                  {library.map((t) => <option key={t} value={t}>{t}</option>)}
                                </optgroup>
                              )}
                              <optgroup label="Other">
                                {ALWAYS_OFFERED.map((t) => <option key={t} value={t}>{t}</option>)}
                              </optgroup>
                            </select>
                            <span className="plan-bread">
                              {r?.load ? (
                                <SessionChip load={r.load} />
                              ) : r?.isWorkout ? (
                                <span className="zone-chip plan-chip-test" title="Read as an erg workout">erg</span>
                              ) : r ? (
                                <span className="plan-bread-text" title="Not workout shorthand: shown to rowers as written">text</span>
                              ) : null}
                            </span>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              aria-label={`Remove ${text || 'session'}`}
                              title="Remove session"
                              onClick={() => editDay(w, d, (s) => s.filter((_, j) => j !== i))}
                            >
                              ×
                            </button>
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        className="link-button plan-badd"
                        aria-label={`Add a session on ${WEEKDAYS[d]} of week ${w + 1}`}
                        onClick={() => editDay(w, d, (s) => [...s, ''])}
                      >
                        + session
                      </button>
                    </div>
                  </li>
                )
              })}
            </ol>

            {flags.some((f) => f.week === w) && (
              <ul className="review-flags plan-bflags">
                {flags.filter((f) => f.week === w).map((f, i) => {
                  const t = flagText(f, plan.start)
                  return (
                    <li key={i}>
                      <strong>{t.title}</strong>
                      <span>{t.body}</span>
                    </li>
                  )
                })}
              </ul>
            )}

            {work > 0 && (
              <div className="plan-check plan-bcheck">
                <p className="plan-check-total">
                  {hoursMinutes(work)} of erg work
                  {other > 0 && `, plus ${other} other ${other === 1 ? 'entry' : 'entries'}`}
                </p>
                <div className="review-compare">
                  <span className="review-compare-you">Plan</span>
                  <ShareBar shares={shares} label="Plan" />
                  {target && (
                    <>
                      <span>Target</span>
                      <ShareBar shares={target} label="Target" />
                    </>
                  )}
                </div>
                <p className="plan-bcheck-numbers">
                  {TRAINING_ZONES.map((z) => (
                    <span key={z}>
                      <span className={`zone-text-${z.toLowerCase()}`}>{z}</span> {shares[z]}%
                      {target && <span className="plan-bcheck-target"> ({target[z]}%)</span>}
                    </span>
                  ))}
                </p>
              </div>
            )}
          </section>
        )
      })}

      <p className="hint">
        The bars show each week's erg work time by zone (rests left out){fit ? ', at your own predicted splits' : ''}, with the
        block's target in brackets. A session marked <em>text</em> is not workout shorthand, so rowers see it as written
        and it is not counted.
        {!fit && ' Enter a 2K on the Profile tab to see the zone check.'}
      </p>
      {fit && (
        <p className="hint">
          A week is flagged when hard sessions fall too close together, or when more than {MAX_HARD_PER_7_DAYS} fall
          in seven days. A session counts as hard with at least {THRESHOLD_MIN_SECONDS / 60} minutes in AT or above
          (threshold), or at least {HIGH_MIN_SECONDS / 60} minutes in TR or AN (high intensity). The gaps looked for are
          about 24 hours after threshold work and 48 after high intensity, with sessions a day apart taken as 24 hours
          apart. These are the Review tab's rules, and they are guides: a flag is a prompt to look, not a mistake.
        </p>
      )}

      {saveError && <p className="error" role="alert">Not saved. {saveError}</p>}

      <div className="seg-controls">
        <button
          type="button"
          className="select-btn"
          onClick={() => setPlan((p) => ({ ...p, weeks: [...p.weeks, emptyWeek(p.weeks[p.weeks.length - 1]?.block ?? null)] }))}
        >
          + Add a week
        </button>
        <button type="button" className="select-btn" onClick={copyRows} disabled={!hasSessions(plan)}>
          {copied ? 'Copied ✓' : 'Copy rows for a spreadsheet'}
        </button>
        <button
          type="button"
          className="select-btn plan-bdelete"
          onClick={() => {
            if (confirm('Delete the whole plan? This removes every week and session from this browser.')) onDelete()
          }}
        >
          Delete plan
        </button>
        <span className="plan-nav">
          <button type="button" className="view-secondary-btn" onClick={cancel}>Cancel</button>
          <button type="button" className="view-primary-btn" onClick={save} disabled={!hasSessions(plan) || saving}>
            {saving ? 'Saving…' : saveLabel}
          </button>
        </span>
      </div>
    </div>
  )
}
