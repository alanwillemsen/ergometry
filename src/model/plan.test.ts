import { describe, expect, it } from 'vitest'
import {
  addDays,
  barPercent,
  daysBetween,
  examplePlanText,
  plannedTests,
  testToRecord,
  mondayOf,
  parsePlanText,
  parseTable,
  planDayMap,
  planWeek,
  sessionLoad,
  weekLoad,
} from './plan'
import { fitProfile } from './pacing'

const TODAY = new Date(2026, 11, 20) // Sunday 20 December 2026
const opts = { today: TODAY, dayFirst: false }

describe('day arithmetic', () => {
  it('steps over month, year and daylight-saving boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-14', 1)).toBe('2027-03-15')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(daysBetween('2026-12-20', '2027-01-04')).toBe(15)
  })
  it('finds the Monday of a week', () => {
    expect(mondayOf('2026-12-20')).toBe('2026-12-14') // a Sunday
    expect(mondayOf('2026-12-14')).toBe('2026-12-14')
    expect(mondayOf('2026-12-16')).toBe('2026-12-14')
  })
})

describe('parseTable', () => {
  it('splits a spreadsheet paste on tabs and keeps commas', () => {
    expect(parseTable('a\tb, c\td\n1\t\t3')).toEqual([['a', 'b, c', 'd'], ['1', '', '3']])
  })
  it('reads quoted cells with separators, line breaks and doubled quotes', () => {
    expect(parseTable('"Monday, January 4, 2027",2k\n"a\nb","say ""hi"""')).toEqual([
      ['Monday, January 4, 2027', '2k'],
      ['a\nb', 'say "hi"'],
    ])
  })
  it('leaves a quote inside a cell alone', () => {
    expect(parseTable('2027-01-04\t12 x 30" / 30"')).toEqual([['2027-01-04', '12 x 30" / 30"']])
  })
  it('drops blank rows and uses semicolons when they outnumber commas', () => {
    expect(parseTable('a;b\n\n;\nc;d')).toEqual([['a', 'b'], ['c', 'd']])
  })
})

describe('parsePlanText', () => {
  it('reads a pasted sheet with a header', () => {
    const { plan, errors } = parsePlanText(
      [
        'Date\tBlock\tSession\tSession 2',
        "2027-01-04\tAccumulation\t3 x 30' / 1'r UT2 sr18-20\tWeights",
        "2027-01-05\t\t2 x 20' / 5'r UT1",
        '2027-01-06\tT\tRest',
      ].join('\n'),
      opts,
    )
    expect(errors).toEqual([])
    expect(plan.days.map((d) => d.date)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06'])
    expect(plan.days.map((d) => d.block)).toEqual(['accumulation', 'accumulation', 'transmutation'])
    const [mon] = plan.days
    expect(mon.sessions.map((s) => s.text)).toEqual(["3 x 30' / 1'r UT2 sr18-20", 'Weights'])
    expect(mon.sessions[0].workout?.intervals).toHaveLength(3)
    expect(mon.sessions[1].workout).toBeNull()
    expect(plan.days[2].sessions[0]).toEqual({ text: 'Rest', workout: null })
  })

  it('finds columns by header name and ignores week and weekday columns', () => {
    const { plan, errors } = parsePlanText(
      ['Week,Day,Date,Phase,AM,PM', 'Week 1,Mon,2027-01-04,A,2k test,Weights', ',Tue,2027-01-05,,-,60\' UT2'].join('\n'),
      opts,
    )
    expect(errors).toEqual([])
    expect(plan.days[0].sessions.map((s) => s.text)).toEqual(['2k test', 'Weights'])
    expect(plan.days[1].sessions.map((s) => s.text)).toEqual(["60' UT2"])
    expect(plan.days[1].block).toBe('accumulation')
  })

  it('skips a title or note above the header', () => {
    const { plan, errors } = parsePlanText(
      ['Open this plan in Ergometry\thttps://example.org/plan#sheet=abc', 'Winter 2027', 'Date\tBlock\tSession', '2027-01-04\tA\t2k', 'soon\t\t6k'].join('\n'),
      opts,
    )
    expect(plan.days).toHaveLength(1)
    expect(plan.days[0]).toMatchObject({ date: '2027-01-04', block: 'accumulation' })
    expect(plan.days[0].sessions.map((s) => s.text)).toEqual(['2k'])
    expect(errors).toEqual(['Row 5: could not read "soon" as a date.'])
  })

  it('works without a header, with or without a block column', () => {
    const withBlock = parsePlanText("2027-01-04\tA\t2k\n2027-01-05\t\t6k", opts)
    expect(withBlock.plan.days.map((d) => d.block)).toEqual(['accumulation', 'accumulation'])
    expect(withBlock.plan.days[1].sessions[0].workout).not.toBeNull()
    const without = parsePlanText("2027-01-04\t2k\tWeights\n2027-01-05\t6k", opts)
    expect(without.plan.days[0].block).toBeNull()
    expect(without.plan.days[0].sessions).toHaveLength(2)
  })

  it('puts a row with no date, and the lines of one cell, on the day above', () => {
    const { plan, errors } = parsePlanText('2027-01-04\t2k\n\tWeights\n2027-01-05\t"6k\nCore"', opts)
    expect(errors).toEqual([])
    expect(plan.days[0].sessions.map((s) => s.text)).toEqual(['2k', 'Weights'])
    expect(plan.days[1].sessions.map((s) => s.text)).toEqual(['6k', 'Core'])
  })

  it('merges repeated dates and sorts the days', () => {
    const { plan } = parsePlanText('2027-01-05\t6k\n2027-01-04\t2k\n2027-01-05\tWeights', opts)
    expect(plan.days.map((d) => d.date)).toEqual(['2027-01-04', '2027-01-05'])
    expect(plan.days[1].sessions.map((s) => s.text)).toEqual(['6k', 'Weights'])
  })

  it('reads dates written in words, with the year taken from context', () => {
    const { plan, errors } = parsePlanText(
      'Mon 28 Dec\t2k\nTuesday, December 29\t2k\n30-Dec\t2k\nJan 2nd\t2k\n"Sunday, January 3, 2027"\t2k',
      opts,
    )
    expect(errors).toEqual([])
    expect(plan.days.map((d) => d.date)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-02', '2027-01-03'])
  })

  it('settles day/month order from the table, then from the fallback', () => {
    // 13 can only be a day.
    expect(parsePlanText('12/1/2027\t2k\n13/1/2027\t2k', opts).plan.days.map((d) => d.date)).toEqual(['2027-01-12', '2027-01-13'])
    expect(parsePlanText('1/12/2027\t2k\n1/13/2027\t2k', opts).plan.days.map((d) => d.date)).toEqual(['2027-01-12', '2027-01-13'])
    // Consecutive rows only make sense one way round.
    expect(parsePlanText('4/1/27\t2k\n5/1/27\t2k\n6/1/27\t2k', opts).plan.days.map((d) => d.date)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06'])
    expect(parsePlanText('1/4/27\t2k\n1/5/27\t2k\n1/6/27\t2k', { ...opts, dayFirst: true }).plan.days[0].date).toBe('2027-01-04')
    // One row: nothing to go on but the fallback.
    expect(parsePlanText('3/4/27\t2k', opts).plan.days[0].date).toBe('2027-03-04')
    expect(parsePlanText('3/4/27\t2k', { ...opts, dayFirst: true }).plan.days[0].date).toBe('2027-04-03')
    expect(parsePlanText('13/1/27\t2k\n1/13/27\t2k', opts).errors[0]).toMatch(/both day-first and month-first/)
  })

  it('reports rows it cannot place and carries on', () => {
    const { plan, errors } = parsePlanText('soon\t2k\n2027-02-30\t2k\n2027-01-04\tX\t6k\n\tCore', {
      ...opts,
    })
    expect(errors).toEqual([
      'Row 1: could not read "soon" as a date.',
      'Row 2: "2027-02-30" is not a real date.',
    ])
    expect(plan.days).toHaveLength(1)
    expect(plan.days[0].sessions.map((s) => s.text)).toEqual(['X', '6k', 'Core'])
    expect(parsePlanText('\tWeights\n2027-01-04\t2k', opts).errors).toEqual(['Row 1: no date for "Weights".'])
    expect(parsePlanText('Date\tBlock\tSession\n2027-01-04\tBase\t2k', opts).errors).toEqual([
      'Row 2: "Base" is not a block. Use A, T or R, or the full name.',
    ])
  })

  it('reads rows typed with spaces instead of columns', () => {
    const { plan, errors } = parsePlanText(
      "Date Block Session\n2027-01-04 A 3 x 30' / 1'r UT2 sr18-20  Weights\n4 Jan 2027 Core\n2027-01-05 4 x 2k / 5'r AT sr24, steady",
      opts,
    )
    expect(errors).toEqual([])
    expect(plan.days.map((d) => [d.date, d.block, d.sessions.map((s) => s.text)])).toEqual([
      ['2027-01-04', 'accumulation', ["3 x 30' / 1'r UT2 sr18-20", 'Weights', 'Core']],
      ['2027-01-05', 'accumulation', ["4 x 2k / 5'r AT sr24, steady"]],
    ])
    expect(plan.days[0].sessions[0].workout).not.toBeNull()
  })

  it('gives nothing for empty text', () => {
    expect(parsePlanText('  \n', opts)).toEqual({ plan: { days: [] }, errors: [] })
  })
})

describe('weeks and load', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const { plan, errors } = parsePlanText(examplePlanText(TODAY), opts)
  const days = planDayMap(plan)

  it('the example reads cleanly: four weeks from this Monday', () => {
    expect(errors).toEqual([])
    expect(plan.days).toHaveLength(28)
    expect(plan.days[0].date).toBe('2026-12-14')
    expect(plan.days.filter((d) => d.block === 'accumulation')).toHaveLength(14)
    expect(plan.days[27].block).toBe('realization')
    const plain = plan.days.flatMap((d) => d.sessions).filter((s) => !s.workout).map((s) => s.text)
    expect(new Set(plain)).toEqual(new Set(['Weights', 'Water: 16 km steady', 'Water: 18 km steady', 'Rest']))
  })

  it('a week takes the block most of its days are in', () => {
    expect(planWeek(days, '2026-12-14').block).toBe('accumulation')
    expect(planWeek(days, '2027-01-04').block).toBe('realization')
    const empty = planWeek(days, '2027-03-01')
    expect(empty.block).toBeNull()
    expect(empty.days.every((d) => d === null)).toBe(true)
  })

  it('sums work time by zone and counts what it could not read', () => {
    const week = planWeek(days, '2026-12-14')
    const load = weekLoad(week, (s) => sessionLoad(s.workout!, fit))
    expect(load.workouts).toBe(5)
    expect(load.other).toBe(4)
    // 90 + 60 + 90 min of UT2, 40 of UT1, 36 of AT.
    expect(load.zones.UT2).toBeCloseTo(240 * 60)
    expect(load.zones.UT1).toBeCloseTo(40 * 60)
    expect(load.zones.AT).toBeCloseTo(36 * 60)
    expect(load.workSeconds).toBeCloseTo(316 * 60)
    // Its distance is the sessions' own, at this rower's splits.
    const sessions = week.days.flatMap((d) => d?.sessions ?? []).filter((s) => s.workout)
    expect(load.meters).toBeCloseTo(sessions.reduce((sum, s) => sum + sessionLoad(s.workout!, fit)!.meters, 0))
    expect(load.meters).toBeGreaterThan(60_000)
  })

  it('describes one session for one rower', () => {
    const s = plan.days[0].sessions[0]
    const load = sessionLoad(s.workout!, fit)!
    expect(load.category).toBe('UT2')
    expect(load.workSeconds).toBe(5400)
    expect(load.restSeconds).toBe(120)
    expect(load.avgSplitSeconds).toBeGreaterThan(105)
    const test = sessionLoad(plan.days[26].sessions[0].workout!, fit)!
    expect(test.category).toBe('Test')
    expect(test.meters).toBeCloseTo(2000)
  })
})

describe('the length of a bar', () => {
  it('is the amount as a whole percentage of the biggest, and full with nothing to compare with', () => {
    expect(barPercent(30, 120)).toBe(25)
    expect(barPercent(120, 120)).toBe(100)
    expect(barPercent(130, 120)).toBe(100)
    expect(barPercent(0, 120)).toBe(0)
    expect(barPercent(30, 0)).toBe(100)
  })
})

describe("a plan's own block targets", () => {
  const days = "Date\tBlock\tSession\n2027-01-04\tAccumulation\t60' UT2 sr18-20\n2027-01-05\t\t4 x 2k / 5'r AT sr24"
  const table = (...rows: string[]) => ['Targets\tUT2 %\tUT1 %\tAT %\tTR %\tAN %\tVolume %', ...rows].join('\n')
  const read = (text: string) => parsePlanText(text, opts)
  const texts = (text: string) => read(text).plan.days.map((d) => [d.date, d.block, ...d.sessions.map((s) => s.text)])

  it('reads a targets table above the days, and reads the days as it would without one', () => {
    const text = `${table('Accumulation\t80\t10\t5\t3\t2\t100', 'Transmutation\t60\t15\t15\t7\t3\t80')}\n${days}`
    const { plan, errors } = read(text)
    expect(errors).toEqual([])
    expect(plan.targets).toEqual({
      accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2, volume: 100 },
      transmutation: { UT2: 60, UT1: 15, AT: 15, TR: 7, AN: 3, volume: 80 },
    })
    expect(texts(text)).toEqual(texts(days))
    expect(texts(days)).toHaveLength(2)
    // A plan with no table has no targets of its own.
    expect(read(days).plan.targets).toBeUndefined()
  })

  it('takes the columns in any order, percent signs, and a table with no volume', () => {
    const text = `Block targets\tAN\tTR\tAT\tUT1\tUT2\nRealization (1K)\t10%\t3%\t8%\t12%\t67%\n${days}`
    const { plan, errors } = read(text)
    expect(errors).toEqual([])
    expect(plan.targets).toEqual({ realization1k: { UT2: 67, UT1: 12, AT: 8, TR: 3, AN: 10 } })
    expect(texts(text)).toEqual(texts(days))
  })

  it('says what is wrong with a row, and leaves that block on the starting values', () => {
    const mix = read(`${table('Accumulation\t80\t10\t5\t3\t2\t100', 'Transmutation\t60\t15\t5\t7\t3\t80')}\n${days}`)
    expect(mix.errors).toEqual(['Targets for Transmutation: Adds up to 90%, not 100%. The starting values are used.'])
    expect(Object.keys(mix.plan.targets!)).toEqual(['accumulation'])
    const volume = read(`${table('Accumulation\t80\t10\t5\t3\t2\t500')}\n${days}`)
    expect(volume.errors).toEqual(['Targets for Accumulation: Volume needs a percentage from 10 to 100. The starting value is used.'])
    expect(volume.plan.targets).toEqual({ accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2 } })
    const text = `Targets\tUT2 %\tUT1 %\tAT %\nAccumulation\t80\t10\t10\n${days}`
    const short = read(text)
    expect(short.errors).toEqual(['The targets table needs a column for each of UT2, UT1, AT, TR and AN.'])
    expect(short.plan.targets).toBeUndefined()
    // The days are still read.
    expect(texts(text)).toEqual(texts(days))
  })
})

describe('the 1K realization block', () => {
  it('is read from the ways a coach might write it', async () => {
    const { readBlock } = await import('./plan')
    for (const cell of ['Realization (1K)', 'realization 1k', 'R 1K', 'Taper (1000m)', 'realisation(1k)']) {
      expect(readBlock(cell), cell).toBe('realization1k')
    }
    expect(readBlock('Realization')).toBe('realization')
    expect(readBlock('Accumulation (1K)')).toBeNull()
  })
})

describe('tests in the plan', () => {
  const { plan } = parsePlanText(
    "2027-01-09\t6k test\n2027-01-12\t6k UT2 sr20\n2027-01-16\t3 x 2k / 5'r AT\n2027-02-06\t2k test\tWeights\n2027-02-13\tRace day",
    opts,
  )

  it('finds the all-out 2Ks and 6Ks and nothing else', () => {
    expect(plannedTests(plan)).toEqual([
      { date: '2027-01-09', meters: 6000 },
      { date: '2027-02-06', meters: 2000 },
    ])
  })

  it('asks for the latest test that has been reached, for three weeks', () => {
    const none = new Set<string>()
    expect(testToRecord(plan, '2027-01-08', none)).toBeNull()
    expect(testToRecord(plan, '2027-01-09', none)).toEqual({ date: '2027-01-09', meters: 6000 })
    expect(testToRecord(plan, '2027-01-30', none)).toEqual({ date: '2027-01-09', meters: 6000 })
    expect(testToRecord(plan, '2027-01-31', none)).toBeNull()
    expect(testToRecord(plan, '2027-02-07', none)).toEqual({ date: '2027-02-06', meters: 2000 })
    // Once the latest is answered, an older one is not brought back.
    expect(testToRecord(plan, '2027-02-07', new Set(['2027-02-06|2000']))).toBeNull()
  })
})
