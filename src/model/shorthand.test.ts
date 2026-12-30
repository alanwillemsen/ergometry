import { describe, expect, it } from 'vitest'
import { formatShorthand, parseShorthand, sessionName, shortName, splitTitle, withTitle, workoutFromShorthand } from './shorthand'
import { STARTER_WORKOUTS } from './starters'
import type { WorkoutInterval } from './workouts'

const mins = (m: number) => ({ kind: 'duration' as const, seconds: m * 60 })
const dist = (m: number) => ({ kind: 'distance' as const, meters: m })
const none = { kind: 'none' as const }

describe('parseShorthand', () => {
  it('reads count, work, rest, zone and rate', () => {
    const ivs = parseShorthand("3 x 30' / 1' UT2 r18-20")
    expect(ivs).toHaveLength(3)
    expect(ivs![0]).toEqual({ work: mins(30), rest: mins(1), band: 'UT2', rate: { min: 18, max: 20 } })
  })

  it('reads distances written as k, m or a bare number', () => {
    expect(parseShorthand('4 x 2k / 5\' AT r24')![0]).toEqual({
      work: dist(2000), rest: mins(5), band: 'AT', rate: { min: 24, max: 24 },
    })
    expect(parseShorthand('8 x 250m / 2\'')![0]).toEqual({ work: dist(250), rest: mins(2) })
    expect(parseShorthand('4x2000')![0]).toEqual({ work: dist(2000), rest: none })
    expect(parseShorthand('1.5k')![0].work).toEqual(dist(1500))
  })

  it('accepts the signs the app itself writes', () => {
    expect(parseShorthand('3 × 30′')).toEqual(parseShorthand("3 x 30'"))
    expect(parseShorthand('8 × 250m')).toHaveLength(8)
    expect(parseShorthand('60′ UT2 r18–20')![0].rate).toEqual({ min: 18, max: 20 })
  })

  it('reads a single piece, with or without the word test', () => {
    expect(parseShorthand('2K')).toEqual([{ work: dist(2000), rest: none }])
    expect(parseShorthand('6K test')).toEqual([{ work: dist(6000), rest: none }])
    expect(parseShorthand("60' UT2")).toEqual([{ work: mins(60), rest: none, band: 'UT2' }])
  })

  it('reads times as m:ss, minutes, seconds and hours', () => {
    expect(parseShorthand('5 x 5:00 / 5:00r')![0]).toEqual({ work: mins(5), rest: mins(5) })
    expect(parseShorthand('10 x 1:30 / 90s')![0]).toEqual({ work: { kind: 'duration', seconds: 90 }, rest: { kind: 'duration', seconds: 90 } })
    expect(parseShorthand('20 min UT1')![0].work).toEqual(mins(20))
    expect(parseShorthand('1h UT2')![0].work).toEqual(mins(60))
    expect(parseShorthand('10 x 1\'30" / 1\'')![0].work).toEqual({ kind: 'duration', seconds: 90 })
    expect(parseShorthand('12 x 30" / 30"')![0]).toEqual({
      work: { kind: 'duration', seconds: 30 }, rest: { kind: 'duration', seconds: 30 },
    })
  })

  it('reads a bare rest number as minutes up to 10 and seconds above', () => {
    expect(parseShorthand('4x2k/5r')![0].rest).toEqual(mins(5))
    expect(parseShorthand('8x500m/90r')![0].rest).toEqual({ kind: 'duration', seconds: 90 })
    expect(parseShorthand("4 x 10' w/ 2' rest")![0].rest).toEqual(mins(2))
    expect(parseShorthand("4 x 10' 2'r AT")![0]).toEqual({ work: mins(10), rest: mins(2), band: 'AT' })
  })

  it('maps TR and AN to a capped best effort', () => {
    expect(parseShorthand("5 x 5' / 5' TR")![0].zoneCap).toBe('TR')
    expect(parseShorthand('8 x 250m / 2\' AN')![0].zoneCap).toBe('AN')
    expect(parseShorthand("5 x 5' / 5' TR")![0].band).toBeUndefined()
  })

  it('treats a lower-case "at" before a zone or rate as the word', () => {
    expect(parseShorthand("3 x 20' / 3' at UT1")![0].band).toBe('UT1')
    expect(parseShorthand('4 x 2k / 5\' at r24')![0]).toEqual({ work: dist(2000), rest: mins(5), rate: { min: 24, max: 24 } })
    expect(parseShorthand("3 x 12' / 4' at")![0].band).toBe('AT')
    expect(parseShorthand("3 x 12' / 4' @ AT @ r24")![0]).toEqual({
      work: mins(12), rest: mins(4), band: 'AT', rate: { min: 24, max: 24 },
    })
  })

  it('joins sets with +', () => {
    const ivs = parseShorthand("2 x 20' / 5' UT1 + 10' AT")!
    expect(ivs).toHaveLength(3)
    expect(ivs.map((iv) => iv.band)).toEqual(['UT1', 'UT1', 'AT'])
    expect(ivs[2].rest).toEqual(none)
  })

  it('refuses text it does not fully understand', () => {
    for (const text of [
      '', 'Weights', 'Rest', "Water, 2 x 20' pieces", '4 x 2k hard', "3 x 30' UT2 UT1", '4 x 2k / 500m',
      '5 x', 'x 2k', "30' r99", '2k 6k', "4 x 10' / easy", '20', '12', 'AT', "0 x 10'", '4 x 2k r24 r26',
    ]) {
      expect(parseShorthand(text), text).toBeNull()
    }
  })
})

describe('formatShorthand', () => {
  it('writes each starter workout so that it reads back the same', () => {
    for (const w of STARTER_WORKOUTS) {
      const text = formatShorthand(w)
      expect(text, w.name).not.toBeNull()
      expect(parseShorthand(text!), text!).toEqual(w.intervals)
    }
  })

  it('writes typable text', () => {
    expect(formatShorthand(STARTER_WORKOUTS[0])).toBe("3 x 30' / 1' UT2")
    expect(formatShorthand({ intervals: parseShorthand('8x250m/2\' AN r36-40')! })).toBe("8 x 250m / 2' AN r36-40")
    expect(formatShorthand({ intervals: parseShorthand('5 x 1:30 / 45s')! })).toBe('5 x 1:30 / 0:45')
    expect(formatShorthand({ intervals: parseShorthand("2x20'/5' UT1 + 10' AT")! })).toBe("2 x 20' / 5' UT1 + 10' AT")
  })

  it('round-trips what it reads', () => {
    for (const text of [
      "3 x 30' / 1' UT2 r18-20", "4 x 2k / 5' AT r24", "8 x 250m / 2'", '2k', "60' UT2 r20", '5 x 1:30 / 0:45 TR',
      "2 x 20' / 5' UT1 + 10' AT + 4 x 500m / 2' AN r32",
    ]) {
      expect(formatShorthand({ intervals: parseShorthand(text)! }), text).toBe(text)
    }
  })

  it('writes every pace target a workout can hold, and reads it back', () => {
    const base: WorkoutInterval = { work: dist(2000), rest: none }
    const cases: [WorkoutInterval[], string][] = [
      [[{ ...base, cpPercent: 92 }], '2k 92% CP'],
      [[{ ...base, effortPercent: 80 }], '2k 80% effort'],
      [[{ ...base, lockedWbalPercent: 30 }], '2k redline 70%'],
      [[{ ...base, band: 'AT', bandPercent: 105, rate: { min: 28, max: 28 } }], '2k 105% AT r28'],
      [[{ ...base, notes: 'a [bracketed] note' }], '2k [a (bracketed) note]'],
      [[{ ...base, rest: mins(1), notes: 'one' }, { ...base, rest: mins(1), notes: 'two' }], "2k / 1' [one] + 2k / 1' [two]"],
      [[{ ...base, rest: mins(3) }, { ...base, rest: mins(3) }, base], "2 x 2k / 3' + 2k"],
    ]
    for (const [intervals, text] of cases) {
      expect(formatShorthand({ intervals }), text).toBe(text)
      expect(formatShorthand({ intervals: parseShorthand(text)! }), text).toBe(text)
    }
    expect(parseShorthand('2k 92% CP')).toEqual([{ ...base, cpPercent: 92 }])
    expect(parseShorthand('2k 105% of AT')).toEqual([{ ...base, band: 'AT', bandPercent: 105 }])
    expect(parseShorthand('2k 100% AT')).toEqual([{ ...base, band: 'AT' }])
    expect(parseShorthand('2k to redline 70%')).toEqual([{ ...base, lockedWbalPercent: 30 }])
    // A typed split is kept as a fraction of a percent: one decimal is within a tenth of a second.
    expect(formatShorthand({ intervals: [{ ...base, cpPercent: 92.3456 }] })).toBe('2k 92.3% CP')
    expect(formatShorthand({ intervals: [] })).toBeNull()
  })

  it('writes a ceiling on Redline last of all, and reads it back', () => {
    const intervals = parseShorthand("4 x 1k / 4'")!
    expect(formatShorthand({ intervals, maxRedline: 80 })).toBe("4 x 1k / 4' max redline 80%")
    expect(workoutFromShorthand("4 x 1k / 4' max redline 80%")).toMatchObject({ intervals, maxRedline: 80 })
    expect(workoutFromShorthand("4 x 1k / 4', max redline 100%")?.maxRedline).toBeUndefined()
    expect(formatShorthand({ intervals, maxRedline: 100 })).toBe("4 x 1k / 4'")
  })

  it('writes a run of pieces that repeats once, in brackets', () => {
    for (const text of [
      "3 x (4' UT1 r22 + 4' AT r26 + 2' TR r30) / 4'",
      "3 x (2 x (2' 96% AT r24 + 2' 104% AT r28) + 2' 96% AT r24) / 4'",
      "3 x (3 x (5' UT2 r18 + 3' UT2 r20 + 2' UT2 r22)) / 1'",
      "2 x (500m / 2' TR r30 + 1k / 2' TR r30 + 500m TR r30) / 3' + 10' UT2",
    ]) {
      expect(formatShorthand({ intervals: parseShorthand(text)! }), text).toBe(text)
    }
  })

  it('refuses a piece with two targets, or a share that makes no sense', () => {
    for (const text of ['2k AT 92% CP', '2k 95% AT TR', '2k 95% TR', '2k 0% CP', '2k redline 120%', '2k 80% effort redline 50%']) {
      expect(parseShorthand(text), text).toBeNull()
    }
  })
})

describe('a heading before the workout', () => {
  it('names the workout and leaves the intervals as they are', () => {
    const body = "3 x (2 x (2' 96% AT r24 + 2' 104% AT r28) + 2' 96% AT r24) / 4'"
    const w = workoutFromShorthand(`Threshold castle: ${body}`)!
    expect(w.name).toBe('Threshold castle')
    expect(w.intervals).toEqual(parseShorthand(body))
    expect(splitTitle(`Threshold castle: ${body}`)).toEqual({ title: 'Threshold castle', body })
    // A heading may have times and lengths in it.
    expect(workoutFromShorthand("3 x 1:30 on, hard: 3 x 1:30 / 1:30 AN")?.name).toBe('3 x 1:30 on, hard')
    expect(withTitle('Castle', "10' AT")).toBe("Castle: 10' AT")
    expect(withTitle('  ', "10' AT")).toBe("10' AT")
  })

  it('is not read into text that is not a workout, or out of a workout without one', () => {
    expect(workoutFromShorthand("Water: 2 x 20' pieces")).toBeNull()
    expect(splitTitle("Water: 2 x 20' pieces")).toEqual({ title: null, body: "Water: 2 x 20' pieces" })
    expect(splitTitle("5 x 5:00 / 5:00 TR")).toEqual({ title: null, body: '5 x 5:00 / 5:00 TR' })
    expect(parseShorthand("2' UT2 r18 [focus: legs]")).toHaveLength(1)
  })
})

describe('sets in brackets and notes', () => {
  it('repeats the sets in brackets, with the rest after each time through', () => {
    const ivs = parseShorthand("3 x (5' r18 + 3' r20 + 2' r22) / 1' UT2")!
    expect(ivs).toHaveLength(9)
    expect(ivs[0]).toEqual({ work: mins(5), rest: none, band: 'UT2', rate: { min: 18, max: 18 } })
    expect(ivs[2]).toEqual({ work: mins(2), rest: mins(1), band: 'UT2', rate: { min: 22, max: 22 } })
    expect(ivs[3]).toEqual(ivs[0])
    expect(ivs[8]).toEqual(ivs[2])
  })

  it('gives the zone and rate after the brackets to pieces with none of their own', () => {
    const ivs = parseShorthand("(10' + 2' r18 + 5' AT r24) UT2 r18-20")!
    expect(ivs.map((iv) => iv.band)).toEqual(['UT2', 'UT2', 'AT'])
    expect(ivs.map((iv) => iv.rate)).toEqual([{ min: 18, max: 20 }, { min: 18, max: 18 }, { min: 24, max: 24 }])
  })

  it('reads brackets inside brackets and beside other sets', () => {
    const ivs = parseShorthand("2 x (2 x (5' r18 + 3' r20 + 2' r22) + 5' r18) / 1' UT2 + 15' UT1 r20-22")!
    expect(ivs).toHaveLength(15)
    expect(ivs.reduce((sum, iv) => sum + (iv.work.kind === 'duration' ? iv.work.seconds : 0), 0)).toBe(65 * 60)
    expect(ivs.filter((iv) => iv.rest.kind !== 'none')).toHaveLength(2)
    expect(ivs[6]).toEqual({ work: mins(5), rest: mins(1), band: 'UT2', rate: { min: 18, max: 18 } })
    expect(ivs[14].band).toBe('UT1')
  })

  it('reads a note in square brackets, whatever is written in it', () => {
    expect(parseShorthand("2' UT2 r18 [legs only]")).toEqual([
      { work: mins(2), rest: none, band: 'UT2', rate: { min: 18, max: 18 }, notes: 'legs only' },
    ])
    expect(parseShorthand("2' / 1' [eyes closed, 10 strokes at a time + (relax)] UT2")![0]).toEqual({
      work: mins(2), rest: mins(1), band: 'UT2', notes: 'eyes closed, 10 strokes at a time + (relax)',
    })
    expect(parseShorthand("2 x 2' / 1' UT2 [feet out]")!.map((iv) => iv.notes)).toEqual(['feet out', 'feet out'])
  })

  it('writes a note back and reads it the same', () => {
    for (const text of ["10' UT2 r18-20 + 2' UT2 r18 [legs only] + 8' / 1' UT2 r18-20", "2k [negative split]"]) {
      expect(formatShorthand({ intervals: parseShorthand(text)! }), text).toBe(text)
    }
  })

  it('is not a workout when the brackets do not make sense', () => {
    for (const text of [
      "3 x (5' r18 + 3' r20", "5' r18) UT2", "()", "3 x () UT2", "2' UT2 [legs only", "2' UT2 []", "2' UT2 [a] [b]",
      "(5' + 3') [note] UT2", "(5' + 3' / 1') / 2' UT2", "(5' UT2 + 3') UT2 AT", "300 x (5' + 3') UT2",
    ]) {
      expect(parseShorthand(text), text).toBeNull()
    }
  })
})

describe('workoutFromShorthand', () => {
  it('names the workout after the text', () => {
    expect(workoutFromShorthand("  4 x 2k  / 5' AT ")?.name).toBe("4 x 2k / 5' AT")
    expect(workoutFromShorthand('Weights')).toBeNull()
  })
})

describe('a short name for a long line', () => {
  const name = (text: string) => workoutFromShorthand(text)?.name

  it('names a line of drills or rate steps by its pieces', () => {
    const drills =
      "(10' + 2' r18 [pause at body over] + 3' / 1' + 10' + 2' r18 [legs only] + 3' / 1' + " +
      "10' + 2' r18 [feet out] + 3') UT2 r18-20"
    expect(name(drills)).toBe("3 x 15' UT2 with drills")
    expect(name("6 x (5' r18 + 3' r20 + 2' r22 + 5' r18) / 1' UT2")).toBe("6 x 15' UT2 rate steps")
    // With no rest in it the whole row is one piece.
    expect(name("6 x (5' r18 + 3' r20 + 2' r22) UT2")).toBe("60' UT2 rate steps")
    // Steps of pace within a zone, with plain rowing either side.
    expect(name("10' UT2 + 3 x (2' 96% AT r24 + 2' 104% AT r28 + 2' 96% AT r24) / 4' + 10' UT2")).toBe(
      "10' UT2 + 3 x 6' AT steps + 10' UT2",
    )
    // The session is named for the rower, and the line is still what is rowed.
    expect(workoutFromShorthand(drills)?.intervals).toEqual(parseShorthand(drills))
    expect(sessionName(drills)).toBe("3 x 15' UT2 with drills")
    expect(sessionName('Weights')).toBe('Weights')
  })

  it('leaves a plain line as its own name', () => {
    for (const plain of [
      "3 x 20' / 5' UT1 r20-22 + 4 x 2' / 2' TR r28-30",
      "5 x 3k / 1' UT2 r18-20",
      // Zones that change with no rest between them are not steps.
      "10' UT2 + 20' UT1 + 10' UT2",
      // A note on a whole piece is not a drill within one.
      "3 x 20' / 5' UT1 [negative split]",
      '2K',
    ]) {
      expect(name(plain), plain).toBe(plain)
      expect(shortName(parseShorthand(plain)!, plain), plain).toBeNull()
    }
  })

  it('falls back to the zones when the pieces do not make a short name', () => {
    // Time and distance in one piece have no single length.
    expect(name("(10' + 500m r18 [legs only] + 3') UT2 r18-20")).toBe('UT2 with drills')
    expect(
      name("20' UT2 r18-20 + 3 x 10' / 4' AT r24-26 + 4 x 250m / 1' AN r34-36 + 6 x 1' / 1' TR r30 + 10' UT2 r18"),
    ).toBe('UT2 + AT + AN + TR')
    expect(name("8 x 500m / 2' + 4 x 250m / 1' + 2 x 1k / 5' + 6 x 100m / 1' + 3 x 750m / 3' + 1k + 2 x 300m / 1'")).toBe('Best effort')
  })

  it('names a long plain line by its pieces, with the rests and rates left out', () => {
    expect(name("8 x 500m / 2' r30-32 + 4 x 250m / 1' r34-36 + 2 x 1k / 5' r28-30 + 6 x 100m / 1' r40")).toBe(
      '8 x 500m + 4 x 250m + 2 x 1k + 6 x 100m',
    )
  })

  it('gives way to a heading', () => {
    expect(name("Easy hour: 6 x (5' r18 + 3' r20 + 2' r22) UT2")).toBe('Easy hour')
  })
})
