import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { SessionAlternatives } from './SessionAlternatives'
import { fitProfile } from '../model/pacing'
import { savedSwaps, storeSwaps } from '../lib/planSwapsState'
import { swapKey } from '../model/planAdapt'

describe('SessionAlternatives', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const now = new Date(2027, 0, 11, 9, 0, 0) // Monday 11 January 2027
  const at = "3 x 10' / 4'r AT sr24-26"
  const steady = "3 x 30' / 1'r UT2 sr18-20"
  const planText = `2027-01-09\t${at}\n2027-01-11\t${at}\tWeights\n2027-01-12\t60' UT2 sr18-20\n2027-01-13\t${steady}`
  const open = (date: string, index = 0, library: string[] = []) => {
    const onChanged = vi.fn()
    const onClose = vi.fn()
    render(<SessionAlternatives fit={fit} planText={planText} library={library} date={date} index={index} onChanged={onChanged} onClose={onClose} now={now} />)
    return { onChanged, onClose }
  }

  beforeEach(() => localStorage.clear())

  it('offers a hard session as a ladder, pyramid or castle, showing where the minutes go', () => {
    const { onChanged } = open('2027-01-11')
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Change session')
    expect(dialog).toHaveTextContent('12 min UT1, 12 min AT, 6 min TR; planned 30 min AT.')
    // The castle is over-unders inside AT, so its minutes stay where they were planned.
    expect(dialog).toHaveTextContent("2' 96% AT sr24 + 2' 104% AT sr28")
    expect(dialog).toHaveTextContent('30 min AT; planned 30 min AT.')
    fireEvent.click(screen.getByRole('button', { name: /Pyramid/ }))
    // The choice is kept on the rower's own plan and handed back to be shown.
    const pyramid = "3 x 10' AT pyramid: 3 x (2' UT1 sr22 + 2' AT sr26 + 2' TR sr30 + 2' AT sr26 + 2' UT1 sr22) / 4'r"
    expect(savedSwaps()[swapKey('2027-01-11', 0, at)]).toEqual({ text: pyramid, same: true })
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: pyramid, swappedFrom: at, sameWork: true }))
  })

  it('offers a hard session an easy day, saying where the session goes', () => {
    const { onChanged } = open('2027-01-11')
    expect(screen.getByRole('dialog')).toHaveTextContent('trades places with the easy row on Tuesday')
    expect(screen.getByRole('dialog')).toHaveTextContent("(60' UT2 sr18-20), so the week keeps its work")
    fireEvent.click(screen.getByRole('button', { name: /Swap with Tuesday/ }))
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: "60' UT2 sr18-20", swappedFrom: at, movedTo: '2027-01-12' }))
    expect(Object.keys(savedSwaps())).toHaveLength(2)
  })

  it('offers a steady session other ways to row the same work and saved workouts, and no easy day', () => {
    const { onChanged } = open('2027-01-13', 0, ["85' UT2 sr20", "Long steady: 4 x 22' / 2'r UT2", "3 x 12' / 4'r AT"])
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Rate steps')
    expect(dialog).toHaveTextContent('Technical drills')
    expect(dialog).toHaveTextContent('By distance')
    expect(dialog).toHaveTextContent("85' UT2 sr20")
    expect(dialog).toHaveTextContent('Long steady')
    expect(dialog).not.toHaveTextContent("3 x 12' / 4'r AT")
    expect(dialog).not.toHaveTextContent('An easy day instead')
    fireEvent.click(screen.getByRole('button', { name: /Rate steps/ }))
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: "3 x (3 x (5' sr18 + 3' sr20 + 2' sr22)) / 1'r UT2" }))
  })

  it('offers a hard session saved workouts of the same kind and about the same work', () => {
    open('2027-01-11', 0, ["3 x 12' / 4'r AT", "Tempo 2ks: 4 x 2k / 5'r AT sr24", "8 x 500m / 2'r AN", "60' UT2"])
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent("3 x 12' / 4'r AT")
    expect(dialog).toHaveTextContent('Tempo 2ks')
    expect(dialog).not.toHaveTextContent('8 x 500m')
    expect(dialog).not.toHaveTextContent("60' UT2Each")
  })

  it('lets the rower edit the session, saying how the edit differs from the planned one', () => {
    const { onChanged } = open('2027-01-11')
    fireEvent.click(screen.getByRole('button', { name: 'Edit this session' }))
    // The editor takes the dialog's place, with nothing of the coach's plan-writing in it.
    const editor = screen.getByRole('dialog', { name: 'Edit session' })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(editor).toHaveTextContent('Same rowing time as planned · 30 min AT; planned 30 min AT')
    expect(editor).not.toHaveTextContent('Choose from the library')
    expect(editor).not.toHaveTextContent('Also save to my library')
    // Nothing to use until something has changed.
    const use = within(editor).getByRole('button', { name: 'Use on my plan' })
    expect(use).toBeDisabled()
    fireEvent.click(within(editor).getByRole('button', { name: 'One rep fewer' }))
    expect(editor).toHaveTextContent('10 min shorter than planned · 20 min AT; planned 30 min AT')
    fireEvent.click(use)
    const edited = "2 x 10' / 4'r AT sr24-26"
    expect(savedSwaps()[swapKey('2027-01-11', 0, at)]).toEqual({ text: edited, same: true })
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: edited, swappedFrom: at, sameWork: true }))
  })

  it('goes back to the choices when the editor is cancelled, changing nothing', () => {
    const { onChanged } = open('2027-01-11')
    fireEvent.click(screen.getByRole('button', { name: 'Edit this session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Change session')
    expect(onChanged).not.toHaveBeenCalled()
    expect(savedSwaps()).toEqual({})
  })

  it('edits a session already changed, against what the coach planned, and keeps its move', () => {
    // Monday's hard session has traded places with Tuesday's easy row.
    const mon = swapKey('2027-01-11', 0, at)
    const tue = swapKey('2027-01-12', 0, "60' UT2 sr18-20")
    storeSwaps({
      [mon]: { text: "60' UT2 sr18-20", pair: tue, movedTo: '2027-01-12' },
      [tue]: { text: at, pair: mon, movedFrom: '2027-01-11' },
    })
    const { onChanged } = open('2027-01-12')
    fireEvent.click(screen.getByRole('button', { name: 'Edit this session' }))
    const editor = screen.getByRole('dialog', { name: 'Edit session' })
    fireEvent.click(within(editor).getByRole('button', { name: 'One rep fewer' }))
    // Set against the hard session that moved here, not the easy row the coach had on Tuesday.
    expect(editor).toHaveTextContent('10 min shorter than planned · 20 min AT; planned 30 min AT')
    fireEvent.click(within(editor).getByRole('button', { name: 'Use on my plan' }))
    expect(savedSwaps()[tue]).toEqual({ text: "2 x 10' / 4'r AT sr24-26", pair: mon, movedFrom: '2027-01-11' })
    expect(savedSwaps()[mon]).toEqual({ text: "60' UT2 sr18-20", pair: tue, movedTo: '2027-01-12' })
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: "2 x 10' / 4'r AT sr24-26", movedFrom: '2027-01-11' }))
  })

  it('puts a changed session back, and offers nothing for a day gone by', () => {
    storeSwaps({ [swapKey('2027-01-11', 0, at)]: { text: "30' UT2 sr18-20" } })
    const { onChanged } = open('2027-01-11')
    expect(screen.getByRole('dialog')).toHaveTextContent('The planned session is dropped')
    fireEvent.click(screen.getByRole('button', { name: 'Put the planned session back' }))
    expect(savedSwaps()).toEqual({})
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ text: at }))
    open('2027-01-09')
    expect(screen.getAllByRole('dialog')[1]).toHaveTextContent('This day has gone by')
    expect(within(screen.getAllByRole('dialog')[1]).queryByRole('button', { name: 'Edit this session' })).toBeNull()
  })
})
