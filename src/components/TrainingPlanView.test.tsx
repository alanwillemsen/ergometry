import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TrainingPlanView } from './TrainingPlanView'
import type { TestProfile } from './TestResultPrompt'
import type { PlanSheetState } from '../lib/planSheetState'
import { fitProfile } from '../model/pacing'
import { PHASE_TARGETS } from '../model/review'

const sheet: PlanSheetState = {
  url: null,
  status: { kind: 'off' },
  syncedAt: null,
  googleAvailable: false,
  googleSignedIn: false,
  follow: () => null,
  unfollow: () => {},
  refresh: () => {},
  signIn: () => {},
  signOut: () => {},
  grantAccess: () => {},
  canEdit: false,
  createSheet: async () => null,
  saveRows: async () => null,
}

describe('TrainingPlanView', () => {
  const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
  const now = new Date(2027, 0, 11, 9, 0, 0) // Monday 11 January 2027
  const view = (planText: string, testProfile?: TestProfile, onPlanTextChange = vi.fn()) =>
    render(
      <TrainingPlanView
        fit={fit}
        planText={planText}
        onPlanTextChange={onPlanTextChange}
        sheet={sheet}
        targets={PHASE_TARGETS}
        testProfile={testProfile}
        onOpenSession={() => {}}
        now={now}
      />,
    )
  const profile = (over: Partial<TestProfile> = {}): TestProfile => ({
    fromTests: false,
    tierLabel: 'Competitive',
    twoKSeconds: 420,
    apply: vi.fn(),
    ...over,
  })

  beforeEach(() => localStorage.clear())

  it('asks for the time of a test that has come round and updates the profile with it', () => {
    const p = profile()
    view("2027-01-09\t2k test\n2027-01-12\t60' UT2", p)
    expect(screen.getByText(/You had a 2K test on Saturday/)).toBeInTheDocument()
    const update = screen.getByRole('button', { name: 'Update my profile' })
    expect(update).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/2K time/), { target: { value: '6:52.4' } })
    fireEvent.click(update)
    expect(p.apply).toHaveBeenCalledWith(2000, 412.4, 'fromTests')
    expect(screen.getByRole('status')).toHaveTextContent('Profile updated with your 2K of 6:52.4 (1:43.1 /500m)')
    expect(screen.queryByText(/You had a 2K test/)).not.toBeInTheDocument()
  })

  it('offers two ways to use a 6K when the profile is a 2K with a tier', () => {
    const p = profile()
    view('2027-01-09\t6k test', p)
    fireEvent.change(screen.getByLabelText(/6K time/), { target: { value: '22:30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Work from this 6K alone' }))
    expect(p.apply).toHaveBeenCalledWith(6000, 1350, 'anchor')
  })

  it('will not pair a 6K with a 2K it is faster than, and does not ask again once skipped', () => {
    const p = profile()
    const { unmount } = view('2027-01-09\t6k test', p)
    fireEvent.change(screen.getByLabelText(/6K time/), { target: { value: '20:30' } })
    expect(screen.getByRole('button', { name: 'Use it with my 2K' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(p.apply).not.toHaveBeenCalled()
    unmount()
    view('2027-01-09\t6k test', p)
    expect(screen.queryByText(/You had a 6K test/)).not.toBeInTheDocument()
  })

  it('lets the rower swap a hard session to come for an easy row and put it back', () => {
    const onChange = vi.fn()
    const text = "2027-01-09\t4 x 2k / 5' AT r24\n2027-01-11\t4 x 2k / 5' AT r24\tWeights\n2027-01-12\t60' UT2 r18-20"
    const { unmount } = view(text, undefined, onChange)
    // Only today's hard session and later ones can be swapped; the easy row cannot.
    const swap = screen.getAllByRole('button', { name: /Swap this session/ })
    expect(swap).toHaveLength(1)
    fireEvent.click(swap[0])
    // The dialog explains when to use it and says where the session will go.
    expect(screen.getByRole('dialog')).toHaveTextContent('it trades places with the easy row on Tuesday')
    fireEvent.click(screen.getByRole('button', { name: 'Swap the two days' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // It trades places with tomorrow's easy row.
    expect(screen.getByText(/Your swap for/)).toHaveTextContent("Your swap for 4 x 2k / 5' AT r24, which has moved to Tuesday")
    expect(screen.queryByRole('button', { name: /Swap this session/ })).not.toBeInTheDocument()
    // The coach's plan itself is untouched, and the swap is still there on the next visit.
    expect(onChange).not.toHaveBeenCalled()
    unmount()
    view(text, undefined, onChange)
    // Dropping it leaves both days easy; putting it back restores the coach's plan.
    fireEvent.click(screen.getByRole('button', { name: 'Drop it instead' }))
    expect(screen.getByText(/Your swap for/)).toHaveTextContent('It is dropped, not moved to a later day.')
    fireEvent.click(screen.getByRole('button', { name: 'Put it back' }))
    expect(screen.queryByText(/Your swap for/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Swap this session/ })).toHaveLength(1)
  })

  it('lets the rower row a steady session a different way and put it back', () => {
    const onChange = vi.fn()
    const text = "2027-01-09\t60' UT2 r18-20\n2027-01-11\t3 x 30' / 1' UT2 r18-20\tWeights\n2027-01-12\t4 x 2k / 5' AT r24\n2027-01-13\t30' UT2 r18-20 + 15' UT1 r20-22"
    const { unmount } = view(text, undefined, onChange)
    // Only an all-UT2 session from today on has the link.
    const link = screen.getAllByRole('button', { name: 'Row this a different way' })
    expect(link).toHaveLength(1)
    fireEvent.click(link[0])
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Rate steps')
    expect(dialog).toHaveTextContent('Technical drills')
    expect(dialog).toHaveTextContent('By distance')
    expect(dialog).toHaveTextContent('1 min longer than planned')
    fireEvent.click(screen.getByRole('button', { name: /Rate steps/ }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText(/Your choice in place of/)).toHaveTextContent("Your choice in place of 3 x 30' / 1' UT2 r18-20.")
    expect(screen.getAllByText("3 x (3 x (5' r18 + 3' r20 + 2' r22)) / 1' UT2").length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Row this a different way' })).not.toBeInTheDocument()
    // The coach's plan is untouched and the choice is still there on the next visit.
    expect(onChange).not.toHaveBeenCalled()
    unmount()
    view(text, undefined, onChange)
    fireEvent.click(screen.getByRole('button', { name: 'Put it back' }))
    expect(screen.queryByText(/Your choice in place of/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Row this a different way' })).toHaveLength(1)
  })

  it('checks an import before it is used and reads rows typed with spaces', () => {
    const onChange = vi.fn()
    view('', undefined, onChange)
    fireEvent.click(screen.getByRole('button', { name: 'Import a plan' }))
    const rows = screen.getByLabelText('Plan rows')
    const use = screen.getByRole('button', { name: 'Use this plan' })
    fireEvent.change(rows, { target: { value: 'nothing useful here' } })
    expect(screen.getByText(/No plan could be read from this/)).toBeInTheDocument()
    expect(use).toBeDisabled()
    fireEvent.change(rows, { target: { value: "2027-01-12 A 60' UT2" } })
    expect(screen.getByText(/understood as erg workouts/)).toHaveTextContent('Read 1 day: 1 session, 1 of them')
    fireEvent.click(use)
    expect(onChange).toHaveBeenCalledWith("2027-01-12 A 60' UT2")
  })
})
