// The last metres of a 2K, drawn to scale: one boat on the line, the other
// the given distance short of it. Layout follows the race finish drawing in
// the Free Speed app, with the same rower icon.
import { useEffect, useRef, useState, type RefObject } from 'react'

// public/rower.svg is 1371 × 360. Measured from its path: the hull runs from
// x = 210 (stern) to x = 1336 (bow tip) and its waterline sits at y = 260.
const ICON_ASPECT = 1371 / 360
const HULL_START = 0.153
const HULL_END = 0.975
const HULL_SHARE = HULL_END - HULL_START
const WATERLINE = 0.722

const BOAT_METERS = 8.2 // racing single
const RACE_METERS = 2000

// The drawings are laid out in CSS pixels at the width of the space they are
// given, so the lettering is the same size on a phone as on a desk. Below
// NARROW the labels move above their lanes to leave the width to the boats.
const FULL_WIDTH = 800
const MIN_WIDTH = 260
const NARROW = 520
const TRACK_Y = 18

function useDrawingWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(FULL_WIDTH)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // Fires once on observe, then on every change of width. A hidden drawing
    // reports 0 and keeps the width it had.
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth
      if (w > 0) setWidth(Math.min(FULL_WIDTH, Math.max(MIN_WIDTH, Math.round(w))))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function Rower({ bowX, hullPx, y }: { bowX: number; hullPx: number; y: number }) {
  const w = hullPx / HULL_SHARE
  const h = w / ICON_ASPECT
  return (
    <image
      className="race-finish-rower"
      href={`${import.meta.env.BASE_URL}rower.svg`}
      x={bowX - HULL_END * w}
      y={y - WATERLINE * h}
      width={w}
      height={h}
      opacity={0.85}
    />
  )
}

// A boat at the moment the winner crosses the line.
export interface FinishBoat {
  label: string
  // Metres short of the line; 0 for the boat on it.
  gapMeters: number
}

export function RaceFinish({ boats }: { boats: FinishBoat[] }) {
  const [ref, width] = useDrawingWidth()
  const narrow = width < NARROW
  const finishX = width - (narrow ? 24 : 50)
  // Room kept left of the trailing boat for its label, when it sits beside it.
  const labelPx = narrow ? 4 : 190
  // Waterline to waterline between lanes.
  const lanePitch = narrow ? 50 : 36
  const widest = Math.max(...boats.map((b) => b.gapMeters))
  // Hull plus the oar that reaches past the stern.
  const boatSpan = BOAT_METERS * (1 + HULL_START / HULL_SHARE)
  const scale = Math.min(
    width / Math.max(narrow ? 30 : 60, widest + boatSpan + (narrow ? 4 : 25)),
    (finishX - labelPx) / (widest + boatSpan),
  )
  const visible = width / scale
  const hullPx = BOAT_METERS * scale
  const x = (meters: number) => finishX - (RACE_METERS - meters) * scale
  const trackH = boats.length * lanePitch + 4
  const laneY = (i: number) => TRACK_Y + (narrow ? 38 : 28) + i * lanePitch
  const step = visible <= 40 ? 10 : visible <= 100 ? 20 : visible <= 300 ? 50 : 100
  const marks: number[] = []
  for (let d = RACE_METERS; x(d) > 20; d -= step) marks.push(d)
  const buoys: number[] = []
  for (let d = RACE_METERS; x(d) > -5; d -= 10) buoys.push(d)
  const caption = (b: FinishBoat) =>
    b.gapMeters < 0.05 ? `${b.label}, on the line` : `${b.label}, ${b.gapMeters.toFixed(1)} m back`

  return (
    <div ref={ref} className="race-finish-wrap">
      <svg
        className="race-finish"
        viewBox={`0 0 ${width} ${TRACK_Y + trackH + 24}`}
        role="img"
        aria-label={`Finish of the 2K. ${boats.map(caption).join('. ')}.`}
      >
        <rect x={0.5} y={TRACK_Y} width={width - 1} height={trackH} className="race-finish-water" />
        <line
          x1={finishX} y1={TRACK_Y} x2={finishX} y2={TRACK_Y + trackH}
          className="race-finish-empty" strokeDasharray="4,4"
        />
        <text x={finishX} y={TRACK_Y - 5} className="race-finish-line" textAnchor="middle">FINISH</text>

        {marks.map((d) => (
          <g key={d}>
            <line x1={x(d)} y1={TRACK_Y + trackH} x2={x(d)} y2={TRACK_Y + trackH + 5} className="race-finish-rule" />
            <text x={x(d)} y={TRACK_Y + trackH + 17} className="race-finish-mark" textAnchor="middle">
              {d} m
            </text>
          </g>
        ))}
        {/* A line of buoys between each pair of lanes. */}
        {boats.slice(1).map((_, i) =>
          buoys.map((d) => (
            <circle
              key={`${i}-${d}`} cx={x(d)} cy={laneY(i) + (narrow ? 12 : 11)} r={2.5}
              fill="#dc2626" stroke="#991b1b" strokeWidth={0.8}
            />
          )),
        )}

        {boats.map((b, i) => {
          const bowX = x(RACE_METERS - b.gapMeters)
          return (
            <g key={b.label}>
              <Rower bowX={bowX} hullPx={hullPx} y={laneY(i)} />
              {narrow ? (
                <text x={6} y={laneY(i) - 24} className={`race-finish-boat race-finish-ink-${(i % 3) + 1}`}>
                  {caption(b)}
                </text>
              ) : (
                <text
                  x={bowX - hullPx * 1.25 - 8} y={laneY(i) - 3}
                  className={`race-finish-boat race-finish-ink-${(i % 3) + 1}`} textAnchor="end"
                >
                  {caption(b)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// One boat's race for the course strip: its split over each stretch, and the
// distance at which its sprint reserve runs out.
export interface RacePlan {
  label: string
  // Stretches in order; each runs from the previous one's end to `toMeters`.
  stretches: { toMeters: number; split: string; faded?: boolean }[]
  emptyAtMeters: number
  // Overrides the "W′ empty at ..." note, for a boat that cannot empty it.
  note?: string
}

const LANE_H = 26
const LANE_GAP = 30
// Rough widths of the lettering, to keep it inside the drawing.
const SPLIT_CHAR_PX = 7.9
const NOTE_CHAR_PX = 6.4

// The whole 2K as one lane per boat: the split held over each stretch, and a
// marker where the reserve is empty.
export function RaceCourse({ plans }: { plans: RacePlan[] }) {
  const [ref, width] = useDrawingWidth()
  const narrow = width < NARROW
  const courseX = narrow ? 2 : 110
  const courseW = width - courseX - (narrow ? 2 : 30)
  // On a narrow drawing the lane's name sits above its bar, not beside it.
  const nameH = narrow ? 18 : 0
  const pitch = nameH + LANE_H + LANE_GAP
  const x = (meters: number) => courseX + (meters / RACE_METERS) * courseW
  const top = 22
  const height = top + plans.length * pitch
  const summary = plans
    .map((p) => {
      const pace = p.stretches.map((st) => `${st.split} to ${st.toMeters} m`).join(', then ')
      return `${p.label}: ${pace}; W′ empty at ${p.emptyAtMeters} m.`
    })
    .join(' ')
  return (
    <div ref={ref} className="race-finish-wrap">
      <svg className="race-finish" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Splits over the 2K. ${summary}`}>
        {[0, 500, 1000, 1500, 2000].map((d) => (
          <g key={d}>
            <line x1={x(d)} y1={top - 6} x2={x(d)} y2={height - LANE_GAP + 4} className="race-finish-rule race-finish-grid" />
            <text
              x={x(d)} y={top - 10} className="race-finish-mark"
              textAnchor={narrow && d === 0 ? 'start' : narrow && d === RACE_METERS ? 'end' : 'middle'}
            >
              {d} m
            </text>
          </g>
        ))}
        {plans.map((p, i) => {
          const y = top + i * pitch + nameH
          const atFinish = p.emptyAtMeters >= RACE_METERS
          const note = p.note ?? `W′ empty at ${atFinish ? 'the finish' : `${p.emptyAtMeters} m`}`
          // The note is centred on its marker unless that would run it off
          // either edge.
          const noteHalf = (note.length * NOTE_CHAR_PX) / 2
          const noteX = x(p.emptyAtMeters)
          const noteAt = atFinish || noteX + noteHalf > width - 2
            ? { x: Math.min(width - 2, noteX + 3), anchor: 'end' as const }
            : noteX - noteHalf < 2
              ? { x: 2, anchor: 'start' as const }
              : { x: noteX, anchor: 'middle' as const }
          let from = 0
          return (
            <g key={p.label}>
              {narrow ? (
                <text x={courseX + 1} y={y - 6} className="race-finish-boat race-finish-lane">{p.label}</text>
              ) : (
                <text x={courseX - 10} y={y + LANE_H / 2 + 4} className="race-finish-boat race-finish-lane" textAnchor="end">
                  {p.label}
                </text>
              )}
              {p.stretches.map((st) => {
                const x0 = x(from)
                const w = x(st.toMeters) - x0
                const first = from === 0
                from = st.toMeters
                // A split too wide for a short stretch is set against the
                // stretch's far end and runs back over the one before.
                const fits = st.split.length * SPLIT_CHAR_PX <= w - 6
                return (
                  <g key={st.toMeters}>
                    <rect
                      x={x0 + 1} y={y} width={w - 2} height={LANE_H} rx={3}
                      className={st.faded ? 'race-finish-faded' : 'race-finish-held'}
                    />
                    <text
                      x={fits ? x0 + w / 2 : first ? x0 + 4 : x0 + w - 4} y={y + LANE_H / 2 + 5}
                      className="race-finish-split" textAnchor={fits ? 'middle' : first ? 'start' : 'end'}
                    >
                      {st.split}
                    </text>
                  </g>
                )
              })}
              {!p.note && <line
                x1={x(p.emptyAtMeters)} y1={y - 4} x2={x(p.emptyAtMeters)} y2={y + LANE_H + 4}
                className="race-finish-empty"
              />}
              <text x={noteAt.x} y={y + LANE_H + 18} className="race-finish-empty-label" textAnchor={noteAt.anchor}>
                {note}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
