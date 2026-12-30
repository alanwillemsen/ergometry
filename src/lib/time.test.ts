import { describe, it, expect } from 'vitest'
import { formatTime, formatSplit, parseTime, sessionLength } from './time'

describe('parseTime', () => {
  it('parses m:ss', () => {
    expect(parseTime('7:00')).toBe(420)
    expect(parseTime('1:45.5')).toBeCloseTo(105.5, 5)
  })
  it('parses raw seconds', () => {
    expect(parseTime('420')).toBe(420)
  })
  it('parses h:mm:ss', () => {
    expect(parseTime('1:02:30')).toBe(3750)
  })
  it('rejects nonsense', () => {
    expect(Number.isNaN(parseTime('abc'))).toBe(true)
    expect(Number.isNaN(parseTime(''))).toBe(true)
  })
})

describe('formatTime', () => {
  it('formats sub-hour as m:ss.t', () => {
    expect(formatTime(420)).toBe('7:00.0')
    expect(formatTime(105.5)).toBe('1:45.5')
  })
  it('formats hours as h:mm:ss.t', () => {
    expect(formatTime(3750)).toBe('1:02:30.0')
  })
  it('handles invalid input', () => {
    expect(formatTime(-1)).toBe('—')
    expect(formatTime(NaN)).toBe('—')
  })
})

describe('formatSplit', () => {
  it('formats split as m:ss.t', () => {
    expect(formatSplit(105)).toBe('1:45.0')
    expect(formatSplit(120.4)).toBe('2:00.4')
  })
})

describe('seconds that round up to a whole minute', () => {
  it('carry into the minutes', () => {
    expect(formatSplit(119.96)).toBe('2:00.0')
    expect(formatSplit(59.97)).toBe('1:00.0')
    expect(formatSplit(119.94)).toBe('1:59.9')
    expect(formatTime(419.96)).toBe('7:00.0')
    expect(formatTime(3599.96)).toBe('1:00:00.0')
  })
})

describe('sessionLength', () => {
  it('gives the rowing and the time with rests, in minutes', () => {
    expect(sessionLength(75 * 60, 4 * 60)).toBe('75 min work · 79 min with rests')
    expect(sessionLength(75 * 60, 4 * 60, true)).toBe('75 min · 79 with rests')
    expect(sessionLength(90 * 60, 0)).toBe('90 min')
    // Rests too short to add a minute are not worth a second figure.
    expect(sessionLength(60 * 60, 20)).toBe('60 min')
  })
})
