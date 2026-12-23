import { describe, expect, it } from 'vitest'
import {
  driftSessions,
  hrJumps,
  hrTrace,
  HR_TRACE_MIN_SPAN,
  liveDrift,
  rowDrift,
  rowDriftMessage,
  sessionStrokes,
  workoutDrift,
  type HrSample,
  type PieceStroke,
} from './drift'
import {
  bandMaxPower,
  fitProfile,
  formatTimeLeft,
  paceZone,
  timeLeftAtSplit,
  powerFromSplit,
  splitFromPower,
  trainingZoneFloors,
  trainingZoneOf,
  withZones,
  intervalZones,
  zoneMaxSplits,
  zonePillPower,
  zoneWorkSeconds,
} from './pacing'

// One sample every 5 s; heart rate is `hrAt(t)`.
function samples(untilSeconds: number, hrAt: (t: number) => number): HrSample[] {
  const out: HrSample[] = []
  for (let t = 0; t <= untilSeconds; t += 5) out.push({ t, hr: hrAt(t) })
  return out
}

describe('liveDrift', () => {
  it('reports no heart rate when every reading is zero', () => {
    expect(liveDrift(samples(900, () => 0)).state).toBe('no-hr')
  })

  it('stays in settling for the first 20 minutes', () => {
    expect(liveDrift(samples(1190, () => 140)).state).toBe('settling')
  })

  it('is ok when heart rate holds near the baseline', () => {
    const d = liveDrift(samples(2400, () => 140))
    expect(d.state).toBe('ok')
    if (d.state === 'ok') expect(d.deltaBeats).toBeCloseTo(0, 5)
  })

  // 140 through minute 20, then climbing 1 bpm a minute.
  const climbing = (t: number) => (t < 1200 ? 140 : 140 + (t - 1200) / 60)

  it('warns once heart rate is more than 5% over the baseline', () => {
    const d = liveDrift(samples(1800, climbing))
    expect(d.state).toBe('warn')
    if (d.state === 'warn') {
      expect(d.baseline).toBeCloseTo(140, 5)
      expect(d.deltaBeats).toBeGreaterThan(7)
    }
  })

  it('keeps warning while heart rate is still climbing', () => {
    expect(liveDrift(samples(3000, climbing)).state).toBe('warn')
  })

  it('stops warning once the higher heart rate has been level for 20 minutes', () => {
    // Climbs 12 bpm between minutes 20 and 32, then holds.
    const plateau = (t: number) => Math.min(climbing(t), 152)
    expect(liveDrift(samples(2100, plateau)).state).toBe('warn')
    const d = liveDrift(samples(3300, plateau))
    expect(d.state).toBe('level')
    if (d.state === 'level') expect(d.deltaBeats).toBeCloseTo(12, 5)
  })

  it('warns again if a level heart rate starts to climb', () => {
    const again = (t: number) => (t < 3300 ? Math.min(climbing(t), 152) : 152 + (t - 3300) / 60)
    expect(liveDrift(samples(3900, again)).state).toBe('warn')
  })

  it('does not judge drift for 20 minutes after heart rate jumps', () => {
    // 125 to 145 between one stroke and the next, as a wrist sensor can do.
    const step = (t: number) => (t < 1500 ? 125 : 145)
    expect(hrJumps(samples(2400, step))).toHaveLength(1)
    expect(liveDrift(samples(1800, step)).state).toBe('erratic')
    expect(liveDrift(samples(2690, step)).state).toBe('erratic')
    expect(liveDrift(samples(2760, step)).state).toBe('level')
  })

  it('does not call a single stray reading or a steady climb a jump', () => {
    expect(hrJumps(samples(1800, (t) => (t === 1000 ? 98 : 130)))).toHaveLength(0)
    expect(hrJumps(samples(2400, climbing))).toHaveLength(0)
  })

  it('does not warn at a 4% rise', () => {
    expect(liveDrift(samples(2400, (t) => (t < 1200 ? 150 : 156))).state).toBe('ok')
  })

  it('does not warn for a reading that only brushes the 5% line', () => {
    // Level at 147.5 (5.4% up) for a minute in every five, 146 (4.3%) otherwise,
    // on top of a climb that would otherwise count as rising.
    const brushing = (t: number) => (t < 1200 ? 140 : t % 300 < 60 ? 147.5 : 146) + (t > 1200 ? (t - 1200) / 2000 : 0)
    for (let end = 1500; end <= 2400; end += 15) {
      expect(liveDrift(samples(end, brushing)).state).not.toBe('warn')
    }
  })
})

// A piece at a constant 2:20 split (3.571 m/s), one stroke every 3 s.
function piece(untilSeconds: number, hrAt: (t: number) => number, speedAt: (t: number) => number = () => 500 / 140): PieceStroke[] {
  const out: PieceStroke[] = []
  let meters = 0
  for (let t = 0; t <= untilSeconds; t += 3) {
    meters += speedAt(t) * 3
    out.push({ t, meters, hr: hrAt(t) })
  }
  return out
}

describe('rowDrift', () => {
  it('rejects a row under 40 minutes', () => {
    expect(rowDrift(piece(1800, () => 140))).toEqual({ qualifies: false, reason: 'too-short' })
  })

  it('rejects a row without heart rate', () => {
    expect(rowDrift(piece(3600, () => 0))).toEqual({ qualifies: false, reason: 'no-hr' })
  })

  it('rejects a row where the split moved more than 2%', () => {
    const fading = piece(3600, () => 140, (t) => (t < 1950 ? 500 / 140 : 500 / 146))
    expect(rowDrift(fading)).toEqual({ qualifies: false, reason: 'unsteady' })
  })

  it('calls a flat heart rate steady', () => {
    const d = rowDrift(piece(3600, () => 140))
    expect(d.qualifies && d.verdict).toBe('steady')
  })

  it('ignores the first 15 minutes while heart rate climbs', () => {
    const d = rowDrift(piece(3600, (t) => (t < 900 ? 100 : 140)))
    expect(d.qualifies && d.driftPct).toBeCloseTo(0, 5)
  })

  it('gives no verdict when heart rate jumps about', () => {
    // Switches between 128 and 148 every 7 minutes at the same split.
    const d = rowDrift(piece(3600, (t) => (Math.floor(t / 420) % 2 ? 148 : 128)))
    expect(d.qualifies).toBe(false)
    if (!d.qualifies) expect(d.reason).toBe('erratic-hr')
    expect(rowDriftMessage(d)).toMatch(/jumped 10 bpm or more/)
  })

  it('calls a large rise high', () => {
    // Linear 140 → 160 from minute 5 to the end: past the warm-up, the halves
    // average about 148 and 156.
    const d = rowDrift(piece(3600, (t) => 140 + (20 * Math.max(0, t - 300)) / 3300))
    expect(d.qualifies).toBe(true)
    if (d.qualifies) {
      expect(d.driftPct).toBeGreaterThan(5)
      expect(d.verdict).toBe('high')
      expect(rowDriftMessage(d)).toMatch(/^Heart rate rose \d+ bpm .*probably above your LT1.*not drinking/)
    }
  })
})

describe('sessions', () => {
  const rest = (seconds: number) => ({ kind: 'duration', seconds })
  const iv = (band: string | undefined, seconds: number) => ({ band, rest: rest(seconds) })

  // Strokes every 3 s for `minutes` of interval `idx`, times restarting at 0.
  // Heart rate dips after a rest and otherwise follows `hrAt(work seconds)`.
  function interval(idx: number, minutes: number, hrAt: (work: number) => number) {
    const out = []
    for (let e = 3; e <= minutes * 60; e += 3) {
      const work = idx * minutes * 60 + e
      const dip = idx > 0 && e < 90 ? 20 : 0
      out.push({
        intervalIndex: idx,
        elapsedSeconds: e,
        distanceMeters: 1000 + work * 3.5,
        heartRate: hrAt(work) - dip,
      })
    }
    return out
  }
  const threeByThirty = (hrAt: (work: number) => number) => [
    ...interval(0, 30, hrAt),
    ...interval(1, 30, hrAt),
    ...interval(2, 30, hrAt),
  ]
  const workout = [iv('UT2', 180), iv('UT2', 180), iv('UT2', 0)]

  it('joins same-zone intervals separated by short rests', () => {
    expect(driftSessions(workout)).toEqual([[0, 1, 2]])
  })

  it('splits on a long rest, a zone change or a non-zone interval', () => {
    expect(driftSessions([iv('UT2', 600), iv('UT2', 60), iv('UT1', 60), iv('AT', 60), iv('UT1', 0)])).toEqual([
      [0],
      [1],
      [2],
      [4],
    ])
  })

  it('puts a session on one clock of work time', () => {
    const s = sessionStrokes(threeByThirty(() => 140), [0, 1, 2])
    expect(s[s.length - 1].t).toBe(5400)
    expect(s[s.length - 1].meters).toBeCloseTo((5400 - 3 * 3) * 3.5, 6) // each interval is measured from its first stroke
    expect(s.filter((x) => x.unsettled)).toHaveLength(2 * 99)
  })

  it('reads 3 x 30 min as one 90-minute session after the row', () => {
    // 10% per hour of work: high over 90 minutes, though no single
    // 30-minute interval would qualify.
    const d = workoutDrift(threeByThirty((w) => 140 * (1 + (0.1 * Math.max(0, w - 300)) / 3600)), workout)
    expect(d.qualifies).toBe(true)
    if (d.qualifies) expect(d.verdict).toBe('high')
  })

  it('does not count the dip after each rest as a fall in heart rate', () => {
    const d = workoutDrift(threeByThirty(() => 140), workout)
    expect(d.qualifies).toBe(true)
    if (d.qualifies) expect(d.driftPct).toBeCloseTo(0, 6)
  })

  it('does not read a slow warm-up and the climb back after each rest as drift', () => {
    // The shape of a real 4 x 20 min UT2 row with 1-minute rests: 20 minutes
    // to warm up from 92 to 117, then level within a few beats for an hour,
    // each interval starting 12 bpm down and taking over 5 minutes to come back.
    const level = [117, 122, 124, 125]
    const strokes = [0, 1, 2, 3].flatMap((idx) => {
      const out = []
      for (let e = 3; e <= 1200; e += 3) {
        const hr =
          idx === 0
            ? 92 + 25 * (1 - Math.exp(-e / 250))
            : level[idx] - 12 * Math.exp(-e / 200)
        out.push({ intervalIndex: idx, elapsedSeconds: e, distanceMeters: e * 3.4, heartRate: Math.round(hr) })
      }
      return out
    })
    const plan = [iv('UT2', 60), iv('UT2', 60), iv('UT2', 60), iv('UT2', 0)]
    for (let n = 20; n <= strokes.length; n += 5) {
      const upTo = strokes.slice(0, n)
      const idx = upTo[upTo.length - 1].intervalIndex
      const d = liveDrift(sessionStrokes(upTo, [0, 1, 2, 3].filter((i) => i <= idx)))
      expect(d.state).not.toBe('warn')
    }
    const d = workoutDrift(strokes, plan)
    expect(d.qualifies && d.verdict).toBe('steady')
  })

  it('carries the live baseline across rests', () => {
    const strokes = threeByThirty((w) => 140 * (1 + (0.1 * Math.max(0, w - 300)) / 3600))
    const upTo = (idx: number, elapsed: number) =>
      liveDrift(
        sessionStrokes(
          strokes.filter((s) => s.intervalIndex < idx || (s.intervalIndex === idx && s.elapsedSeconds <= elapsed)),
          [0, 1, 2].filter((i) => i <= idx),
        ),
      )
    expect(upTo(0, 1790).state).toBe('ok')
    // Just after the rest: heart rate shown, no comparison yet.
    const early = upTo(1, 60)
    expect(early.state).toBe('settling')
    if (early.state === 'settling') expect(early.hr).toBeLessThan(135)
    expect(upTo(2, 1500).state).toBe('warn')
  })
})

describe('zone max', () => {
  // 8:00 2K, Competitive tier: LT2 power is 70% of 2K power.
  const fit = withZones(fitProfile({ twoKSeconds: 480, tier: 'competitive' }), { ut2Pct: 75, ut1Pct: 90 })

  it('UT2 max is LT1, 87% of LT2 power', () => {
    expect(bandMaxPower('UT2', fit)).toBeCloseTo(0.87 * fit.cpWatts, 6)
    expect(splitFromPower(bandMaxPower('UT2', fit)!)).toBeCloseTo(141.6, 0)
  })

  it('UT1 max is LT2', () => {
    expect(bandMaxPower('UT1', fit)).toBeCloseTo(fit.cpWatts, 6)
  })

  it('AT has no max', () => {
    expect(bandMaxPower('AT', fit)).toBeNull()
  })

  it('uses a measured LT1 when one is entered', () => {
    const measured = withZones(fitProfile({ twoKSeconds: 480, tier: 'competitive' }), {
      ut2Pct: 75,
      ut1Pct: 90,
      lt1Watts: 118,
    })
    expect(bandMaxPower('UT2', measured)).toBe(118)
  })

  it('shows no max when the UT2 target is already above LT1', () => {
    const high = withZones(fitProfile({ twoKSeconds: 480, tier: 'competitive' }), { ut2Pct: 89, ut1Pct: 95 })
    expect(bandMaxPower('UT2', high)).toBeNull()
  })

  it('falls back to the guide when no zone settings are attached', () => {
    const bare = fitProfile({ twoKSeconds: 480, tier: 'competitive' })
    expect(bandMaxPower('UT2', bare)).toBeCloseTo(0.87 * bare.cpWatts, 6)
  })

  it('gives a max to any split that lands in UT2 or UT1, by split not by pill', () => {
    const lt2 = fit.cpWatts
    const at = (share: number) => splitFromPower(share * lt2)
    const maxes = zoneMaxSplits([at(0.75), at(0.8), at(0.9), at(1.0), at(1.3)], fit)
    expect(maxes[0]).toBeCloseTo(141.6, 0)
    expect(maxes[1]).toBeCloseTo(141.6, 0)
    expect(maxes[2]).toBeCloseTo(splitFromPower(lt2), 6)
    expect(maxes[3]).toBeNull()
    expect(maxes[4]).toBeNull()
  })

  it('sends TR and AN pills to the middle of TR and to 2K pace', () => {
    expect(trainingZoneOf(zonePillPower('TR', fit), fit)).toBe('TR')
    expect(zonePillPower('AN', fit)).toBeCloseTo(fit.p2kWatts, 6)
    expect(zonePillPower('UT2', fit)).toBeCloseTo(0.75 * fit.cpWatts, 6)
    expect(intervalZones([splitFromPower(0.75 * fit.cpWatts), 110], fit)).toEqual(['UT2', 'AN'])
  })
})

describe('paceZone', () => {
  // UT2 for a 7:54.8 2K, Competitive tier: max 2:20.0.
  const z = (live: number) => paceZone(live, 140.0)

  it('is on anywhere in the zone, however slow', () => {
    expect(z(141.1)).toBe('on')
    expect(z(147.0)).toBe('on')
    expect(z(160.0)).toBe('on')
  })

  it('is over only past the max', () => {
    expect(z(139.4)).toBe('over')
    expect(z(139.8)).toBe('on')
  })
})

describe('training zones', () => {
  const fit = withZones(fitProfile({ twoKSeconds: 474.8, tier: 'competitive' }), { ut2Pct: 75, ut1Pct: 90 })
  const lt2 = fit.cpWatts

  it('puts the edges at LT1, 5% either side of LT2, and 2K power', () => {
    const f = trainingZoneFloors(fit)
    expect(f.UT1).toBeCloseTo(0.87 * lt2, 6)
    expect(f.AT).toBeCloseTo(0.95 * lt2, 6)
    expect(f.TR).toBeCloseTo(1.05 * lt2, 6)
    expect(f.AN).toBeCloseTo(fit.p2kWatts, 6)
    expect(splitFromPower(f.UT1)).toBeCloseTo(140.0, 0)
    expect(splitFromPower(f.AN)).toBeCloseTo(118.7, 1)
  })

  it('places each band target in its own zone', () => {
    expect(trainingZoneOf(0.75 * lt2, fit)).toBe('UT2')
    expect(trainingZoneOf(0.9 * lt2, fit)).toBe('UT1')
    expect(trainingZoneOf(lt2, fit)).toBe('AT')
    expect(trainingZoneOf(1.2 * lt2, fit)).toBe('TR')
    expect(trainingZoneOf(fit.p2kWatts, fit)).toBe('AN')
    expect(trainingZoneOf(1.1 * fit.p2kWatts, fit)).toBe('AN')
  })

  it('adds up work time by zone for time and distance pieces', () => {
    const ut2 = splitFromPower(0.75 * lt2)
    const tr = splitFromPower(1.2 * lt2)
    const s = zoneWorkSeconds(
      [
        { work: { kind: 'duration', seconds: 1800 } },
        { work: { kind: 'distance', meters: 1000 } },
        { work: { kind: 'duration', seconds: 600 } },
      ],
      [ut2, tr, ut2],
      fit,
    )
    expect(s.UT2).toBe(2400)
    expect(s.TR).toBeCloseTo(2 * tr, 6)
    expect(s.UT1 + s.AT + s.AN).toBe(0)
    expect(powerFromSplit(tr)).toBeGreaterThan(1.05 * lt2)
  })
})

describe('time left to exhaustion', () => {
  const fit = fitProfile({ twoKSeconds: 474.8, tier: 'competitive' })

  it('is sustainable at or below critical power', () => {
    expect(timeLeftAtSplit(40, splitFromPower(fit.cpWatts), fit).kind).toBe('sustainable')
    expect(timeLeftAtSplit(0, splitFromPower(0.75 * fit.cpWatts), fit).kind).toBe('sustainable')
  })

  it('from fresh at 2K pace is the 2K time', () => {
    const t = timeLeftAtSplit(0, 474.8 / 4, fit)
    expect(t.kind).toBe('seconds')
    if (t.kind === 'seconds') expect(t.seconds).toBeCloseTo(474.8, 3)
  })

  it('is reserve left over the drain rate, and empty at 100%', () => {
    const split = splitFromPower(fit.cpWatts + 10)
    const t = timeLeftAtSplit(63, split, fit)
    if (t.kind === 'seconds') expect(t.seconds).toBeCloseTo((0.37 * fit.wPrimeJoules) / 10, 3)
    expect(timeLeftAtSplit(100, split, fit).kind).toBe('empty')
  })

  it('reads in rounded, plain words', () => {
    expect(formatTimeLeft({ kind: 'seconds', seconds: 1071 })).toBe('about 18 min left')
    expect(formatTimeLeft({ kind: 'seconds', seconds: 200 })).toBe('about 3.5 min left')
    expect(formatTimeLeft({ kind: 'seconds', seconds: 42 })).toBe('about 40 s left')
    expect(formatTimeLeft({ kind: 'empty' })).toBe('nothing left')
  })
})

describe('hrTrace', () => {
  const steady = Array.from({ length: 100 }, (_, i) => ({ t: i * 3, hr: 140 + (i % 2) }))

  it('keeps a minimum span so wobble stays small', () => {
    const tr = hrTrace(steady)!
    expect(tr.hi - tr.lo).toBe(HR_TRACE_MIN_SPAN)
    expect(tr.segments).toHaveLength(1)
  })

  it('breaks the line at a dropout and at a silence', () => {
    const r = steady.map((s, i) => (i === 50 ? { ...s, hr: 0 } : i >= 80 ? { ...s, t: s.t + 60 } : s))
    expect(hrTrace(r)!.segments.map((s) => s.length)).toEqual([50, 29, 20])
  })

  it('pins one wild reading to the edge without rescaling', () => {
    const r = steady.map((s, i) => (i === 50 ? { ...s, hr: 220 } : s))
    const tr = hrTrace(r)!
    expect(tr.hi).toBeLessThan(160)
    expect(tr.segments[0][50].y).toBe(1)
  })

  it('keeps the baseline in view', () => {
    expect(hrTrace(steady, 120)!.lo).toBeLessThan(120)
  })
})
