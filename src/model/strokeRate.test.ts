import { describe, expect, it } from 'vitest'
import { parseRaceRate, strokeLoad } from './strokeRate'

describe('stroke rate', () => {
  it('gives work per stroke against the 2K race stroke', () => {
    expect(strokeLoad(300, 34, 300, 34)).toBeCloseTo(1)
    expect(strokeLoad(165, 18, 300, 34)).toBeCloseTo(1.039, 3)
    expect(strokeLoad(231, 20, 300, 34)).toBeCloseTo(1.309, 3)
  })

  it('reads a typed race rate', () => {
    expect(parseRaceRate('34')).toBe(34)
    expect(parseRaceRate(' 33.5 ')).toBe(33.5)
    expect(parseRaceRate('')).toBeNull()
    expect(parseRaceRate('18')).toBeNull()
    expect(parseRaceRate('r34')).toBeNull()
  })
})
