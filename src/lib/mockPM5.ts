// Synthetic PM5 connection for testing the rowing display without hardware.
// Enabled via `?mockpm5=1` in the URL — see pm5State.connect.
//
// The mock walks through the workout's intervals at the predicted pace, ticks
// telemetry at 1 Hz, fluctuates stroke rate around the interval's notes-
// extracted SPM target (or 22 if none), and ends with a sticky WORKOUTEND
// state so the post-workout "Open display" / upload UI can be exercised too.
// Distance, elapsed time, and interval boundaries advance realistically so
// the rd-progress bar and rd-target-next labels behave normally.
//
// Optional URL parameters (see pm5State.mockOptions) shape the simulation so
// the heart-rate features can be tried without an erg or a strap:
//   mockspeed=60   run 60x faster than real time (a 60 min piece in 1 min)
//   mockhr=140     settled heart rate in bpm; omitted or 0 = no strap
//   mockdrift=8    percent the heart rate rises per hour after minute 5
//   mockpace=-9    seconds per 500 m off the target split (negative = faster)
//   mockcsv=/x.csv replay a Concept2 Logbook stroke export: its pace, stroke
//                  rate and heart rate replace the synthetic ones, one CSV
//                  piece per interval (extra intervals fall back to synthetic)
//   mockpause=3900 freeze the simulation at this many seconds on the whole-
//                  workout clock (rests included), to look at one moment

import type { Workout } from '../model/workouts'
import { intervalRate } from '../model/workouts'
import type {
  PM5Connection,
  PM5Telemetry,
  PM5TelemetryListener,
  PM5StrokeRecord,
  PM5HeartSample,
  PM5SplitRecord,
} from './pm5'

// PM5 workout-state values we actually emit. Real PM uses many more; these
// are the ones RowingDisplay branches on (3/8/9 = rest, 4/5 = work, 10 = end).
const WS_INTERVAL_WORK_TIME = 4
const WS_INTERVAL_WORK_DISTANCE = 5
const WS_INTERVAL_REST = 8
const WS_WORKOUTEND = 10

export interface MockPM5Connection extends PM5Connection {
  __mock: true
  startMockWorkout(workout: Workout, perIntervalPaceSeconds?: number[]): void
  stopMockWorkout(): void
}

export function isMockConnection(c: PM5Connection): c is MockPM5Connection {
  return (c as MockPM5Connection).__mock === true
}

export interface MockOptions {
  /** Simulated seconds per real second. */
  speed: number
  /** Settled heart rate in bpm; 0 = no heart-rate strap. */
  heartRate: number
  /** Percent rise in heart rate per hour of work, after the first 5 minutes. */
  driftPctPerHour: number
  /** Seconds per 500 m added to the target split; negative rows faster. */
  paceOffsetSeconds: number
  /** Recorded pieces to row instead of the synthetic pace, one per interval. */
  replay?: ReplayStroke[][]
  /** Whole-workout seconds at which the simulation freezes. */
  pauseAtSeconds?: number
}

export const DEFAULT_MOCK_OPTIONS: MockOptions = {
  speed: 1,
  heartRate: 0,
  driftPctPerHour: 0,
  paceOffsetSeconds: 0,
}

// One stroke of a recorded row. Time and distance count from the start of
// its piece, as in a Concept2 Logbook export.
export interface ReplayStroke {
  t: number
  d: number
  watts: number
  spm: number
  heartRate: number
}

// Split a Concept2 Logbook stroke export ("Time (seconds)", "Distance
// (meters)", ..., "Stroke Rate", "Heart Rate") into its pieces. The export
// has no piece column: a new piece is where the time starts again.
export function parseConcept2Csv(text: string): ReplayStroke[][] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const header = (lines.shift() ?? '').split(',').map((h) => h.replace(/"/g, '').trim().toLowerCase())
  const col = (name: string) => header.findIndex((h) => h.startsWith(name))
  const [ti, di, wi, si, hi] = [col('time'), col('distance'), col('watts'), col('stroke rate'), col('heart rate')]
  if (ti < 0 || di < 0) return []
  const pieces: ReplayStroke[][] = []
  let last = Infinity
  for (const line of lines) {
    const cells = line.split(',')
    const num = (i: number) => {
      const n = i >= 0 ? Number(cells[i]) : 0
      return isFinite(n) ? n : 0
    }
    const t = num(ti)
    if (t < last) pieces.push([])
    last = t
    pieces[pieces.length - 1].push({ t, d: num(di), watts: num(wi), spm: num(si), heartRate: num(hi) })
  }
  return pieces
}

// Metres rowed `t` seconds into a recorded piece, between its strokes.
function replayMeters(piece: ReplayStroke[], t: number): number {
  let prev: ReplayStroke = { t: 0, d: 0, watts: 0, spm: 0, heartRate: 0 }
  for (const s of piece) {
    if (s.t >= t) return s.t > prev.t ? prev.d + ((s.d - prev.d) * (t - prev.t)) / (s.t - prev.t) : s.d
    prev = s
  }
  return prev.d
}

// Seconds a recorded piece took to cover `meters`; its whole length if it
// never got that far.
function replaySecondsFor(piece: ReplayStroke[], meters: number): number {
  let prev: ReplayStroke = { t: 0, d: 0, watts: 0, spm: 0, heartRate: 0 }
  for (const s of piece) {
    if (s.d >= meters) return s.d > prev.d ? prev.t + ((s.t - prev.t) * (meters - prev.d)) / (s.d - prev.d) : s.t
    prev = s
  }
  return prev.t
}

// Simulated heart rate during work. It climbs to the settled rate within a
// few minutes of the start, drifts linearly with total work time, and after
// each rest climbs back from a partly recovered rate.
//   workSeconds   work time since the workout began, rests removed
//   sinceRest     seconds into the current interval
//   firstInterval false once a rest has been taken
export function mockHeartRate(
  workSeconds: number,
  sinceRest: number,
  firstInterval: boolean,
  opts: MockOptions,
): number {
  if (opts.heartRate <= 0) return 0
  const drift = (opts.driftPctPerHour / 100) * (Math.max(0, workSeconds - 300) / 3600)
  const settled = opts.heartRate * (1 + drift)
  const dip = firstInterval ? 0.3 * Math.exp(-sinceRest / 60) : 0.15 * Math.exp(-sinceRest / 30)
  return Math.round(settled * (1 - dip))
}

export function connectMockPM5(options: Partial<MockOptions> = {}): MockPM5Connection {
  const opts: MockOptions = { ...DEFAULT_MOCK_OPTIONS, ...options }
  const listeners = new Set<PM5TelemetryListener>()
  let telemetry: PM5Telemetry | null = null
  let strokes: PM5StrokeRecord[] = []
  let heartRates: PM5HeartSample[] = []
  let splits: PM5SplitRecord[] = []
  let tickHandle: ReturnType<typeof setInterval> | null = null
  // Disconnect listeners aren't fired in the mock — we only honour the
  // explicit disconnect() path — but we capture them anyway so callers don't
  // throw when they try to register one.
  const disconnectListeners: Array<() => void> = []

  const emit = () => {
    if (!telemetry) return
    for (const fn of listeners) fn(telemetry)
  }

  const stopMockWorkout = () => {
    if (tickHandle) {
      clearInterval(tickHandle)
      tickHandle = null
    }
  }

  const startMockWorkout = (
    workout: Workout,
    perIntervalPaceSeconds?: number[],
  ) => {
    stopMockWorkout()
    strokes = []
    heartRates = []
    splits = []

    // Track simulation time via wall-clock deltas so a paused tab (which
    // freezes setInterval) doesn't stall the rowing display indefinitely on
    // resume — when the next tick fires, dt absorbs the gap and we catch up.
    const startedAt = performance.now()
    let lastTickAt = startedAt
    let elapsedTotal = 0
    let elapsedMetersTotal = 0
    let intervalIdx = 0
    // phase boundary semantics:
    //   work → rest → next-interval-work → rest → … → end
    // A zero rest is skipped so back-to-back work intervals chain cleanly.
    let phase: 'work' | 'rest' = 'work'
    let phaseElapsed = 0
    let endedSticky = false
    let strokeCount = 0
    let workSeconds = 0
    let workHeartRate = mockHeartRate(0, 0, true, opts)
    let lastStrokeAt = -10  // seconds; primes the first stroke quickly
    // Replay: metres at the start of the current piece, strokes of it already
    // emitted, and the latest replayed stroke rate and heart rate.
    let pieceStartMeters = 0
    let replayCursor = 0
    let replaySpm = 0
    let replayHr = 0
    let paused = false

    // Advance the simulation by `dt` simulated seconds (at most 1).
    const step = (dt: number) => {
      const iv = workout.intervals[intervalIdx]
      if (!iv) {
        endedSticky = true
      }

      const splitFor = perIntervalPaceSeconds?.[intervalIdx]
      // Fallback split: 2:00/500m if prediction wasn't provided (lets the
      // mock degrade gracefully when used outside the prediction path).
      const splitSec =
        (splitFor && isFinite(splitFor) && splitFor > 0 ? splitFor : 120) + opts.paceOffsetSeconds

      const piece = opts.replay?.[intervalIdx]
      const workDuration =
        iv?.work.kind === 'duration'
          ? iv.work.seconds
          : iv
            ? piece
              ? replaySecondsFor(piece, iv.work.meters)
              : (iv.work.meters * splitSec) / 500
            : 0
      // As on the real monitor, the rest after the last interval is not programmed.
      const isLast = intervalIdx === workout.intervals.length - 1
      const restDuration = !isLast && iv?.rest.kind === 'duration' ? iv.rest.seconds : 0

      elapsedTotal += dt
      phaseElapsed += dt

      // Only work phases advance distance. Rest is on the elapsed clock but
      // metres are flat.
      if (phase === 'work' && iv && piece) {
        // Recorded piece: distance follows the recording, and each recorded
        // stroke is emitted as its time comes round. Like the real monitor,
        // stroke time and distance count from the start of the piece.
        const at = Math.min(phaseElapsed, workDuration)
        elapsedMetersTotal = pieceStartMeters + replayMeters(piece, at)
        workSeconds += dt
        while (replayCursor < piece.length && piece[replayCursor].t <= at) {
          const s = piece[replayCursor++]
          const prev = replayCursor >= 2 ? piece[replayCursor - 2] : null
          const period = s.spm > 0 ? 60 / s.spm : s.t - (prev?.t ?? 0)
          strokeCount += 1
          replaySpm = s.spm
          replayHr = s.heartRate
          strokes.push({
            elapsedSeconds: s.t,
            distanceMeters: s.d,
            intervalIndex: intervalIdx,
            driveTimeSec: period * 0.45,
            recoveryTimeSec: period * 0.55,
            strokeDistanceMeters: s.d - (prev?.d ?? 0),
            workPerStrokeJoules: s.watts * period,
            strokeCount,
            heartRate: s.heartRate,
          })
        }
      } else if (phase === 'work' && iv) {
        const metersPerSec = 500 / splitSec
        elapsedMetersTotal += metersPerSec * dt
        workSeconds += dt

        // Emit a synthetic stroke roughly at the current SPM. Not used by
        // the rowing display (which reads strokeRateSpm), but the upload-
        // payload code path consumes strokes/splits, so we keep them
        // populated for that flow.
        const wobble = 1.5 * Math.sin((phaseElapsed * 2 * Math.PI) / 12)
        const range = intervalRate(iv)
        const center = range ? (range.min + range.max) / 2 : 22
        const spm = Math.max(14, Math.min(50, Math.round(center + wobble)))
        const period = 60 / spm
        if (elapsedTotal - lastStrokeAt >= period) {
          strokeCount += 1
          lastStrokeAt = elapsedTotal
          const drive = period * 0.45
          const recovery = period - drive
          strokes.push({
            elapsedSeconds: phaseElapsed,
            distanceMeters: elapsedMetersTotal,
            intervalIndex: intervalIdx,
            driveTimeSec: drive,
            recoveryTimeSec: recovery,
            strokeDistanceMeters: metersPerSec * period,
            workPerStrokeJoules: 200,
            strokeCount,
            heartRate: mockHeartRate(workSeconds, phaseElapsed, intervalIdx === 0, opts),
          })
        }
      }

      // Phase transitions. Cross until we've consumed all the time spent in
      // a single tick — important for catch-up after long pauses.
      while (!endedSticky) {
        const phaseDuration = phase === 'work' ? workDuration : restDuration
        if (phaseElapsed < phaseDuration || phaseDuration <= 0) {
          if (phaseDuration <= 0 && phase === 'rest') {
            // Zero-rest interval — skip straight to next interval.
            phase = 'work'
            phaseElapsed = 0
            intervalIdx += 1
            pieceStartMeters = elapsedMetersTotal
            replayCursor = 0
            if (intervalIdx >= workout.intervals.length) {
              endedSticky = true
              break
            }
            continue
          }
          break
        }
        // Phase exhausted — transition.
        const overshoot = phaseElapsed - phaseDuration
        if (phase === 'work') {
          // Emit a split record at every work→rest (or work→end) boundary.
          splits.push({
            elapsedSeconds: elapsedTotal,
            distanceMeters: elapsedMetersTotal,
            splitTimeSec: workDuration,
            splitDistanceMeters:
              iv?.work.kind === 'distance'
                ? iv.work.meters
                : piece
                  ? elapsedMetersTotal - pieceStartMeters
                  : (500 * workDuration) / splitSec,
            splitRestTimeSec: restDuration,
            splitRestDistanceMeters: 0,
            avgStrokeRate: Math.round(strokeCount > 0 ? strokeCount * 60 / phaseElapsed : 22),
            splitNumber: intervalIdx + 1,
          })
          if (restDuration > 0) {
            phase = 'rest'
            phaseElapsed = overshoot
          } else {
            intervalIdx += 1
            pieceStartMeters = elapsedMetersTotal
            replayCursor = 0
            phase = 'work'
            phaseElapsed = overshoot
            if (intervalIdx >= workout.intervals.length) {
              endedSticky = true
            }
          }
        } else {
          // rest → next work
          intervalIdx += 1
          pieceStartMeters = elapsedMetersTotal
          replayCursor = 0
          phase = 'work'
          phaseElapsed = overshoot
          if (intervalIdx >= workout.intervals.length) {
            endedSticky = true
          }
        }
        break  // one transition per tick is plenty for 1-Hz cadence
      }

      // Re-evaluate (intervalIdx may have moved). Re-load iv for telemetry.
      const liveIv = workout.intervals[Math.min(intervalIdx, workout.intervals.length - 1)]
      const wobble = 1.5 * Math.sin((phaseElapsed * 2 * Math.PI) / 12)
      const liveRange = liveIv ? intervalRate(liveIv) : null
      const liveCenter = liveRange ? (liveRange.min + liveRange.max) / 2 : 22
      const livePiece = endedSticky ? undefined : opts.replay?.[intervalIdx]
      const liveSpm =
        endedSticky || phase === 'rest'
          ? 0
          : livePiece
            ? replaySpm
            : Math.max(14, Math.min(50, Math.round(liveCenter + wobble)))

      const workoutState = endedSticky
        ? WS_WORKOUTEND
        : phase === 'rest'
          ? WS_INTERVAL_REST
          : liveIv?.work.kind === 'distance'
            ? WS_INTERVAL_WORK_DISTANCE
            : WS_INTERVAL_WORK_TIME

      // Heart rate now: the work curve while rowing; in a rest it falls away
      // from where the work left it, towards the 15% dip the next interval
      // climbs back from.
      if (phase === 'work') {
        workHeartRate = livePiece ? replayHr : mockHeartRate(workSeconds, phaseElapsed, intervalIdx === 0, opts)
      }
      // A recording has no heart rate for the rests, so a replayed rest runs
      // straight from the last stroke's rate to the next piece's first.
      const nextHr = opts.replay?.[intervalIdx + 1]?.[0]?.heartRate
      const restFrac = restDuration > 0 ? Math.min(1, phaseElapsed / restDuration) : 1
      const liveHr =
        phase !== 'rest'
          ? workHeartRate
          : livePiece && nextHr
            ? Math.round(workHeartRate + (nextHr - workHeartRate) * restFrac)
            : Math.round(workHeartRate * (1 - 0.15 * (1 - Math.exp(-phaseElapsed / 20))))
      const lastSample = heartRates[heartRates.length - 1]
      if (!endedSticky && (!lastSample || elapsedTotal - lastSample.elapsedSeconds >= 1)) {
        heartRates.push({ elapsedSeconds: elapsedTotal, heartRate: liveHr })
      }

      telemetry = {
        elapsedSeconds: elapsedTotal,
        elapsedMeters: elapsedMetersTotal,
        intervalIndex: Math.min(intervalIdx, workout.intervals.length - 1),
        workoutState,
        // 1/4 are reasonable "rowing / driving" placeholder bytes; the display
        // doesn't introspect these beyond the workoutState above.
        rowingState: phase === 'work' && !endedSticky ? 1 : 0,
        strokeState: phase === 'work' && !endedSticky ? 4 : 0,
        strokeRateSpm: liveSpm,
        heartRate: liveHr,
        isEnded: endedSticky,
      }
    }

    // Each timer tick covers `speed` simulated seconds, taken in steps of at
    // most one second so strokes and phase changes land where they should.
    const tick = () => {
      const now = performance.now()
      let remaining = ((now - lastTickAt) / 1000) * opts.speed
      lastTickAt = now
      if (endedSticky || paused || remaining <= 0) return
      const pauseAt = opts.pauseAtSeconds
      while (remaining > 0 && !endedSticky && !paused) {
        let dt = Math.min(1, remaining)
        if (pauseAt !== undefined && elapsedTotal + dt >= pauseAt) {
          dt = Math.max(0, pauseAt - elapsedTotal)
          paused = true
        }
        remaining -= dt
        if (dt <= 0) continue
        const before = telemetry
        step(dt)
        // Report each change of interval or of work/rest as it happens, so a
        // sped-up run still tells listeners when it happened.
        if (
          before &&
          telemetry &&
          (before.intervalIndex !== telemetry.intervalIndex || before.workoutState !== telemetry.workoutState)
        ) {
          emit()
        }
      }
      emit()
    }

    // Prime telemetry so getTelemetry() returns something immediately.
    telemetry = {
      elapsedSeconds: 0,
      elapsedMeters: 0,
      intervalIndex: 0,
      workoutState:
        workout.intervals[0]?.work.kind === 'distance'
          ? WS_INTERVAL_WORK_DISTANCE
          : WS_INTERVAL_WORK_TIME,
      rowingState: 1,
      strokeState: 4,
      strokeRateSpm: 22,
      heartRate: workHeartRate,
      isEnded: false,
    }
    emit()
    tickHandle = setInterval(tick, 1000)
  }

  const device = {
    name: 'PM5 (mock)',
    gatt: {
      connected: true,
      disconnect: () => stopMockWorkout(),
    },
    addEventListener: (event: string, cb: () => void) => {
      if (event === 'gattserverdisconnected') disconnectListeners.push(cb)
    },
  } as unknown as PM5Connection['device']

  return {
    __mock: true,
    device,
    // tx / charMap / txUuid / responses are only used by the real sendWorkout
    // path; the mock send-equivalent is startMockWorkout below, so we hand
    // back inert placeholders that satisfy the interface.
    tx: {} as PM5Connection['tx'],
    charMap: 'mock',
    txUuid: 'mock',
    responses: [],
    getTelemetry: () => telemetry,
    onTelemetry: (fn) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    // Snapshots, like the real connection: callers compare by reference.
    getStrokes: () => strokes.slice(),
    getHeartRates: () => heartRates.slice(),
    getSplits: () => splits.slice(),
    getSummary: () => null,
    resetTelemetry: () => {
      telemetry = null
      strokes = []
      heartRates = []
      splits = []
    },
    startMockWorkout,
    stopMockWorkout,
  }
}
