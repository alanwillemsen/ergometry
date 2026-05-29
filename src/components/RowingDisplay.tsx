import { useEffect, useRef, useState } from 'react'
import type { PM5Connection, PM5Telemetry } from '../lib/pm5'
import type { Workout, WorkoutPrediction } from '../model/workouts'
import { formatSplit, formatDuration } from '../lib/time'
import { fullscreenSupported } from '../lib/platform'
import type { Concept2State } from '../lib/concept2State'

export interface RowingDisplayProps {
  workout: Workout
  prediction: WorkoutPrediction
  conn: PM5Connection
  concept2: Concept2State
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

export function RowingDisplay({ workout, prediction, conn, concept2, onClose, onRestart }: RowingDisplayProps) {
  const [telemetry, setTelemetry] = useState<PM5Telemetry | null>(() => conn.getTelemetry())
  const [isFullscreen, setIsFullscreen] = useState(false)
  // User-initiated early end. Decouples our "show DONE" decision from the
  // PM5's workoutState so a rower whose plans changed can upload partial
  // splits without rowing the rest. Reset when telemetry resets (a new send
  // to the PM5 zeroes elapsed) and on explicit Restart.
  const [endedEarly, setEndedEarly] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  useEffect(() => {
    return conn.onTelemetry((t) => setTelemetry({ ...t }))
  }, [conn])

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
  const intervalNotes = workout.intervals[intervalIdx]?.notes ?? ''

  // Concept2 workout states 3/8/9 = INTERVAL_REST and its two work→rest
  // transitions. All three mean "not rowing the piece right now."
  const ws = telemetry?.workoutState
  const isResting = ws === 3 || ws === 8 || ws === 9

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

  // When the PM5 starts a fresh workout, elapsed drops back near zero and
  // isEnded clears. Use that signal to drop our local early-end flag so a
  // subsequent run isn't stuck in the DONE view.
  useEffect(() => {
    if (endedEarly && !pmEnded && elapsed < 1) setEndedEarly(false)
  }, [endedEarly, pmEnded, elapsed])

  // Capture wall-clock elapsed at each interval transition so within-interval
  // progress is measured against the current interval, not the plan's sum.
  // If interval 1 runs long, the bar stays at 1/N until interval 2 actually
  // starts — it no longer races to 100% off a beaten prediction.
  const intervalStartRef = useRef<{ idx: number; at: number }>({ idx: intervalIdx, at: elapsed })
  if (intervalStartRef.current.idx !== intervalIdx) {
    intervalStartRef.current = { idx: intervalIdx, at: elapsed }
  }
  const curIvPlanned = intervalPlannedSeconds(workout.intervals[intervalIdx], targetSplit)
  const sinceIvStart = Math.max(0, elapsed - intervalStartRef.current.at)
  const withinIvFrac = curIvPlanned > 0 ? Math.min(1, sinceIvStart / curIvPlanned) : 0
  const progressFrac = isEnded
    ? 1
    : Math.min(1, (intervalIdx + withinIvFrac) / totalIntervals)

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
    })
  }

  const onEndEarly = () => {
    // Soft confirm — partial uploads can be deleted from the Logbook, so this
    // isn't catastrophically irreversible, but we still gate it to prevent a
    // fat-finger mid-piece.
    const ok = window.confirm(
      'Stop the workout here and upload what you\'ve done so far?',
    )
    if (ok) setEndedEarly(true)
  }

  const onRestartClick = () => {
    setEndedEarly(false)
    onRestart()
  }

  return (
    <div ref={rootRef} className="rowing-display">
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
      {!isEnded && (telemetry?.elapsedSeconds ?? 0) > 0 && (
        <button
          type="button"
          className="rd-end-early"
          onClick={onEndEarly}
        >
          End early
        </button>
      )}
      <div className="rd-title">{workout.name}</div>
      <div className="rd-grid">
        <div className="rd-target">
          {isEnded ? (
            <div className="rd-target-value is-done">DONE</div>
          ) : (
            <>
              <div className={`rd-target-value${isResting ? ' is-rest' : ''}`}>
                {isResting ? 'REST' : formatSplit(targetSplit)}
              </div>
              {!isResting && <div className="rd-target-unit">/500m target</div>}
              {!isResting && intervalNotes && (
                <div className="rd-notes">{intervalNotes}</div>
              )}
              {nextLine && (
                <div className="rd-target-next">
                  {nextLine.label} {nextLine.value}
                </div>
              )}
            </>
          )}
        </div>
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
            <div className="rd-progress-bar">
              <div
                className="rd-progress-fill"
                style={{ width: `${progressFrac * 100}%` }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
