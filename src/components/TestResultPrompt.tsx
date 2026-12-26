import { useState } from 'react'
import { localDate, type PlannedTest } from '../model/plan'
import { formatSplit, formatTime, parseTime } from '../lib/time'

/** How a 6K is used by a profile that is a 2K and a tier. */
export type TestResultUse = 'fromTests' | 'anchor'

/** What the prompt needs to know about the profile, and how it changes it. */
export interface TestProfile {
  /** True when the profile is "From my tests" (a 2K and a 6K). */
  fromTests: boolean
  /** The tier the profile uses when it is not from tests. */
  tierLabel: string
  /** The profile's 2K, or NaN when there is none yet. */
  twoKSeconds: number
  apply: (meters: 2000 | 6000, seconds: number, use: TestResultUse) => void
}

// Times no rower's test falls outside: 1:15 to 3:45 per 500 m.
const SPLIT_RANGE = [75, 225]

const dayName = (iso: string) =>
  localDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

/**
 * Shown once a planned 2K or 6K test has come round: the rower enters the
 * time and the profile, and with it every target in the plan, is updated.
 */
export function TestResultPrompt({
  test,
  today,
  profile,
  loggedSeconds,
  onDone,
}: {
  test: PlannedTest
  today: string
  profile: TestProfile
  /** The time of a matching piece in the rower's Logbook that day, if one was found. */
  loggedSeconds?: number
  /** Called with what to tell the rower, or null when they skipped it. */
  onDone: (message: string | null) => void
}) {
  const [typed, setTyped] = useState<string | null>(null)
  const name = test.meters === 2000 ? '2K' : '6K'
  const pieces = test.meters / 500
  // The Logbook's time fills the field until the rower types their own.
  const text = typed ?? (loggedSeconds ? formatTime(loggedSeconds) : '')
  const seconds = parseTime(text)
  const split = seconds / pieces
  const sensible = isFinite(seconds) && split >= SPLIT_RANGE[0] && split <= SPLIT_RANGE[1]
  const has2K = isFinite(profile.twoKSeconds) && profile.twoKSeconds > 0
  // "From my tests" needs the 6K to be slower per 500 m than the 2K.
  const fadeOk = test.meters === 2000 || !has2K || seconds > 3 * profile.twoKSeconds
  // A 6K, and a profile that is a 2K with a tier: there are two ways to use it.
  const choose = test.meters === 6000 && !profile.fromTests

  const use = (how: TestResultUse) => {
    profile.apply(test.meters, seconds, how)
    onDone(
      `Profile updated with your ${name} of ${formatTime(seconds)} (${formatSplit(split)} /500m). ` +
        'Every target in the plan now uses it.',
    )
  }

  let problem: string | null = null
  if (text.trim() !== '' && !sensible) problem = `Enter your ${name} time as minutes and seconds, such as ${test.meters === 2000 ? '7:05.4' : '22:40.0'}.`
  else if (sensible && !fadeOk && profile.fromTests) {
    problem = `That is a faster split than your 2K of ${formatTime(profile.twoKSeconds)}, so the two cannot be used together. Check the time, or update your 2K on the Profile tab first.`
  }

  return (
    <form
      className="plan-test-ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (sensible && !problem && !choose) use('fromTests')
      }}
    >
      <p>
        <strong>
          {test.date === today ? `Your plan has a ${name} test today.` : `You had a ${name} test on ${dayName(test.date)}.`}
        </strong>{' '}
        {test.date === today ? 'Once you have rowed it, enter' : 'Enter'} your time to bring your profile and every target
        split up to date.
        {loggedSeconds !== undefined && typed === null && ` Your Concept2 Logbook has a ${name} of ${formatTime(loggedSeconds)} that day.`}
      </p>
      <label className="plan-test-time">
        <span>{name} time</span>
        <input
          type="text"
          inputMode="decimal"
          value={text}
          onChange={(e) => setTyped(e.target.value)}
          placeholder={test.meters === 2000 ? '7:05.4' : '22:40.0'}
        />
        {sensible && <span className="plan-test-split">{formatSplit(split)} /500m</span>}
      </label>
      {problem && <p className="error" role="alert">{problem}</p>}
      {choose && (
        <p className="hint">
          Your profile is a 2K with the {profile.tierLabel} tier, which assumes an average fade from 2K to 6K.{' '}
          <strong>Use it with my 2K</strong> switches to <em>From my tests</em> and fits your own fade from the two
          results. That is best when the 2K is recent too. <strong>Work from this 6K alone</strong> keeps the tier and
          replaces the 2K as the result your profile is built on.
        </p>
      )}
      <div className="seg-controls">
        {choose ? (
          <>
            <button
              type="button"
              className="view-primary-btn"
              disabled={!sensible || !has2K || !fadeOk}
              title={sensible && has2K && !fadeOk ? 'This 6K is a faster split than your 2K, so the two cannot be used together.' : undefined}
              onClick={() => use('fromTests')}
            >
              Use it with my 2K
            </button>
            <button type="button" className="select-btn" disabled={!sensible} onClick={() => use('anchor')}>
              Work from this 6K alone
            </button>
          </>
        ) : (
          <button type="submit" className="view-primary-btn" disabled={!sensible || problem !== null}>
            Update my profile
          </button>
        )}
        <button type="button" className="select-btn" onClick={() => onDone(null)}>Skip</button>
      </div>
    </form>
  )
}
