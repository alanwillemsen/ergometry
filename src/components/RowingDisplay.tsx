import { useEffect, useMemo, useRef, useState } from 'react'
import type { PM5Connection, PM5StrokeRecord, PM5Telemetry } from '../lib/pm5'
import { paceZone } from '../model/pacing'
import { DRIFT_WARN_PCT, driftBaseline, driftSessions, hrTrace, rowDriftMessage, sessionStrokes, workoutDrift } from '../model/drift'
import type { Workout, WorkoutPrediction } from '../model/workouts'
import { advanceTiming, estimateRemaining, startTiming, type TimingReport } from '../model/eta'
import { formatSplit, formatDuration } from '../lib/time'
import { fullscreenSupported } from '../lib/platform'
import { isLightTheme } from '../lib/theme'
import type { Concept2State } from '../lib/concept2State'

export interface RowingDisplayProps {
  workout: Workout
  prediction: WorkoutPrediction
  conn: PM5Connection
  concept2: Concept2State
  // Fastest split still inside the zone, per interval; null where the
  // interval is not a UT2 or UT1 piece. Rowing faster turns the target red.
  maxSplits?: Array<number | null>
  // Training zone each interval's split lands in; falls back to the picked band.
  zones?: string[]
  onClose: () => void
  // Re-program the PM5 with the same workout. Surfaced as the "Restart"
  // button on the DONE screen so the rower doesn't have to back out to
  // PM5Controls to start over.
  onRestart: () => void
}

// Screen Orientation + Wake Lock APIs aren't in this project's lib target.
interface OrientationLock {
  lock?(o: 'landscape'): Promise<void>
  unlock?(): void
}
interface WakeLockSentinel {
  release(): Promise<void>
  addEventListener?(event: 'release', cb: () => void): void
}
interface WakeLockApi {
  request(type: 'screen'): Promise<WakeLockSentinel>
}

// Planned seconds (work + rest) for a single interval, given the predicted
// split for that interval. Only used to size the within-interval slice of
// the progress bar; actual pace may differ from prediction.
function intervalPlannedSeconds(iv: Workout['intervals'][number], split: number): number {
  const work = iv.work.kind === 'duration' ? iv.work.seconds : (iv.work.meters * split) / 500
  const rest = iv.rest.kind === 'duration' ? iv.rest.seconds : 0
  return work + rest
}

// Concept2 workout states 3/8/9 = INTERVAL_REST and its two work→rest
// transitions. All three mean "not rowing the piece right now."
const isRestState = (ws: number | undefined) => ws === 3 || ws === 8 || ws === 9

function timingReport(t: PM5Telemetry, lastInterval: number): TimingReport {
  return {
    elapsedSeconds: t.elapsedSeconds,
    intervalIndex: Math.min(Math.max(0, t.intervalIndex), lastInterval),
    isResting: isRestState(t.workoutState),
  }
}

// Live pace is averaged over this many strokes (about 15 s) so one hard
// stroke does not trip the "faster than max" colour.
const LIVE_PACE_STROKES = 5
// How long into a row with no heart rate the crossed-out heart stays up.
const NO_HR_REMINDER_SECONDS = 20

export function RowingDisplay({ workout, prediction, conn, concept2, maxSplits, zones, onClose, onRestart }: RowingDisplayProps) {
  const [telemetry, setTelemetry] = useState<PM5Telemetry | null>(() => conn.getTelemetry())
  // Per-stroke records so far. They carry heart rate and stroke pace, and
  // live in the connection, so closing and reopening the display loses nothing.
  const [strokes, setStrokes] = useState<PM5StrokeRecord[]>(() => conn.getStrokes())
  // Heart rate once a second on the whole-workout clock, rests included.
  const [heartRates, setHeartRates] = useState(() => conn.getHeartRates())
  const [isFullscreen, setIsFullscreen] = useState(false)
  // In the light theme the display is drawn like the PM5's own LCD, grey with
  // black figures and no colour; in the dark theme it is black. Read once, as
  // the display opens.
  const [lightSkin] = useState(isLightTheme)
  // User-initiated early end. Decouples our "show DONE" decision from the
  // PM5's workoutState so a rower whose plans changed can upload partial
  // splits without rowing the rest. Reset when telemetry resets (a new send
  // to the PM5 zeroes elapsed) and on explicit Restart.
  const [endedEarly, setEndedEarly] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  const lastInterval = workout.intervals.length - 1
  const [timing, setTiming] = useState(() => {
    const t = conn.getTelemetry()
    const report = t ? timingReport(t, lastInterval) : null
    const all = conn.getStrokes()
    const last = all[all.length - 1]
    return startTiming(report, last && last.intervalIndex === report?.intervalIndex ? last.elapsedSeconds : undefined)
  })

  useEffect(() => {
    return conn.onTelemetry((t) => {
      setTelemetry({ ...t })
      setStrokes(conn.getStrokes())
      setHeartRates(conn.getHeartRates())
      setTiming((prev) => advanceTiming(prev, timingReport(t, lastInterval)))
    })
  }, [conn, lastInterval])

  // Fullscreen + landscape lock (landscape lock silently fails on iOS Safari).
  // Exiting fullscreen does NOT close the display — the user may just want to
  // pick a song, then tap to resume. Only explicit × closes it.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    el.requestFullscreen?.().catch(() => {})
    const orientation = (screen as unknown as { orientation?: OrientationLock }).orientation
    orientation?.lock?.('landscape').catch(() => {})

    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement)
    }
    const onKey = (e: KeyboardEvent) => {
      // Only close on Esc when already out of fullscreen — when we're IN
      // fullscreen the browser consumes Esc to exit, and if it also fires a
      // keydown we'd close on the same press the user just used to minimize.
      if (e.key === 'Escape' && !document.fullscreenElement) onCloseRef.current()
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('keydown', onKey)
      orientation?.unlock?.()
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    }
  }, [])

  const enterFullscreen = () => {
    rootRef.current?.requestFullscreen?.().catch(() => {})
    const orientation = (screen as unknown as { orientation?: OrientationLock }).orientation
    orientation?.lock?.('landscape').catch(() => {})
  }

  // Keep the screen awake. The OS/browser drops the lock for several reasons
  // (tab hidden, fullscreen exit on some Android browsers, focus loss); we
  // listen for the sentinel's own 'release' event so our cache doesn't go
  // stale, and re-acquire on every signal that the user is back on the page.
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: WakeLockApi }
    if (!nav.wakeLock) return
    let sentinel: WakeLockSentinel | null = null
    let cancelled = false
    const acquire = async () => {
      if (sentinel || cancelled) return
      if (document.visibilityState !== 'visible') return
      try {
        const s = await nav.wakeLock!.request('screen')
        if (cancelled) { s.release().catch(() => {}); return }
        s.addEventListener?.('release', () => {
          if (sentinel === s) sentinel = null
        })
        sentinel = s
      } catch { /* user denied or API unavailable */ }
    }
    acquire()
    const onSignal = () => { acquire() }
    document.addEventListener('visibilitychange', onSignal)
    document.addEventListener('fullscreenchange', onSignal)
    window.addEventListener('focus', onSignal)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onSignal)
      document.removeEventListener('fullscreenchange', onSignal)
      window.removeEventListener('focus', onSignal)
      sentinel?.release().catch(() => {})
    }
  }, [])

  const totalIntervals = workout.intervals.length
  const rawIdx = telemetry?.intervalIndex ?? 0
  const intervalIdx = Math.min(Math.max(0, rawIdx), totalIntervals - 1)
  const targetSplit =
    prediction.perIntervalSplitsSeconds[intervalIdx] ?? prediction.avgSplitSeconds
  const nextSplit = intervalIdx + 1 < totalIntervals
    ? (prediction.perIntervalSplitsSeconds[intervalIdx + 1] ?? prediction.avgSplitSeconds)
    : null

  // Coaching notes for the current interval, surfaced below the target as a
  // small italic line. The PM5 monitor itself shows live stroke rate, so we
  // don't duplicate it here.
  const intervalNotes = (workout.intervals[intervalIdx]?.notes ?? '').trim()

  const isResting = isRestState(telemetry?.workoutState)
  const showNotes = !isResting && intervalNotes !== ''

  // Phase-aware "what's coming next" line: during work, surface this
  // interval's rest duration so the rower can pace effort; during rest,
  // surface the next interval's split since rest itself is the now.
  const currentRest = workout.intervals[intervalIdx]?.rest
  const currentRestSeconds =
    currentRest?.kind === 'duration' ? currentRest.seconds : 0
  const nextLine: { label: string; value: string } | null = (() => {
    if (isResting) {
      return nextSplit !== null
        ? { label: 'next split', value: formatSplit(nextSplit) }
        : null
    }
    if (currentRestSeconds > 0) {
      return { label: 'next rest', value: formatDuration(currentRestSeconds) }
    }
    return nextSplit !== null
      ? { label: 'next split', value: formatSplit(nextSplit) }
      : null
  })()

  const elapsed = telemetry?.elapsedSeconds ?? 0
  const pmEnded = telemetry?.isEnded ?? false
  const isEnded = pmEnded || endedEarly

  // Zone pieces (UT2 / UT1) get a max split and, with a heart-rate strap, a
  // drift readout against the rower's own heart rate in minutes 15 to 20.
  // The zone the split lands in decides this, so a typed or dragged split in
  // UT2 is treated the same as the UT2 pill.
  const zoned = useMemo(
    () => workout.intervals.map((iv, i) => ({ band: zones?.[i] ?? iv.band, rest: iv.rest })),
    [workout, zones],
  )
  const band = zoned[intervalIdx]?.band
  const isZonePiece = band === 'UT2' || band === 'UT1'
  const maxSplit = isZonePiece ? (maxSplits?.[intervalIdx] ?? null) : null
  const pieceStrokes = useMemo(
    () => strokes.filter((s) => s.intervalIndex === intervalIdx),
    [strokes, intervalIdx],
  )
  // Heart rate is compared across the whole session: this interval plus any
  // same-zone intervals before it that were separated only by short rests.
  const session = useMemo(
    () => driftSessions(zoned).find((g) => g.includes(intervalIdx)),
    [zoned, intervalIdx],
  )
  // The rower's settled heart rate (minutes 15 to 20 of the session), drawn
  // as the level line on the heart-rate trace.
  const hrBaseline = useMemo(
    () =>
      isZonePiece && session
        ? (driftBaseline(
            sessionStrokes(
              strokes,
              session.filter((i) => i <= intervalIdx),
            ),
          ) ?? undefined)
        : undefined,
    [isZonePiece, session, strokes, intervalIdx],
  )
  const livePace = useMemo(() => {
    // Pace from the erg's own clock and distance across the last few strokes.
    // Dividing drive + recovery time by the per-stroke distance reads about
    // 6% fast on a real PM5, which wrongly showed rowers as over the max.
    const last = pieceStrokes.slice(-(LIVE_PACE_STROKES + 1))
    if (last.length < 4) return null
    const seconds = last[last.length - 1].elapsedSeconds - last[0].elapsedSeconds
    const meters = last[last.length - 1].distanceMeters - last[0].distanceMeters
    return seconds > 0 && meters > 0 ? (500 * seconds) / meters : null
  }, [pieceStrokes])
  // Colour of the target: green while in the zone, red when faster than its
  // max (so in the next zone), plain white before a pace is known.
  const zone =
    !isResting && !isEnded && maxSplit !== null && livePace !== null
      ? paceZone(livePace, maxSplit)
      : null
  const zoneClass = zone ? ` is-${zone}` : ''

  // After the row: drift over the longest piece, when it qualifies.
  const driftSummary = useMemo(
    () => (isEnded ? rowDriftMessage(workoutDrift(strokes, zoned)) : null),
    [isEnded, strokes, zoned],
  )

  // When the PM5 starts a fresh workout, elapsed drops back near zero and
  // isEnded clears. Use that signal to drop our local early-end flag so a
  // subsequent run isn't stuck in the DONE view.
  useEffect(() => {
    if (endedEarly && !pmEnded && elapsed < 1) setEndedEarly(false)
  }, [endedEarly, pmEnded, elapsed])

  // When the current interval and rest began, noted as telemetry arrives.
  // Within-interval progress is measured against the current interval, not
  // the plan's sum: if interval 1 runs long, the bar does not race ahead.
  const curIv = workout.intervals[intervalIdx]
  const curIvPlanned = intervalPlannedSeconds(curIv, targetSplit)
  const sinceIvStart = Math.max(0, elapsed - timing.startAt)
  const ivStartKnown = timing.known && timing.idx === intervalIdx
  const restAt = timing.rest?.idx === intervalIdx ? timing.rest.at : null
  const sinceRestStart = !isResting
    ? null
    : restAt != null
      ? Math.max(0, elapsed - restAt)
      : ivStartKnown && curIv.work.kind === 'duration'
        ? Math.max(0, sinceIvStart - curIv.work.seconds)
        : null
  // Time left: exact for timed work and rests, estimated from pace for work
  // set by distance. Null when there is nothing reasonable to show.
  const eta = isEnded
    ? null
    : estimateRemaining({
        workout,
        targetSplits: prediction.perIntervalSplitsSeconds,
        intervalIdx,
        isResting,
        sinceIntervalStart: ivStartKnown ? sinceIvStart : null,
        sinceRestStart,
        strokes,
      })
  const totalSeconds = eta ? elapsed + eta.remainingSeconds : 0
  const withinIvFrac = curIvPlanned > 0 ? Math.min(1, sinceIvStart / curIvPlanned) : 0
  // With an estimate the bar is a true timeline: elapsed over expected total.
  // Without one it falls back to counting intervals.
  const progressFrac = isEnded
    ? 1
    : eta && totalSeconds > 0
      ? Math.min(1, elapsed / totalSeconds)
      : Math.min(1, (intervalIdx + withinIvFrac) / totalIntervals)
  // The timeline's sections. A rest always runs its set time and ends where
  // the next interval starts, so it is drawn back from there: rests already
  // taken in the brighter shade, those to come in the dimmer one. Intervals
  // that follow on with no rest get a thin mark, like a chapter mark.
  const marks: number[] = []
  const rests: Array<{ from: number; to: number; done: boolean }> = []
  if (eta && totalSeconds > 0) {
    for (let i = 1; i < totalIntervals; i++) {
      const at = i <= intervalIdx ? timing.starts[i] : elapsed + eta.upcomingStarts[i - intervalIdx - 1]
      if (at === undefined || at <= 0 || at > totalSeconds) continue
      const rest = workout.intervals[i - 1].rest
      const restSeconds = rest.kind === 'duration' ? rest.seconds : 0
      if (restSeconds <= 0) {
        marks.push(at / totalSeconds)
        continue
      }
      const from = Math.max(0, at - restSeconds) / totalSeconds
      const to = at / totalSeconds
      const now = Math.min(to, Math.max(from, progressFrac))
      if (now > from) rests.push({ from, to: now, done: true })
      if (to > now) rests.push({ from: now, to, done: false })
    }
  }

  // Heart rate so far, drawn above the bar on the bar's own time axis, rests
  // included. The dashed line is the settled rate once there is one, and the
  // trace changes colour where it runs more than DRIFT_WARN_PCT above it.
  const trace = useMemo(
    () => hrTrace(heartRates.map((s) => ({ t: s.elapsedSeconds, hr: s.heartRate })), hrBaseline),
    [heartRates, hrBaseline],
  )
  const traceY = (hr: number) => (trace ? 100 - ((hr - trace.lo) / (trace.hi - trace.lo)) * 100 : 0)
  const driftLine = hrBaseline !== undefined ? hrBaseline * (1 + DRIFT_WARN_PCT / 100) : undefined
  // A heart rides the end of the line. With no reading it is crossed out: at
  // the start as a reminder to connect a monitor, gone once the row is under
  // way so it does not nag rowers without one, and back if readings stop.
  const hrNow = telemetry?.heartRate ?? 0
  const everHr = hrNow > 0 || heartRates.some((s) => s.heartRate > 0)
  const heartOff = hrNow <= 0 && (everHr || elapsed < NO_HR_REMINDER_SECONDS)
  const drifting = driftLine !== undefined && hrNow > driftLine
  const lastSeg = trace?.segments[trace.segments.length - 1]
  const tip = lastSeg?.[lastSeg.length - 1]
  const showTrace = eta !== null && totalSeconds > 0 && (everHr || heartOff)

  const canUpload =
    isEnded &&
    (concept2.status === 'connected' ||
     concept2.status === 'uploading' ||
     concept2.status === 'upload-done' ||
     concept2.status === 'error')

  const uploadLabel =
    concept2.status === 'uploading' ? 'Uploading…'
      : concept2.status === 'upload-done' ? 'Uploaded ✓'
      : concept2.status === 'error' ? 'Retry upload'
      : 'Upload to Logbook'

  const onUpload = () => {
    if (!telemetry) return
    concept2.upload({
      workout,
      telemetry,
      strokes: conn.getStrokes(),
      splits:  conn.getSplits(),
      summary: conn.getSummary(),
    })
  }

  const onEndEarly = () => {
    // Confirmed so a stray tap mid-piece does not end the row. Ending only
    // shows the DONE screen; uploading from there is a separate choice.
    const ok = window.confirm(
      'End the workout here? Nothing is uploaded unless you choose to on the next screen.',
    )
    if (ok) setEndedEarly(true)
  }

  const onRestartClick = () => {
    setEndedEarly(false)
    onRestart()
  }

  return (
    <div ref={rootRef} className={`rowing-display${lightSkin ? ' is-pm5' : ''}`}>
      <button
        type="button"
        className="rd-close"
        aria-label="Close display"
        onClick={onClose}
      >
        ×
      </button>
      {!isFullscreen && fullscreenSupported() && (
        <button
          type="button"
          className="rd-enter-fs"
          aria-label="Resume fullscreen"
          onClick={enterFullscreen}
        >
          ⛶ Fullscreen
        </button>
      )}
      <div className="rd-title">{workout.name}</div>
      <div className="rd-grid">
        <div className="rd-target">
          {isEnded ? (
            <>
              <div className="rd-target-value is-done">DONE</div>
              {driftSummary && <div className="rd-summary">{driftSummary}</div>}
            </>
          ) : (
            <>
              <div className={`rd-target-value${isResting ? ' is-rest' : zoneClass}`}>
                {isResting ? 'REST' : formatSplit(targetSplit)}
              </div>
              {!isResting && <div className="rd-target-unit">/500m target</div>}
            </>
          )}
        </div>
        {/* A note for the piece being rowed takes the place of the next split:
            it is what the rower has to do now, and it needs the room. */}
        {!isEnded && showNotes ? (
          <div className={`rd-target-next rd-notes${intervalNotes.length > 48 ? ' is-longer' : intervalNotes.length > 24 ? ' is-long' : ''}`}>
            {intervalNotes}
          </div>
        ) : !isEnded && nextLine && (
          <div className="rd-target-next">
            {nextLine.label} {nextLine.value}
          </div>
        )}
        <div className="rd-interval">
          <div className="rd-interval-counts">
            <span className="rd-interval-cur">{intervalIdx + 1}</span>
            <span className="rd-interval-sep">of</span>
            <span className="rd-interval-total">{totalIntervals}</span>
          </div>
          <div className="rd-interval-label">interval</div>
        </div>
        <div className="rd-progress">
          {isEnded ? (
            <div className="rd-finish">
              {canUpload && (
                <button
                  type="button"
                  className="rd-upload"
                  onClick={onUpload}
                  disabled={concept2.status === 'uploading' || concept2.status === 'upload-done'}
                >
                  {uploadLabel}
                </button>
              )}
              {concept2.status === 'disconnected' && (
                <p className="rd-finish-msg">Connect Logbook from the Profile tab to upload results.</p>
              )}
              {concept2.error && concept2.status === 'error' && (
                <p className="rd-finish-msg is-error">{concept2.error}</p>
              )}
              <button
                type="button"
                className="rd-restart"
                onClick={onRestartClick}
              >
                Restart workout
              </button>
            </div>
          ) : (
            <div className="rd-timeline">
              {/* The PM5 cannot pause a workout, so there is a stop and no
                  play/pause. Nothing to stop until the row has begun. */}
              <button
                type="button"
                className="rd-stop"
                aria-label="End workout early"
                title="End workout early"
                onClick={onEndEarly}
                disabled={elapsed <= 0}
              >
                <span className="rd-stop-icon" aria-hidden="true" />
              </button>
              <span className="rd-time" aria-label="Time rowed">{formatDuration(elapsed)}</span>
              <div className="rd-bar-wrap">
              {showTrace && (
                <div className={`rd-hr-trace${drifting ? ' is-warn' : ''}`}>
                <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                  {trace && driftLine !== undefined && (
                    <defs>
                      <clipPath id="rd-hr-under">
                        <rect x="-50" y={traceY(driftLine)} width="1100" height="1000" />
                      </clipPath>
                      <clipPath id="rd-hr-over">
                        <rect x="-50" y={traceY(driftLine) - 1000} width="1100" height="1000" />
                      </clipPath>
                    </defs>
                  )}
                  {trace && hrBaseline !== undefined && (
                    <line
                      className="rd-hr-trace-base"
                      x1="0"
                      x2="1000"
                      y1={traceY(hrBaseline)}
                      y2={traceY(hrBaseline)}
                    />
                  )}
                  {trace &&
                    (driftLine !== undefined ? (['under', 'over'] as const) : ([null] as const)).map((part) => (
                      <g
                        key={part ?? 'all'}
                        className={part === 'over' ? 'rd-hr-trace-over' : undefined}
                        clipPath={part ? `url(#rd-hr-${part})` : undefined}
                      >
                        {trace.segments.map((seg, k) => (
                          <polyline
                            key={k}
                            points={seg
                              .map((pt) => `${((pt.x / totalSeconds) * 1000).toFixed(1)},${(100 - pt.y * 100).toFixed(1)}`)
                              .join(' ')}
                          />
                        ))}
                      </g>
                    ))}
                </svg>
                <span
                  className={`rd-hr-heart${heartOff ? ' is-off' : ''}`}
                  role="img"
                  aria-label={heartOff ? 'No heart rate reading' : 'Heart rate'}
                  style={{
                    left: `${tip ? Math.min(100, (tip.x / totalSeconds) * 100) : 0}%`,
                    top: `${tip ? 100 - tip.y * 100 : 50}%`,
                  }}
                >
                  ♥
                </span>
                </div>
              )}
              <div className="rd-progress-bar">
                <div
                  className="rd-progress-fill"
                  style={{ width: `${progressFrac * 100}%` }}
                />
                {rests.map((r, k) => (
                  <span
                    key={`r${k}`}
                    className={`rd-progress-rest${r.done ? ' is-done' : ''}`}
                    style={{ left: `${r.from * 100}%`, width: `${(r.to - r.from) * 100}%` }}
                  />
                ))}
                {marks.map((m, k) => (
                  <span key={k} className="rd-progress-mark" style={{ left: `${m * 100}%` }} />
                ))}
              </div>
              </div>
              {eta && (
                <span
                  className="rd-time rd-time-left"
                  aria-label={eta.estimated ? 'Estimated time left' : 'Time left'}
                  title={
                    eta.estimated
                      ? 'Estimated time left, from your pace so far against the target splits'
                      : 'Time left'
                  }
                >
                  {formatDuration(eta.remainingSeconds)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
