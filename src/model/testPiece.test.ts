import { describe, it, expect } from 'vitest'
import { fitProfile, powerFromSplit } from './pacing'
import { NAMED_TIERS } from './roster'
import { TEST_DISTANCES, predictTestSeconds, twoKFromTest } from './testPiece'

describe('twoKFromTest', () => {
  it('returns the time itself for a 2K', () => {
    expect(twoKFromTest(2000, 470, 'competitive')).toBe(470)
  })

  it('inverts the tier prediction for every distance and tier', () => {
    for (const tier of NAMED_TIERS) {
      for (const meters of TEST_DISTANCES) {
        for (const twoK of [360, 420, 470, 540]) {
          const test = predictTestSeconds(meters, twoK, tier)
          expect(twoKFromTest(meters, test, tier)).toBeCloseTo(twoK, 1)
        }
      }
    }
  })

  it('gives a faster 2K for a less aerobic tier from the same 6K', () => {
    const sixK = 25 * 60
    const wc = twoKFromTest(6000, sixK, 'world-class')
    const comp = twoKFromTest(6000, sixK, 'competitive')
    const rec = twoKFromTest(6000, sixK, 'recreational')
    expect(rec).toBeLessThan(comp)
    expect(comp).toBeLessThan(wc)
  })

  it('pins threshold power more tightly from a 6K than from a 2K', () => {
    // From a 2K, CP spans the full tier ratio range (0.62–0.75 of 2K power).
    // From a 6K the same tiers disagree far less, because CP sits much closer
    // to 6K power than to 2K power.
    const sixK = 25 * 60
    const p6k = powerFromSplit(sixK / 12)
    const cpShare = (tier: 'world-class' | 'recreational') =>
      fitProfile({ twoKSeconds: twoKFromTest(6000, sixK, tier), tier }).cpWatts / p6k
    const spreadFrom6K = cpShare('world-class') / cpShare('recreational')
    const spreadFrom2K = 0.75 / 0.62
    expect(spreadFrom6K).toBeGreaterThan(1)
    expect(spreadFrom6K - 1).toBeLessThan((spreadFrom2K - 1) / 2)
  })

  it('returns NaN for times no plausible 2K can produce', () => {
    expect(twoKFromTest(6000, 600, 'competitive')).toBeNaN()
    expect(twoKFromTest(6000, 6 * 3600, 'competitive')).toBeNaN()
    expect(twoKFromTest(6000, NaN, 'competitive')).toBeNaN()
  })
})
