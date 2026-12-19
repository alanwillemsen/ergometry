import { useEffect, useRef, useState } from 'react'
import { formatSplit } from '../lib/time'
import { splitFromPower } from '../model/pacing'
import { DEFAULT_RACE_RATE } from '../model/strokeRate'
import {
  STROKE_RANGE,
  initialStroke,
  limitsFromPeakPower,
  moveStroke,
  strokeCoord,
  strokeFromCoord,
  strokeTiming,
  type StrokeBlock,
  type StrokeState,
  type StrokeVar,
} from '../model/strokeMechanics'

interface StrokeTradeoffsProps {
  /** The rower's 2K power and peak power, when the profile is filled in. */
  p2kWatts?: number
  peakWatts?: number
  /** Their 2K race rate, when they have given one. */
  raceRate?: number | null
}

// Shown until there is a profile: a 7:00 2K (302 W) and the Competitive
// tier's peak, 2.3 × 2K power.
const FALLBACK_P2K = 302
const FALLBACK_PEAK_RATIO = 2.3

const ORDER: StrokeVar[] = ['power', 'rate', 'length', 'force', 'drag', 'ratio']

const LABELS: Record<StrokeVar, string> = {
  power: 'Split',
  rate: 'Stroke rate',
  length: 'Drive length',
  force: 'Average force',
  drag: 'Drag factor',
  ratio: 'Ratio',
}

const DESCRIPTIONS: Record<StrokeVar, string> = {
  power: 'What the monitor shows. Locked, so everything else has to trade.',
  rate: 'Strokes per minute.',
  length: 'How far the handle travels from catch to finish. The top of the slider is full reach.',
  force: 'Average pull on the handle through the drive.',
  drag: 'What the damper sets. Higher drag slows the flywheel, and the handle with it.',
  ratio: 'Recovery time against drive time. The bottom of the slider is a recovery as short as the drive.',
}

const START_LOCKS: Record<StrokeVar, boolean> = { power: true, rate: false, length: false, force: false, drag: false, ratio: false }

function formatValue(name: StrokeVar, v: number): string {
  switch (name) {
    case 'power': return `${formatSplit(splitFromPower(v))} /500m · ${Math.round(v)} W`
    case 'rate': return `${v.toFixed(1)} spm`
    case 'length': return `${Math.round(v)} cm`
    case 'force': return `${Math.round(v)} N (${Math.round(v / 9.81)} kg)`
    case 'drag': return String(Math.round(v))
    case 'ratio': return `1 : ${v.toFixed(1)}`
  }
}

function blockText(b: StrokeBlock): string {
  switch (b.kind) {
    case 'locked': return 'Nothing is free to take up the change. Unlock another slider.'
    case 'muscle': return 'Stopped: that is more force than one stroke can give at this handle speed.'
    case 'range':
      if (b.of === 'length' && b.end === 'max') return 'Stopped: drive length is at full reach.'
      if (b.of === 'ratio' && b.end === 'min') return 'Stopped: the recovery would be quicker than the drive.'
      return `Stopped: ${LABELS[b.of].toLowerCase()} is at the ${b.end === 'max' ? 'top' : 'bottom'} of its range.`
  }
}

// Sliders run on the model's own scale (logarithmic), so equal travel is an
// equal percentage change.
const STEPS = 1000
const span = (name: StrokeVar) => {
  const lo = strokeCoord(name, STROKE_RANGE[name].min)
  return { lo, width: strokeCoord(name, STROKE_RANGE[name].max) - lo }
}
const toPos = (name: StrokeVar, v: number) => {
  const { lo, width } = span(name)
  return Math.round((STEPS * (strokeCoord(name, v) - lo)) / width)
}
const fromPos = (name: StrokeVar, pos: number) => {
  const { lo, width } = span(name)
  return strokeFromCoord(name, lo + (width * pos) / STEPS)
}

export function StrokeTradeoffs({ p2kWatts, peakWatts, raceRate }: StrokeTradeoffsProps) {
  const p2k = p2kWatts && p2kWatts > 0 ? p2kWatts : FALLBACK_P2K
  const peak = peakWatts && peakWatts > p2k ? peakWatts : p2k * FALLBACK_PEAK_RATIO
  const rate = raceRate ?? DEFAULT_RACE_RATE
  const hasProfile = !!p2kWatts && p2kWatts > 0
  return (
    <details className="how-it-works stroke-tradeoffs">
      <summary>Relationship between split, rate, length, force and drag</summary>
      {/* Keyed so a changed profile starts the sliders afresh. */}
      <Sliders key={`${p2k}|${peak}|${rate}`} p2k={p2k} peak={peak} rate={rate} hasProfile={hasProfile} />
    </details>
  )
}

function Sliders({ p2k, peak, rate, hasProfile }: { p2k: number; peak: number; rate: number; hasProfile: boolean }) {
  const limits = limitsFromPeakPower(peak)
  const [stroke, setStroke] = useState<StrokeState>(() => initialStroke(p2k, rate, limits))
  const [locked, setLocked] = useState(START_LOCKS)
  // `needsDrag`: the move could go on if the drag factor were allowed to change.
  const [block, setBlock] = useState<{ on: StrokeVar; why: StrokeBlock; needsDrag: boolean } | null>(null)
  const [flash, setFlash] = useState<StrokeVar | null>(null)
  const flashTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  const move = (name: StrokeVar, target: number) => {
    // Drag factor is set on the damper and left there: it takes no share of
    // another slider's change, and moves only when its own slider does.
    const held = name === 'drag' ? locked : { ...locked, drag: true }
    const { state, blockedBy } = moveStroke(stroke, name, target, held, limits)
    const needsDrag =
      blockedBy !== null &&
      name !== 'drag' &&
      !locked.drag &&
      Math.abs(moveStroke(state, name, target, locked, limits).state[name] - state[name]) > 1e-6 * state[name]
    setStroke(state)
    setBlock(blockedBy ? { on: name, why: blockedBy, needsDrag } : null)
    if (blockedBy) {
      setFlash(name)
      window.clearTimeout(flashTimer.current)
      flashTimer.current = window.setTimeout(() => setFlash(null), 700)
    }
  }

  const reset = () => {
    setStroke(initialStroke(p2k, rate, limits))
    setLocked(START_LOCKS)
    setBlock(null)
  }

  const t = strokeTiming(stroke, limits)
  const forcePct = t.forceAvailable > 0 ? (100 * stroke.force) / t.forceAvailable : 100
  const atForceLimit = forcePct > 99.5

  return (
    <div className="stroke-body">
      <p>
        <strong>Target splits are worked out from watts alone.</strong> They take no account of how you make
        those watts, and assume you row each piece at the rate, length and drag that suit you, as you did in the
        2K they are based on. Nothing below changes a target. It shows how the same split can be rowed in
        different ways.
      </p>
      <p>
        These equations show what is mechanically possible, not what it costs you. At the same split, a different
        rate or drag can feel different and shift your heart rate by a few beats, but the effect is small and
        varies between rowers.
      </p>
      <p>
        The monitor only sees work: how hard you pull, how far, and how often.
      </p>
      <p className="stroke-equation">watts = force (N) × length (cm) × rate (spm) ÷ 6000</p>
      <p>
        Drag factor is not in that sum, so the damper cannot change your split. What it changes is how fast the
        handle moves at that split, and so how long the drive takes. Whatever is left of the stroke is the
        recovery, and ratio is one against the other.
      </p>
      <p className="stroke-equation">
        drive time = length ÷ handle speed<br />
        ratio = recovery time ÷ drive time
      </p>
      <p>
        Three limits fence in the choices: the drive stops at your reach, the recovery takes at least as long as
        the drive, and muscle makes less force the faster it moves.
      </p>
      <p>
        The split starts locked{hasProfile ? ' at your 2K split' : ' at a 7:00 2K'}. Move a slider and the unlocked
        ones share the change. Lock whatever you want held. Drag factor is the exception: like the damper, it
        stays where it is until you move it yourself.
      </p>

      <div className="stroke-rows">
        {ORDER.map((name) => (
          <div
            key={name}
            className={`stroke-row${locked[name] ? ' is-locked' : ''}${flash === name ? ' is-blocked' : ''}`}
            title={DESCRIPTIONS[name]}
          >
            <div className="stroke-row-top">
              <button
                type="button"
                className={`stroke-lock${locked[name] ? ' is-locked' : ''}`}
                onClick={() => setLocked((p) => ({ ...p, [name]: !p[name] }))}
                aria-pressed={locked[name]}
                aria-label={`${locked[name] ? 'Unlock' : 'Lock'} ${LABELS[name].toLowerCase()}`}
              >
                <LockIcon locked={locked[name]} />
              </button>
              <label htmlFor={`stroke-${name}`}>{LABELS[name]}</label>
              <span className="stroke-value">
                {formatValue(name, stroke[name])}
                {name === 'ratio' && ` · drive ${t.driveSeconds.toFixed(2)} s, recovery ${t.recoverySeconds.toFixed(2)} s`}
              </span>
            </div>
            <input
              id={`stroke-${name}`}
              type="range"
              min={0}
              max={STEPS}
              step={1}
              value={toPos(name, stroke[name])}
              disabled={locked[name]}
              aria-valuetext={formatValue(name, stroke[name])}
              onChange={(e) => move(name, fromPos(name, Number(e.target.value)))}
            />
          </div>
        ))}
      </div>

      <p className={`stroke-block${block ? '' : ' is-empty'}`} role="status">
        {block
          ? block.needsDrag
            ? 'Stopped: going further needs a different drag factor, and that only moves when you move it.'
            : blockText(block.why)
          : ' '}
      </p>

      <div className="stroke-meters">
        <div className="stroke-meter">
          <div className="stroke-meter-top">
            <span>Peak pull force</span>
            <span className="stroke-value">
              {Math.round(forcePct)}% of the {Math.round(t.forceAvailable)} N one stroke can give at{' '}
              {t.handleSpeed.toFixed(2)} m/s
            </span>
          </div>
          <div className={`stroke-bar${atForceLimit ? ' at-limit' : ''}`}>
            <div className="stroke-bar-fill" style={{ width: `${Math.min(100, forcePct)}%` }} />
          </div>
          <p className="stroke-meter-note">
            Average force against the most one all-out stroke can give at this handle speed. What you can hold for minutes is far lower, and is what the rest
            of the app works out.
          </p>
        </div>
      </div>

      <p className="hint">
        Try it: lock length and ratio, then lower the rate. It stops at once, because holding that length and
        ratio at a lower rate needs a slower handle. Raise the drag factor instead and the rate comes down with it, the
        force climbing as it does. Or lock rate and length and raise the drag: the ratio falls until the recovery
        is as short as the drive. An illustration, not a measurement
        of you: reach is fixed at {STROKE_RANGE.length.max} cm, and the muscle ceiling is scaled from{' '}
        {hasProfile ? 'your' : 'a typical'} peak power ({Math.round(peak)} W).{' '}
        <button type="button" className="link-button" onClick={reset}>Reset</button>
      </p>
    </div>
  )
}

function LockIcon({ locked }: { locked: boolean }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {locked ? (
        <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-3.1 0H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
      ) : (
        <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2z" />
      )}
    </svg>
  )
}
