// The last metres of a 2K, drawn to scale: one boat on the line, the other
// the given distance short of it. Layout follows the race finish drawing in
// the Free Speed app, with the same rower icon.

// public/rower.svg is 1371 × 360. Measured from its path: the hull runs from
// x = 210 (stern) to x = 1336 (bow tip) and its waterline sits at y = 260.
const ICON_ASPECT = 1371 / 360
const HULL_START = 0.153
const HULL_END = 0.975
const HULL_SHARE = HULL_END - HULL_START
const WATERLINE = 0.722

const BOAT_METERS = 8.2 // racing single
const RACE_METERS = 2000

const WIDTH = 800
const TRACK_Y = 18
// Waterline to waterline between lanes of the finish drawing.
const LANE_PITCH = 36
const FINISH_X = WIDTH - 50
// Room kept left of the trailing boat for its label.
const LABEL_PX = 190

function Rower({ bowX, hullPx, y }: { bowX: number; hullPx: number; y: number }) {
  const w = hullPx / HULL_SHARE
  const h = w / ICON_ASPECT
  return (
    <image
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

const BOAT_INKS = ['#1f7a7a', '#8a5a00', '#c0304f']

export function RaceFinish({ boats }: { boats: FinishBoat[] }) {
  const widest = Math.max(...boats.map((b) => b.gapMeters))
  // Hull plus the oar that reaches past the stern.
  const boatSpan = BOAT_METERS * (1 + HULL_START / HULL_SHARE)
  const scale = Math.min(
    WIDTH / Math.max(60, widest + boatSpan + 25),
    (FINISH_X - LABEL_PX) / (widest + boatSpan),
  )
  const visible = WIDTH / scale
  const hullPx = BOAT_METERS * scale
  const x = (meters: number) => FINISH_X - (RACE_METERS - meters) * scale
  const trackH = boats.length * LANE_PITCH + 4
  const laneY = (i: number) => TRACK_Y + 28 + i * LANE_PITCH
  const step = visible <= 100 ? 20 : visible <= 300 ? 50 : 100
  const marks: number[] = []
  for (let d = RACE_METERS; x(d) > 20; d -= step) marks.push(d)
  const buoys: number[] = []
  for (let d = RACE_METERS; x(d) > -5; d -= 10) buoys.push(d)
  const caption = (b: FinishBoat) =>
    b.gapMeters < 0.05 ? `${b.label}, on the line` : `${b.label}, ${b.gapMeters.toFixed(1)} m back`

  return (
    <svg
      className="race-finish"
      viewBox={`0 0 ${WIDTH} ${TRACK_Y + trackH + 24}`}
      role="img"
      aria-label={`Finish of the 2K. ${boats.map(caption).join('. ')}.`}
    >
      <rect x={0} y={TRACK_Y} width={WIDTH} height={trackH} fill="#e3f2fd" stroke="#90caf9" />
      <line
        x1={FINISH_X} y1={TRACK_Y} x2={FINISH_X} y2={TRACK_Y + trackH}
        stroke="#ff5722" strokeWidth={3} strokeDasharray="4,4"
      />
      <text x={FINISH_X} y={TRACK_Y - 5} className="race-finish-line" textAnchor="middle">FINISH</text>

      {marks.map((d) => (
        <g key={d}>
          <line x1={x(d)} y1={TRACK_Y + trackH} x2={x(d)} y2={TRACK_Y + trackH + 5} className="race-finish-rule" />
          <text x={x(d)} y={TRACK_Y + trackH + 16} className="race-finish-mark" textAnchor="middle">
            {d} m
          </text>
        </g>
      ))}
      {/* A line of buoys between each pair of lanes. */}
      {boats.slice(1).map((_, i) =>
        buoys.map((d) => (
          <circle
            key={`${i}-${d}`} cx={x(d)} cy={laneY(i) + 11} r={2.5}
            fill="#dc2626" stroke="#991b1b" strokeWidth={0.8}
          />
        )),
      )}

      {boats.map((b, i) => {
        const bowX = x(RACE_METERS - b.gapMeters)
        return (
          <g key={b.label}>
            <Rower bowX={bowX} hullPx={hullPx} y={laneY(i)} />
            <text
              x={bowX - hullPx * 1.25 - 8} y={laneY(i) - 3}
              className="race-finish-boat" fill={BOAT_INKS[i % BOAT_INKS.length]} textAnchor="end"
            >
              {caption(b)}
            </text>
          </g>
        )
      })}
    </svg>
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

const COURSE_X = 110
const COURSE_W = WIDTH - COURSE_X - 30
const LANE_H = 26
const LANE_GAP = 30

// The whole 2K as one lane per boat: the split held over each stretch, and a
// marker where the reserve is empty.
export function RaceCourse({ plans }: { plans: RacePlan[] }) {
  const x = (meters: number) => COURSE_X + (meters / RACE_METERS) * COURSE_W
  const top = 22
  const height = top + plans.length * (LANE_H + LANE_GAP)
  const summary = plans
    .map((p) => {
      const pace = p.stretches.map((st) => `${st.split} to ${st.toMeters} m`).join(', then ')
      return `${p.label}: ${pace}; W′ empty at ${p.emptyAtMeters} m.`
    })
    .join(' ')
  return (
    <svg className="race-finish" viewBox={`0 0 ${WIDTH} ${height}`} role="img" aria-label={`Splits over the 2K. ${summary}`}>
      {[0, 500, 1000, 1500, 2000].map((d) => (
        <g key={d}>
          <line x1={x(d)} y1={top - 6} x2={x(d)} y2={height - LANE_GAP + 4} className="race-finish-rule race-finish-grid" />
          <text x={x(d)} y={top - 10} className="race-finish-mark" textAnchor="middle">{d} m</text>
        </g>
      ))}
      {plans.map((p, i) => {
        const y = top + i * (LANE_H + LANE_GAP)
        const atFinish = p.emptyAtMeters >= RACE_METERS
        let from = 0
        return (
          <g key={p.label}>
            <text x={COURSE_X - 10} y={y + LANE_H / 2 + 4} className="race-finish-boat race-finish-lane" textAnchor="end">
              {p.label}
            </text>
            {p.stretches.map((st) => {
              const x0 = x(from)
              const w = x(st.toMeters) - x0
              from = st.toMeters
              return (
                <g key={st.toMeters}>
                  <rect
                    x={x0 + 1} y={y} width={w - 2} height={LANE_H} rx={3}
                    className={st.faded ? 'race-finish-faded' : 'race-finish-held'}
                  />
                  <text x={x0 + w / 2} y={y + LANE_H / 2 + 5} className="race-finish-split" textAnchor="middle">
                    {st.split}
                  </text>
                </g>
              )
            })}
            {!p.note && <line
              x1={x(p.emptyAtMeters)} y1={y - 4} x2={x(p.emptyAtMeters)} y2={y + LANE_H + 4}
              className="race-finish-empty"
            />}
            <text
              x={x(p.emptyAtMeters) + (atFinish ? 3 : 0)} y={y + LANE_H + 18}
              className="race-finish-empty-label" textAnchor={atFinish ? 'end' : 'middle'}
            >
              {p.note ?? `W′ empty at ${atFinish ? 'the finish' : `${p.emptyAtMeters} m`}`}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
