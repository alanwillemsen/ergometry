// ── What sets a split: rate, length, force, drag and ratio ──────────────────
// A teaching model for the stroke sliders (StrokeSliders.tsx). Nothing here feeds the
// pacing model, which takes no account of how the watts are made.
//
// Two relations tie the stroke together. The first is work: work per stroke
// is average handle force × drive length, and power is that × strokes per
// second:
//
//     watts = force (N) × length (cm) × rate (spm) ÷ 6000
//
// Drag factor is not in it. What drag does is set the flywheel speed at a
// given power (P = k·ω³, with k = drag factor × 10⁻⁶), and through the
// sprocket the handle speed, and so how long the drive takes. That gives the
// second relation, timing: the stroke is one drive plus one recovery, and
// ratio is recovery time ÷ drive time:
//
//     handle speed = sprocket radius × ∛(P ÷ k)
//     drive time   = length ÷ handle speed
//     60 ÷ rate    = drive time × (1 + ratio)
//
// The flywheel speeds up through the drive and slows through the recovery, so
// using its average speed for the drive is an approximation, good to a few
// percent.
//
// Six quantities and two relations leave four free: the split and any three
// of the rest. Three limits fence in the choices:
//   reach    the drive is no longer than the rower can reach (the top of the
//            length range)
//   rushing  the recovery takes at least as long as the drive (the bottom of
//            the ratio range)
//   muscle   average pull force falls linearly as the handle speeds up,
//            F ≤ F₀·(1 − v ÷ v₀), as measured for single maximal strokes on a
//            Concept2 (Sprague et al. 2007, Med Sci Sports Exerc 39:358–364:
//            pull power peaks at 3.25 m/s, so v₀ = 6.5 m/s).
// F₀ is scaled to the rower: with the recovery as long as the drive, the most
// a stroke can average is F₀·v₀ ÷ 8, and that is set equal to the profile's
// peak power. The muscle limit is for one all-out stroke. What can be held
// for minutes is far below it, and that is the pacing model's business.

export type StrokeVar = 'power' | 'rate' | 'length' | 'force' | 'drag' | 'ratio'

export interface StrokeState {
  /** Average power over the whole stroke, watts. */
  power: number
  /** Strokes per minute. */
  rate: number
  /** Drive length, cm. */
  length: number
  /** Average handle force over the drive, newtons. */
  force: number
  /** Concept2 drag factor (k × 10⁶). */
  drag: number
  /** Recovery time ÷ drive time. */
  ratio: number
}

export interface StrokeLimits {
  /** Pull force at zero handle speed (F₀), newtons. */
  maxForce: number
  /** Handle speed at which pull force reaches zero (v₀), m/s. */
  maxHandleSpeed: number
}

/** Concept2 14-tooth sprocket, metres. */
export const SPROCKET_RADIUS_M = 0.014
/** Twice the speed of peak pull power in Sprague et al. 2007. */
export const MAX_HANDLE_SPEED = 6.5

/**
 * Slider ranges. The top of the length range is the rower's reach, and the
 * bottom of the ratio range is a recovery as short as the drive.
 */
export const STROKE_RANGE: Record<StrokeVar, { min: number; max: number }> = {
  power: { min: 60, max: 1200 },
  rate: { min: 14, max: 56 },
  length: { min: 90, max: 160 },
  force: { min: 80, max: 1200 },
  drag: { min: 80, max: 220 },
  ratio: { min: 1, max: 6 },
}

const VARS = Object.keys(STROKE_RANGE) as StrokeVar[]

/** What stopped a move. */
export type StrokeBlock =
  | { kind: 'locked' }
  | { kind: 'range'; of: StrokeVar; end: 'min' | 'max' }
  | { kind: 'muscle' }

export function limitsFromPeakPower(peakWatts: number): StrokeLimits {
  return { maxForce: (8 * peakWatts) / MAX_HANDLE_SPEED, maxHandleSpeed: MAX_HANDLE_SPEED }
}

/** Average handle speed through the drive, m/s. */
export function handleSpeed(power: number, drag: number): number {
  return SPROCKET_RADIUS_M * Math.cbrt(power / (drag * 1e-6))
}

export interface StrokeTiming {
  handleSpeed: number
  driveSeconds: number
  recoverySeconds: number
  /** Recovery time ÷ drive time. */
  ratio: number
  /** The most force one stroke can average at this handle speed, newtons. */
  forceAvailable: number
}

/** Timing worked out from power, drag, length and rate. */
export function strokeTiming(
  s: Pick<StrokeState, 'power' | 'drag' | 'length' | 'rate'>,
  limits: StrokeLimits,
): StrokeTiming {
  const v = handleSpeed(s.power, s.drag)
  const driveSeconds = s.length / 100 / v
  const recoverySeconds = 60 / s.rate - driveSeconds
  return {
    handleSpeed: v,
    driveSeconds,
    recoverySeconds,
    ratio: recoverySeconds / driveSeconds,
    forceAvailable: Math.max(0, limits.maxForce * (1 - v / limits.maxHandleSpeed)),
  }
}

/** The force the work relation demands for this power, length and rate. */
export function forceFor(power: number, length: number, rate: number): number {
  return (6000 * power) / (length * rate)
}

/**
 * The force this power and rate ask for against the most one stroke can give,
 * taking the rower's best case: the longest drive in the range (least force
 * needed) on the heaviest drag (slowest handle, most force to be had). When
 * `needed` is above `available` no stroke in the model can do it.
 */
export function bestCaseForce(power: number, rate: number, limits: StrokeLimits): { needed: number; available: number } {
  const length = STROKE_RANGE.length.max
  const drag = STROKE_RANGE.drag.max
  return {
    needed: forceFor(power, length, rate),
    available: strokeTiming({ power, rate, length, drag }, limits).forceAvailable,
  }
}

// Each quantity has a coordinate in which both relations are straight lines:
// its logarithm, except that ratio enters as log(1 + ratio), the whole stroke
// over the drive. Sliders run on the same scale.
export function strokeCoord(name: StrokeVar, value: number): number {
  return Math.log(name === 'ratio' ? 1 + value : value)
}
export function strokeFromCoord(name: StrokeVar, x: number): number {
  return name === 'ratio' ? Math.exp(x) - 1 : Math.exp(x)
}

// Σ coefficient × coordinate is constant along each row.
//   work:    log P − log F − log L − log SR
//   timing:  log SR + log L + log(1 + ratio) − ⅓·log P + ⅓·log K
const ROWS: ReadonlyArray<Record<StrokeVar, number>> = [
  { power: 1, force: -1, length: -1, rate: -1, drag: 0, ratio: 0 },
  { power: -1 / 3, force: 0, length: 1, rate: 1, drag: 1 / 3, ratio: 1 },
]

const TOL = 1e-9

/** The first limit this stroke breaks, or null when it can be rowed. */
export function strokeBlock(s: StrokeState, limits: StrokeLimits): StrokeBlock | null {
  for (const of of VARS) {
    const { min, max } = STROKE_RANGE[of]
    if (s[of] < min - 1e-6 * min) return { kind: 'range', of, end: 'min' }
    if (s[of] > max + 1e-6 * max) return { kind: 'range', of, end: 'max' }
  }
  if (s.force > strokeTiming(s, limits).forceAvailable * (1 + TOL)) return { kind: 'muscle' }
  return null
}

/**
 * The smallest changes (least squares, in coordinates) to `free` that make
 * both rows add up to `b`. Null when no change to them can.
 */
function smallestChange(free: StrokeVar[], b: [number, number]): number[] | null {
  const a0 = free.map((v) => ROWS[0][v])
  const a1 = free.map((v) => ROWS[1][v])
  // A small ridge keeps the inverse defined when the rows are parallel over
  // `free`; the residual check then catches what truly cannot be met.
  const ridge = 1e-10
  let m00 = ridge, m01 = 0, m11 = ridge
  for (let i = 0; i < free.length; i++) {
    m00 += a0[i] * a0[i]
    m01 += a0[i] * a1[i]
    m11 += a1[i] * a1[i]
  }
  const det = m00 * m11 - m01 * m01
  const u0 = (m11 * b[0] - m01 * b[1]) / det
  const u1 = (m00 * b[1] - m01 * b[0]) / det
  const d = free.map((_, i) => a0[i] * u0 + a1[i] * u1)
  let r0 = -b[0], r1 = -b[1]
  for (let i = 0; i < free.length; i++) {
    r0 += a0[i] * d[i]
    r1 += a1[i] * d[i]
  }
  return Math.hypot(r0, r1) > 1e-6 ? null : d
}

function attempt(
  s: StrokeState,
  name: StrokeVar,
  target: number,
  locked: Readonly<Record<StrokeVar, boolean>>,
  limits: StrokeLimits,
): StrokeState | StrokeBlock {
  const next = { ...s, [name]: target }
  const dx = strokeCoord(name, target) - strokeCoord(name, s[name])
  const b: [number, number] = [-ROWS[0][name] * dx, -ROWS[1][name] * dx]
  // The unlocked sliders share the change: the smallest set of changes that
  // keeps both relations true. One that reaches the end of its range stops
  // there and the rest take up what is left.
  let free = VARS.filter((v) => v !== name && !locked[v])
  let stopped: StrokeBlock = { kind: 'locked' }
  for (;;) {
    const d = smallestChange(free, b)
    if (d === null) return stopped
    let first = 1
    let stuck = -1
    let end: 'min' | 'max' = 'max'
    free.forEach((a, i) => {
      const x0 = strokeCoord(a, s[a])
      const lo = strokeCoord(a, STROKE_RANGE[a].min)
      const hi = strokeCoord(a, STROKE_RANGE[a].max)
      const over = x0 + d[i] > hi + TOL
      if (!over && !(x0 + d[i] < lo - TOL)) return
      // How far along the move this one runs out of range.
      const at = ((over ? hi : lo) - x0) / d[i]
      if (stuck < 0 || at < first) {
        first = at
        stuck = i
        end = over ? 'max' : 'min'
      }
    })
    if (stuck < 0) {
      free.forEach((a, i) => { next[a] = strokeFromCoord(a, strokeCoord(a, s[a]) + d[i]) })
      break
    }
    const a = free[stuck]
    next[a] = STROKE_RANGE[a][end]
    const moved = strokeCoord(a, next[a]) - strokeCoord(a, s[a])
    b[0] -= ROWS[0][a] * moved
    b[1] -= ROWS[1][a] * moved
    stopped = { kind: 'range', of: a, end }
    free = free.filter((v) => v !== a)
  }
  const blocked = strokeBlock(next, limits)
  if (blocked?.kind !== 'muscle') return blocked ?? next
  // The smallest change asks for more force than a stroke has. Look instead
  // for the change that runs along the muscle limit, so the other sliders
  // give way (more rate or length, less force) where they can.
  return alongMuscleLimit(s, name, target, locked, limits) ?? blocked
}

// How far inside the muscle limit a stroke found along it is left, as a
// fraction of the force: enough that rounding does not put it back outside.
const MUSCLE_MARGIN = 1e-8

/**
 * The move with the muscle limit held as a third relation: force equal to the
 * most a stroke can give at the handle speed. That one is not a straight line
 * in the sliders' coordinates, so it is solved by repeated small corrections
 * (Gauss–Newton), each the smallest that closes what is left of the three
 * relations. Sliders that leave their range are held at its end and the rest
 * solved again. Null when no such stroke exists.
 */
function alongMuscleLimit(
  s: StrokeState,
  name: StrokeVar,
  target: number,
  locked: Readonly<Record<StrokeVar, boolean>>,
  limits: StrokeLimits,
): StrokeState | null {
  const start = Object.fromEntries(VARS.map((v) => [v, strokeCoord(v, s[v])])) as Record<StrokeVar, number>
  const rowSum = (row: Record<StrokeVar, number>, x: Record<StrokeVar, number>) =>
    VARS.reduce((sum, v) => sum + row[v] * x[v], 0)
  const c0 = rowSum(ROWS[0], start)
  const c1 = rowSum(ROWS[1], start)
  const held = new Map<StrokeVar, number>([[name, strokeCoord(name, target)]])
  // Sliders stopped at an end of their range, with the value they stopped at.
  const ends = new Map<StrokeVar, number>()
  let free = VARS.filter((v) => v !== name && !locked[v])

  for (let pass = 0; pass <= VARS.length; pass++) {
    const x = { ...start }
    held.forEach((value, v) => { x[v] = value })
    let solved = false
    for (let i = 0; i < 40; i++) {
      // Share of the top handle speed in use, and the muscle relation
      // g = log F − log(F₀·(1 − v ÷ v₀)), zero on the limit.
      const u = handleSpeed(Math.exp(x.power), Math.exp(x.drag)) / limits.maxHandleSpeed
      if (!(u < 1)) return null
      const r = [
        rowSum(ROWS[0], x) - c0,
        rowSum(ROWS[1], x) - c1,
        x.force - Math.log(limits.maxForce * (1 - u)) + MUSCLE_MARGIN,
      ]
      if (Math.max(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[2])) < 1e-12) {
        solved = true
        break
      }
      const q = u / (1 - u) / 3
      const grad: Record<StrokeVar, number> = { power: q, drag: -q, force: 1, rate: 0, length: 0, ratio: 0 }
      const a = [ROWS[0], ROWS[1], grad].map((row) => free.map((v) => row[v]))
      // The smallest step d over the free sliders with a·d = −r: d = aᵀ·w,
      // where (a·aᵀ)·w = −r.
      const m = a.map((ri) => a.map((rj) => ri.reduce((sum, value, k) => sum + value * rj[k], 0)))
      const w = solve3(m, r.map((value) => -value))
      if (!w) return null
      free.forEach((v, k) => { x[v] += a[0][k] * w[0] + a[1][k] * w[1] + a[2][k] * w[2] })
    }
    if (!solved) return null
    const out = free.find((v) => {
      const { min, max } = STROKE_RANGE[v]
      return x[v] < strokeCoord(v, min) - TOL || x[v] > strokeCoord(v, max) + TOL
    })
    if (out === undefined) {
      const next = { ...s }
      // Locked sliders keep their exact values; only the free ones and the
      // ones held at an end of their range are read back.
      free.forEach((v) => { next[v] = strokeFromCoord(v, x[v]) })
      ends.forEach((value, v) => { next[v] = value })
      next[name] = target
      return strokeBlock(next, limits) === null ? next : null
    }
    const { min, max } = STROKE_RANGE[out]
    const end = x[out] > strokeCoord(out, max) ? max : min
    ends.set(out, end)
    held.set(out, strokeCoord(out, end))
    free = free.filter((v) => v !== out)
  }
  return null
}

/** Solves the 3 × 3 system m·w = b. Null when it has no single answer. */
function solve3(m: number[][], b: number[]): number[] | null {
  const a = m.map((row, i) => [...row, b[i]])
  for (let col = 0; col < 3; col++) {
    let pivot = col
    for (let row = col + 1; row < 3; row++) if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row
    if (Math.abs(a[pivot][col]) < 1e-12) return null
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    for (let row = 0; row < 3; row++) {
      if (row === col) continue
      const f = a[row][col] / a[col][col]
      for (let k = col; k < 4; k++) a[row][k] -= f * a[col][k]
    }
  }
  return a.map((row, i) => row[3] / row[i])
}

const isBlock = (r: StrokeState | StrokeBlock): r is StrokeBlock => 'kind' in r

/**
 * Move one slider toward `target`, letting the unlocked ones take up the
 * change. When a limit is in the way the move stops at it, and `blockedBy`
 * says which.
 */
export function moveStroke(
  s: StrokeState,
  name: StrokeVar,
  target: number,
  locked: Readonly<Record<StrokeVar, boolean>>,
  limits: StrokeLimits,
): { state: StrokeState; blockedBy: StrokeBlock | null } {
  // The end of the moved slider's own range is not a stop worth reporting.
  target = Math.min(STROKE_RANGE[name].max, Math.max(STROKE_RANGE[name].min, target))
  if (locked[name] || target === s[name]) return { state: s, blockedBy: null }
  const direct = attempt(s, name, target, locked, limits)
  if (!isBlock(direct)) return { state: direct, blockedBy: null }
  if (direct.kind === 'locked') return { state: s, blockedBy: direct }

  let state = s
  let blockedBy: StrokeBlock = direct
  let lo = s[name]
  let hi = target
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    const r = attempt(s, name, mid, locked, limits)
    if (isBlock(r)) {
      hi = mid
      blockedBy = r
    } else {
      lo = mid
      state = r
    }
  }
  return { state, blockedBy }
}

// Starting points, tried in order: a middling drag and drive first, then the
// lighter, shorter strokes a smaller rower uses (at low power the handle is
// slow, and a long drive on a heavy drag leaves no time for the recovery).
const STARTS: ReadonlyArray<{ drag: number; length: number }> = [
  { drag: 120, length: 140 },
  { drag: 110, length: 135 },
  { drag: 100, length: 125 },
  { drag: 90, length: 115 },
  { drag: 80, length: 105 },
]

/** A starting stroke at this power and rate that sits inside the limits. */
export function initialStroke(power: number, rate: number, limits: StrokeLimits): StrokeState {
  const all = STARTS.map(({ drag, length }) => {
    const s = { power, rate, length, drag }
    return { ...s, force: forceFor(power, length, rate), ratio: strokeTiming(s, limits).ratio }
  })
  return all.find((s) => strokeBlock(s, limits) === null) ?? all[0]
}
