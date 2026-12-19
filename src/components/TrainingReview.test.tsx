import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { TrainingReviewReport } from './TrainingReview'
import { fitProfile } from '../model/pacing'
import { sampleLoggedResults } from '../model/reviewSample'
import { PHASE_TARGETS } from '../model/review'

describe('TrainingReviewReport', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const now = new Date(2026, 11, 18, 20, 0, 0)
  const tile = (name: string) => screen.getByText(name).nextElementSibling?.textContent

  it('covers every day until a run of days is picked on the calendar', () => {
    render(<TrainingReviewReport results={sampleLoggedResults(fit, now)} fit={fit} now={now} targets={PHASE_TARGETS} />)
    const day = (n: number) => screen.getByRole('button', { name: new RegExp(`^\\w+, \\w+ ${n},`) })
    const pressedDays = () => screen.getAllByRole('button', { pressed: true }).filter((b) => b.classList.contains('review-day'))
    expect(screen.getByRole('status')).toHaveTextContent('26 days')
    const allSessions = Number(tile('Sessions'))

    // Monday 7 to Sunday 13 December, tapped last day first.
    fireEvent.click(day(13))
    expect(screen.getByText('Now tap the last day.')).toBeInTheDocument()
    fireEvent.click(day(7))
    expect(screen.getByRole('status')).toHaveTextContent('7 days')
    expect(Number(tile('Sessions'))).toBeLessThan(allSessions)
    expect(pressedDays()).toHaveLength(7)
    expect(screen.getByRole('button', { name: 'Last week' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'This week' }))
    expect(screen.getByRole('status')).toHaveTextContent('5 days')
    fireEvent.click(screen.getByRole('button', { name: 'Last 4 weeks' }))
    expect(Number(tile('Sessions'))).toBe(allSessions)
  })

  it('shows your share beside the three block targets, each adding up to 100%', () => {
    render(<TrainingReviewReport results={sampleLoggedResults(fit, now)} fit={fit} now={now} targets={PHASE_TARGETS} />)
    const rows = within(screen.getAllByRole('table')[0]).getAllByRole('row')
    const ut2 = within(rows[2]).getAllByRole('cell').map((c) => c.textContent)
    expect(ut2.slice(-3)).toEqual(['75%', '60%', '65%'])
    const you = rows.slice(2, 7).map((r) => parseInt(within(r).getAllByRole('cell')[2].textContent!))
    expect(you.reduce((sum, v) => sum + v, 0)).toBe(100)
  })

  it('explains a block when its name is tapped', () => {
    render(<TrainingReviewReport results={sampleLoggedResults(fit, now)} fit={fit} now={now} targets={PHASE_TARGETS} />)
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Transmutation' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('2 to 4 weeks')
    expect(dialog).toHaveTextContent('60% UT2')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the last four weeks chosen when earlier weeks are shown, until all are asked for', () => {
    const results = sampleLoggedResults(fit, now)
    const asked: number[] = []
    const { rerender } = render(
      <TrainingReviewReport results={results} fit={fit} now={now} targets={PHASE_TARGETS} onShowEarlier={(n) => asked.push(n)} />,
    )
    fireEvent.click(screen.getByRole('button', { name: '12 more weeks' }))
    expect(asked).toEqual([12])
    rerender(<TrainingReviewReport results={results} fit={fit} now={now} targets={PHASE_TARGETS} weeks={8} />)
    expect(screen.getByRole('status')).toHaveTextContent('26 days')
    expect(screen.getByText('October 2026')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'All 8 weeks shown' }))
    expect(screen.getByRole('status')).toHaveTextContent('54 days')
  })

  it('shows one earlier month on its own, with that month chosen', () => {
    const asked: Array<[number, number]> = []
    const { rerender } = render(
      <TrainingReviewReport results={[]} fit={fit} now={now} targets={PHASE_TARGETS} onGoToMonth={(y, m) => asked.push([y, m])} />,
    )
    fireEvent.change(screen.getByRole('combobox', { name: 'Year' }), { target: { value: '2024' } })
    expect(asked).toEqual([[2024, 11]])
    rerender(
      <TrainingReviewReport
        results={[]}
        fit={fit}
        now={now}
        targets={PHASE_TARGETS}
        weeks={5}
        end={new Date(2024, 0, 31)}
        month={{ year: 2024, month: 0 }}
      />,
    )
    // Five weeks on the calendar, Monday 1 January to Sunday 4 February, with January's 31 days chosen.
    expect(screen.getByRole('status')).toHaveTextContent('31 days')
    expect(screen.getByRole('button', { name: 'January 2024' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'All 5 weeks shown' }))
    expect(screen.getByRole('status')).toHaveTextContent('35 days')
  })
})
