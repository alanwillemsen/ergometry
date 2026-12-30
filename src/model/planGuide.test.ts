import { describe, expect, it } from 'vitest'
import { PLAN_GUIDE, planPrompt } from './planGuide'
import { LT1_SHARE_OF_AT, TRAINING_ZONES, bandPower, fitProfile } from './pacing'
import { parsePlanText, plannedTests, sessionLoad } from './plan'
import { ATR_BACK_PAIN_PIECE_MINUTES, ATR_DEFAULT_PIECE_MINUTES, builderFromPlan } from './planBuilder'
import { checkPlan } from './planCheck'
import {
  HIGH_MIN_SECONDS,
  MAX_HARD_PER_7_DAYS,
  PHASE_LABEL,
  PHASE_TARGETS,
  PHASE_VOLUMES,
  RECOVERY_HOURS,
  THRESHOLD_MIN_SECONDS,
  TRAINING_PHASES,
  sessionKind,
} from './review'
import { parseShorthand, workoutFromShorthand } from './shorthand'
import { DEFAULT_RACE_RATE } from './strokeRate'

// The guide is what an AI assistant writes a plan from, so it has to describe
// the format the app reads and the numbers the app uses. Every example in it
// is read here by the app's own parser.

/** The text under a ### heading, up to the next one. */
function section(title: string): string {
  const from = PLAN_GUIDE.indexOf(`### ${title}\n`)
  expect(from, `section "${title}"`).toBeGreaterThanOrEqual(0)
  const to = PLAN_GUIDE.indexOf('\n### ', from + 1)
  return PLAN_GUIDE.slice(from, to < 0 ? undefined : to)
}

/** A section's table rows whose first cell is code: the code in each cell. */
function codeRows(text: string): string[][] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => /`([^`]+)`/.exec(cell)?.[1] ?? ''))
}

const csvBlocks = (text: string) => [...text.matchAll(/```csv\n([\s\S]*?)```/g)].map((m) => m[1])

describe('the plan guide', () => {
  it('writes only sessions the app reads as workouts', () => {
    const rows = codeRows(section('A session'))
    expect(rows.length).toBeGreaterThan(12)
    for (const [session] of rows) expect(parseShorthand(session), session).not.toBeNull()
    // Named in passing beside the 2k test.
    for (const test of ['6k test', '1k test']) {
      expect(section('A session')).toContain(`\`${test}\``)
      expect(parseShorthand(test), test).not.toBeNull()
    }
  })

  it('names as plain text only what the app keeps as written', () => {
    for (const text of ['Weights', 'Rest', 'Yoga 30 min', 'Water: 12 km steady']) {
      expect(section('A session')).toContain(`\`${text}\``)
      expect(parseShorthand(text), text).toBeNull()
    }
  })

  it('lists mistakes the app does not read, each with a correction it does', () => {
    const rows = codeRows(section('Mistakes that stop a session being read'))
    expect(rows.length).toBeGreaterThanOrEqual(6)
    for (const [wrong, right] of rows) {
      expect(parseShorthand(wrong), wrong).toBeNull()
      expect(parseShorthand(right), right).not.toBeNull()
    }
  })

  it('is right about what a missing zone means', () => {
    const mistakes = section('Mistakes that stop a session being read')
    const zones = (text: string) => {
      expect(mistakes).toContain(`\`${text}\``)
      return parseShorthand(text)!.map((iv) => iv.band ?? null)
    }
    expect(zones("60'")).toEqual([null])
    expect(zones("10' + 20' UT2")).toEqual([null, 'UT2'])
    expect(zones("10' UT2 + 20' UT2")).toEqual(['UT2', 'UT2'])
    expect(zones("(10' sr18 + 20' sr20) UT2")).toEqual(['UT2', 'UT2'])
  })

  it('shows tables the app reads without an error', () => {
    const blocks = csvBlocks(PLAN_GUIDE)
    expect(blocks.length).toBe(3)
    for (const block of blocks) {
      const read = parsePlanText(block)
      expect(read.errors, block).toEqual([])
      expect(read.plan.days.length).toBeGreaterThan(0)
    }
  })

  it('shows a targets table the app takes the targets from', () => {
    const [block] = csvBlocks(section('Blocks'))
    expect(parsePlanText(block).plan.targets).toEqual({
      accumulation: { UT2: 80, UT1: 12, AT: 6, TR: 1, AN: 1, volume: 100 },
      transmutation: { UT2: 65, UT1: 15, AT: 12, TR: 5, AN: 3, volume: 85 },
      realization: { UT2: 65, UT1: 10, AT: 10, TR: 8, AN: 7, volume: 50 },
    })
  })

  describe('its complete example', () => {
    const [example] = csvBlocks(section('A complete example'))
    const { plan, errors } = parsePlanText(example)

    it('is four whole weeks with a block on every day', () => {
      expect(errors).toEqual([])
      expect(plan.days.length).toBe(28)
      expect(plan.days[0].date).toBe('2027-01-04')
      expect(plan.days[27].date).toBe('2027-01-31')
      expect(plan.days.map((d) => d.block)).toEqual([
        ...Array(14).fill('accumulation'),
        ...Array(7).fill('transmutation'),
        ...Array(7).fill('realization'),
      ])
    })

    it('has every erg session read as a workout', () => {
      const asWritten = plan.days.flatMap((d) => d.sessions).filter((s) => !s.workout).map((s) => s.text)
      expect([...new Set(asWritten)].sort()).toEqual(['Rest', 'Weights'])
    })

    it('ends on a test the app will ask the result of', () => {
      expect(plannedTests(plan)).toEqual([{ date: '2027-01-30', meters: 2000 }])
    })

    it("keeps to the app's own rules for hard sessions", () => {
      for (const twoKSeconds of [390, 420, 480]) {
        const fit = fitProfile({ twoKSeconds, tier: 'competitive' })
        const zonesOf = (text: string) => {
          const workout = workoutFromShorthand(text)
          return workout ? sessionLoad(workout, fit)?.zones ?? null : null
        }
        expect(checkPlan(builderFromPlan(plan)!, zonesOf)).toEqual([])
      }
    })
  })

  it("gives the app's own block targets", () => {
    for (const phase of TRAINING_PHASES) {
      const row = [PHASE_LABEL[phase], ...TRAINING_ZONES.map((z) => PHASE_TARGETS[phase][z]), PHASE_VOLUMES[phase]]
      expect(section('Blocks')).toContain(`| ${row.join(' | ')} |`)
    }
  })

  it("gives the app's own rules for hard sessions", () => {
    const hard = section('Hard sessions')
    expect(hard).toContain(`at least ${HIGH_MIN_SECONDS / 60} minutes of work in TR or AN`)
    expect(hard).toContain(`at least ${THRESHOLD_MIN_SECONDS / 60} minutes in AT or above`)
    expect(hard).toContain(`No more than ${MAX_HARD_PER_7_DAYS} hard sessions in any 7 days`)
    expect(hard).toContain(`After a high-intensity session, ${RECOVERY_HOURS.high} hours`)
    expect(hard).toContain(`After a threshold session, ${RECOVERY_HOURS.threshold} hours`)
    expect(hard).toContain(`pieces of ${ATR_DEFAULT_PIECE_MINUTES} minutes`)
    expect(hard).toContain(`more than ${ATR_BACK_PAIN_PIECE_MINUTES} minutes without a break`)
  })

  it('is right that a test is a high-intensity session', () => {
    for (const twoKSeconds of [390, 420, 480]) {
      const fit = fitProfile({ twoKSeconds, tier: 'competitive' })
      for (const test of ['2k test', '6k test', '1k test']) {
        expect(section('Hard sessions')).toContain(`\`${test}\``)
        expect(sessionKind(sessionLoad(workoutFromShorthand(test)!, fit)!.zones), `${test} at ${twoKSeconds} s`).toBe('high')
      }
    }
  })

  it("gives the plan guide's race rate", () => {
    expect(section('Zones')).toContain(`races a 2K at ${DEFAULT_RACE_RATE} strokes a minute`)
  })

  it("gives the app's own zone targets", () => {
    const zones = section('Zones')
    expect(zones).toContain(`estimated at ${LT1_SHARE_OF_AT * 100}% of LT2 power`)
    expect(zones).toContain(`Target ${bandPower('UT2', 100)}% of LT2 power`)
    expect(zones).toContain(`Target ${bandPower('UT1', 100)}% of LT2 power`)
    expect(bandPower('AT', 100)).toBe(100)
  })
})

describe('planPrompt', () => {
  it('holds the whole guide and ends where the rower says what they want', () => {
    const prompt = planPrompt()
    expect(prompt).toContain(PLAN_GUIDE)
    expect(prompt.startsWith('Write me a training plan')).toBe(true)
    expect(prompt.trimEnd().endsWith(':')).toBe(true)
  })
})
