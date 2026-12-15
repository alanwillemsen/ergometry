import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { SquadSheet } from './SquadSheet'

describe('SquadSheet', () => {
  it('shows one row of splits per rower for the chosen workout', () => {
    render(
      <SquadSheet
        rowers={[
          { id: 'a', name: 'Alex', twoK: '6:40', sixK: '21:30' },
          { id: 'b', name: 'Sam', twoK: '7:30' },
          { id: 'c', name: 'Bad', twoK: 'nope' },
        ]}
        defaultTier="competitive"
        workoutId="preset:6x1k-3"
        savedWorkouts={[]}
        onRowersChange={() => {}}
        onDefaultTierChange={() => {}}
        onWorkoutIdChange={() => {}}
      />,
    )
    const table = screen.getByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(4)
    expect(within(table).getByText(/6 × 1000m \/ 3:00r/)).toBeInTheDocument()
    const cells = (i: number) => within(rows[i]).getAllByRole('cell').map((c) => c.textContent)
    const alex = cells(1)
    const sam = cells(2)
    expect(alex[0]).toMatch(/^1:\d\d\.\d$/)
    expect(alex[0]! < sam[0]!).toBe(true)
    expect(alex[2]).toBe('100%')
    expect(alex[3]).toBe('2K + 6K')
    expect(sam[3]).toBe('2K, Competitive')
    expect(cells(3)[0]).toBe('—')
  })
})
