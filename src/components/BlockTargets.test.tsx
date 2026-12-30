import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { BlockTargets, type BlockTargetInputs } from './BlockTargets'
import { PHASE_TARGETS, resolvePhaseTargets, resolvePhaseVolumes } from '../model/review'

const volume = (block: string) => screen.getByLabelText(`${block} volume, percent of the max weekly volume`) as HTMLInputElement

describe('training block targets', () => {
  it('shows each block its starting volume beside its zone mix', () => {
    render(<BlockTargets targets={null} onChange={() => {}} />)
    expect(['Accumulation', 'Transmutation', 'Realization', 'Realization (1K)'].map((b) => volume(b).value)).toEqual(['100', '85', '45', '45'])
    expect((screen.getByLabelText('Transmutation AT, percent of rowing time') as HTMLInputElement).value).toBe('15')
  })

  it('keeps a typed volume in the row, apart from the zones that add up to 100%', () => {
    const onChange = vi.fn()
    render(<BlockTargets targets={null} onChange={onChange} />)
    fireEvent.change(volume('Realization'), { target: { value: '55' } })
    const saved = onChange.mock.calls[0][0] as BlockTargetInputs
    expect(saved.realization).toEqual({ ...PHASE_TARGETS.realization, volume: 55 })
    expect(resolvePhaseVolumes(saved).realization).toBe(55)
    expect(resolvePhaseTargets(saved)).toEqual(PHASE_TARGETS)
  })

  it('shows the starting volume for a row saved without one', () => {
    render(<BlockTargets targets={{ ...PHASE_TARGETS, accumulation: { UT2: 80, UT1: 10, AT: 5, TR: 3, AN: 2 } }} onChange={() => {}} />)
    expect(volume('Accumulation').value).toBe('100')
    expect((screen.getByLabelText('Accumulation UT2, percent of rowing time') as HTMLInputElement).value).toBe('80')
  })

  it('shows the starting values for a block the plan has no row for', () => {
    render(<BlockTargets targets={{ realization: { ...PHASE_TARGETS.realization, volume: 50 } }} onChange={() => {}} />)
    expect(['Accumulation', 'Transmutation', 'Realization'].map((b) => volume(b).value)).toEqual(['100', '85', '50'])
    expect(screen.getByRole('button', { name: 'Reset to the starting values' })).toBeInTheDocument()
  })

  it('says when a volume cannot be used, and what is used instead', () => {
    render(<BlockTargets targets={{ ...PHASE_TARGETS, transmutation: { ...PHASE_TARGETS.transmutation, volume: 500 } }} onChange={() => {}} />)
    expect(screen.getByText(/Transmutation: Volume needs a percentage from 10 to 100\. 85% of the max weekly volume is used until it does\./)).toBeInTheDocument()
    expect(volume('Transmutation')).toHaveAttribute('aria-invalid', 'true')
  })
})
