import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PlanBuilder, type PlanBuilderProps } from './PlanBuilder'
import { fitProfile, type FittedProfile } from '../model/pacing'
import { PHASE_TARGETS } from '../model/review'
import { emptyBuilderPlan } from '../model/planBuilder'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const now = new Date(2027, 0, 4, 9, 0, 0) // Monday 4 January 2027

const build = (props: Partial<PlanBuilderProps> = {}, profile: FittedProfile | null = fit) =>
  render(
    <PlanBuilder
      fit={profile}
      initial={emptyBuilderPlan('2027-01-04', 1)}
      library={[]}
      onSave={() => {}}
      onDelete={() => {}}
      onCancel={() => {}}
      now={now}
      {...props}
    />,
  )

const volume = () => screen.getByLabelText('Max weekly volume') as HTMLInputElement
const unit = (name: 'km' | 'hours') => screen.getByRole('button', { name })
const type = (value: string) => fireEvent.change(volume(), { target: { value } })
const fill = () => screen.getByRole('button', { name: 'Fill the plan' })
/** What a week of each block comes to, as the guide shows it: "Accumulation | 88 km | 6 h 15 min | 100% of max". */
const blocks = () =>
  [...document.querySelectorAll('.plan-guide-volumes > div')].map((div) =>
    [div.querySelector('dt')!, ...div.querySelectorAll('dd > *')].map((el) => el.textContent).join(' | '),
  )
/** The rowing in each week of the plan, as its check says it: "5 h 28 min". */
const weekTimes = () => [...document.querySelectorAll('.plan-check-total')].map((p) => p.textContent!.split(' of erg work')[0])
const minutes = (text: string) => {
  const m = /^(?:(\d+) h)? ?(?:(\d+) min)?$/.exec(text)!
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)
}
const blockVolume = (block: string) => screen.getByLabelText(`${block} volume, percent of the max weekly volume`) as HTMLInputElement

describe('weekly volume in the plan guide', () => {
  it('asks the coach for the max weekly volume, and will not fill the plan without it', () => {
    build()
    // How much to row is not worked out from the sessions: the box starts empty.
    expect(volume().value).toBe('')
    expect(volume()).not.toHaveAttribute('aria-invalid')
    expect(unit('km')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/Enter the rowing in the plan's biggest week, rests not counted\./)).toBeInTheDocument()
    expect(blocks()).toEqual([])
    expect(fill()).toBeDisabled()
    expect(screen.getByText('Enter the max weekly volume above first.')).toBeInTheDocument()
    type('88')
    expect(fill()).toBeEnabled()
    expect(screen.queryByText('Enter the max weekly volume above first.')).toBeNull()
    expect(blocks()).toEqual([
      'Accumulation | 88 km | 6 h 15 min | 100% of max',
      // 88 km at the accumulation mix is 6 h 14 min, and 85% of that to the five minutes is 5 h 15 min.
      'Transmutation | 76 km | 5 h 15 min | 85% of max',
      'Realization | 41 km | 2 h 50 min | 45% of max',
    ])
    // The volume is the coach's: a longer session does not change it, and nothing else is offered in its place.
    fireEvent.change(screen.getByLabelText('Longest session (minutes)'), { target: { value: '90' } })
    expect(volume().value).toBe('88')
    expect(blocks()[0]).toBe('Accumulation | 88 km | 6 h 15 min | 100% of max')
    expect(screen.queryByText(/Suggested/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Use it' })).toBeNull()
  })

  it('shows the same volume in kilometres or hours, and keeps what was typed through a look at the other', () => {
    build()
    type('88')
    fireEvent.click(unit('hours'))
    expect(volume().value).toBe('6.25')
    expect(blocks()[0]).toBe('Accumulation | 6 h 15 min | 88 km | 100% of max')
    fireEvent.click(unit('km'))
    type('70')
    const typed = blocks()
    expect(typed[0]).toMatch(/^Accumulation \| 70 km \| 4 h 5\d min \| 100% of max$/)
    fireEvent.click(unit('hours'))
    // The nearest quarter hour, for the box. The volume itself has not moved.
    expect(volume().value).toBe('5')
    expect(blocks()[0]).toMatch(/^Accumulation \| 4 h 5\d min \| 70 km \| 100% of max$/)
    fireEvent.click(unit('km'))
    expect(volume().value).toBe('70')
    expect(blocks()).toEqual(typed)
    // Typed in hours, it is hours.
    fireEvent.click(unit('hours'))
    type('4')
    expect(blocks()[0]).toMatch(/^Accumulation \| 4 h \| 5\d km \| 100% of max$/)
  })

  it("fills each week to the max weekly volume times its block's percentage, and shows about how far that is", () => {
    build()
    type('88')
    fireEvent.click(fill())
    const times = weekTimes()
    expect(times).toHaveLength(10)
    // Five accumulation weeks, three of transmutation, a taper week. The tenth is the test week, left as written.
    const sizes = [375, 375, 375, 375, 375, 320, 320, 320, 170]
    sizes.forEach((size, w) => expect(Math.abs(minutes(times[w]) - size), `week ${w + 1}: ${times[w]}`).toBeLessThanOrEqual(10))
    expect(document.querySelector('.plan-check-total')).toHaveTextContent(/of erg work, about 8\d km/)
  })

  it('takes the volume typed in hours', () => {
    build()
    fireEvent.click(unit('hours'))
    type('4')
    expect(blocks().map((b) => b.split(' | ')[1])).toEqual(['4 h', '3 h 25 min', '1 h 50 min'])
    fireEvent.click(fill())
    expect(Math.abs(minutes(weekTimes()[0]) - 240)).toBeLessThanOrEqual(10)
    expect(Math.abs(minutes(weekTimes()[8]) - 110)).toBeLessThanOrEqual(10)
  })

  it('will not fill a week bigger than its sessions hold', () => {
    build()
    type('200')
    expect(screen.getByText('6 sessions of up to 75 minutes hold at most 99 km (7 h) of rowing. Lower the volume, or allow a longer session.')).toBeInTheDocument()
    expect(fill()).toBeDisabled()
    type('')
    expect(screen.getByText('Enter the max weekly volume, in kilometres.')).toBeInTheDocument()
    type('5')
    expect(screen.getByText('The max weekly volume is at least 21 km (1 h 30 min).')).toBeInTheDocument()
    expect(fill()).toBeDisabled()
    type('80')
    expect(fill()).toBeEnabled()
  })

  it('counts the rests in the longest session, and says when a number is out of range', () => {
    build()
    type('95')
    expect(fill()).toBeEnabled()
    expect(screen.getByText('First stroke to last, rests included: the erg time to book.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Longest session (minutes)'), { target: { value: '30' } })
    expect(screen.getByText('The longest session is 45 to 120 minutes.')).toBeInTheDocument()
    expect(fill()).toBeDisabled()
    expect(screen.getByText('Put right what is marked above first.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Longest session (minutes)'), { target: { value: '75' } })
    expect(fill()).toBeEnabled()
    // Breaks as often as every ten minutes, which brings them into shorter sessions and leaves less of each session for rowing.
    const pieces = screen.getByLabelText('Break every (minutes)') as HTMLInputElement
    expect(pieces.value).toBe('20')
    expect(screen.getByText(/A session under 60 minutes is left whole\./)).toBeInTheDocument()
    fireEvent.change(pieces, { target: { value: '10' } })
    expect(screen.getByText(/A session under 30 minutes is left whole\./)).toBeInTheDocument()
    // The volume typed stays, and is now more than the sessions hold.
    expect(volume().value).toBe('95')
    expect(screen.getByText(/^6 sessions of up to 75 minutes hold at most 9\d km \(6 h 30 min\) of rowing\./)).toBeInTheDocument()
    expect(fill()).toBeDisabled()
    fireEvent.change(pieces, { target: { value: '5' } })
    expect(screen.getByText('A break every 10 to 120 minutes.')).toBeInTheDocument()
    expect(fill()).toBeDisabled()
  })

  it("sets the plan's own block targets, fits the weeks to them and saves them with the plan", () => {
    const onSave = vi.fn()
    build({ onSave })
    type('88')
    fireEvent.change(blockVolume('Transmutation'), { target: { value: '100' } })
    fireEvent.change(blockVolume('Realization'), { target: { value: '60' } })
    expect(blocks().map((b) => b.split(' | ').pop())).toEqual(['100% of max', '100% of max', '60% of max'])
    // The same hours are further in a block with more hard rowing.
    expect(blocks()[1]).toMatch(/^Transmutation \| 9\d km \| 6 h 15 min/)
    fireEvent.click(fill())
    const times = weekTimes()
    // A transmutation week that big is out of reach of its sessions, whose harder days are mostly rests.
    expect(minutes(times[5])).toBeGreaterThan(340)
    expect(Math.abs(minutes(times[8]) - 225)).toBeLessThanOrEqual(10)
    fireEvent.click(screen.getAllByRole('button', { name: 'Save plan' })[0])
    const saved = (onSave.mock.calls[0][0] as string).split('\n')
    expect(saved.slice(0, 6)).toEqual([
      'Targets\tUT2 %\tUT1 %\tAT %\tTR %\tAN %\tVolume %',
      'Accumulation\t75\t15\t7\t2\t1\t100',
      'Transmutation\t60\t15\t15\t7\t3\t100',
      'Realization\t65\t10\t10\t8\t7\t60',
      'Realization (1K)\t67\t12\t8\t3\t10\t45',
      'Date\tBlock\tSession',
    ])
  })

  it("checks each week against the plan's own zone mix, and goes back to the starting values when asked", () => {
    const onSave = vi.fn()
    build({ onSave })
    type('88')
    fireEvent.change(screen.getByLabelText('Accumulation UT2, percent of rowing time'), { target: { value: '80' } })
    // A row that does not add up to 100% is not used yet.
    expect(screen.getByText(/Accumulation: Adds up to 105%, not 100%\./)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Accumulation UT1, percent of rowing time'), { target: { value: '10' } })
    fireEvent.click(fill())
    const week1 = screen.getByRole('region', { name: 'Week 1' })
    expect(week1.querySelector('.plan-bcheck-numbers')).toHaveTextContent(/UT2 \d+% \(80%\)/)
    fireEvent.click(screen.getByRole('button', { name: 'Reset to the starting values' }))
    expect(week1.querySelector('.plan-bcheck-numbers')).toHaveTextContent(/UT2 \d+% \(75%\)/)
    fireEvent.click(screen.getAllByRole('button', { name: 'Save plan' })[0])
    expect((onSave.mock.calls[0][0] as string).split('\n')[0]).toBe('Date\tBlock\tSession')
  })

  it('starts from the targets a plan came with, and keeps them when the plan is filled again', () => {
    const onSave = vi.fn()
    const initial = { ...emptyBuilderPlan('2027-01-04', 1), targets: { transmutation: { ...PHASE_TARGETS.transmutation, volume: 70 } } }
    build({ initial, onSave })
    type('88')
    expect(blockVolume('Transmutation').value).toBe('70')
    expect(blocks()[1]).toMatch(/70% of max$/)
    fireEvent.click(fill())
    expect(blockVolume('Transmutation').value).toBe('70')
    fireEvent.click(screen.getAllByRole('button', { name: 'Save plan' })[0])
    expect(onSave.mock.calls[0][0] as string).toContain('Transmutation\t60\t15\t15\t7\t3\t70\n')
  })

  it("draws each week's bars against the plan's biggest week, so a taper week's are shorter", () => {
    build()
    type('88')
    fireEvent.click(fill())
    const bar = (week: number, label: 'Plan' | 'Target') =>
      [...screen.getByRole('region', { name: `Week ${week}` }).querySelectorAll<HTMLElement>('.review-bar')].find((el) =>
        el.getAttribute('aria-label')!.startsWith(`${label}:`),
      )!
    const size = (el: HTMLElement) => Number(/; (\d+)% of the plan's biggest week$/.exec(el.getAttribute('aria-label')!)![1])
    // The bar is as wide as it says, on a track that shows the room it leaves.
    for (const week of [1, 6, 9]) {
      for (const label of ['Plan', 'Target'] as const) {
        expect(bar(week, label).style.width).toBe(`${size(bar(week, label))}%`)
        expect(bar(week, label).parentElement).toHaveClass('review-track')
      }
    }
    expect([1, 6, 9].map((week) => size(bar(week, 'Target')))).toEqual([100, 85, 45])
    expect(size(bar(1, 'Plan'))).toBeGreaterThanOrEqual(98)
    expect(Math.abs(size(bar(6, 'Plan')) - 85)).toBeLessThanOrEqual(3)
    expect(Math.abs(size(bar(9, 'Plan')) - 45)).toBeLessThanOrEqual(3)
    // Each bar has its size beside it.
    const beside = [...screen.getByRole('region', { name: 'Week 9' }).querySelectorAll('.review-compare-size')].map((el) => el.textContent)
    expect(beside).toEqual([`${size(bar(9, 'Plan'))}%`, '45%'])
  })

  it('names the 1K taper when the plan ends on a 1K', () => {
    build()
    type('88')
    fireEvent.change(screen.getByLabelText('On the final day'), { target: { value: '1k test' } })
    expect(blocks()[2]).toMatch(/^Realization \(1K\) \| \d+ km \| 2 h 50 min \| 45% of max$/)
  })

  it('needs a profile, and says so', () => {
    build({}, null)
    expect(volume()).toBeDisabled()
    expect(unit('km')).toBeDisabled()
    expect(screen.getByText(/Needs a profile: add a 2K on the Profile tab/)).toBeInTheDocument()
    expect(blocks()).toEqual([])
    // The plan can still be filled, with the sessions as the guide writes them.
    expect(fill()).toBeEnabled()
  })
})
