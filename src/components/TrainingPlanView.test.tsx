import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TrainingPlanView } from './TrainingPlanView'
import type { TestProfile } from './TestResultPrompt'
import type { PlanSheetState } from '../lib/planSheetState'
import { fitProfile } from '../model/pacing'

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
import { storeSwaps } from '../lib/planSwapsState'
import { swapKey, swapOut } from '../model/planAdapt'
import { parsePlanText, sessionLoad, type PlanSession } from '../model/plan'
import { planPrompt } from '../model/planGuide'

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

  it('shows what the rower changed on their own plan, and puts it back', () => {
    const onChange = vi.fn()
    const at = "4 x 2k / 5'r AT sr24"
    const steady = "60' UT2 sr18-20"
    const text = `2027-01-11\t${at}\tWeights\n2027-01-12\t${steady}\n2027-01-13\t3 x 10' / 4'r AT sr24-26`
    // A hard session traded with tomorrow's easy row, and one rowed as a pyramid: both chosen from the open session.
    const loadOf = (s: PlanSession) => (s.workout ? sessionLoad(s.workout, fit) : null)
    const { plan } = parsePlanText(text, { today: now })
    const pyramid = "3 x 10' AT pyramid: 3 x (2' UT1 sr22 + 2' AT sr26 + 2' TR sr30 + 2' AT sr26 + 2' UT1 sr22) / 4'r"
    storeSwaps({
      ...swapOut(plan, '2027-01-11', 0, loadOf),
      [swapKey('2027-01-13', 0, "3 x 10' / 4'r AT sr24-26")]: { text: pyramid, same: true },
    })
    view(text, undefined, onChange)
    expect(screen.getByText(/Your swap for/)).toHaveTextContent(`Your swap for ${at}, which has moved to Tuesday`)
    // The plan lists carry no links for changing a session: that is done from the session once open.
    expect(screen.queryByRole('button', { name: /Swap this session|different way|ladder/ })).not.toBeInTheDocument()
    // Dropping it leaves both days easy; putting it back restores the coach's plan.
    fireEvent.click(screen.getByRole('button', { name: 'Drop it instead' }))
    expect(screen.getByText(/Your swap for/)).toHaveTextContent('It is dropped, not moved to a later day.')
    fireEvent.click(screen.getByRole('button', { name: 'Put it back' }))
    expect(screen.queryByText(/Your swap for/)).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows a session by its heading and opens it with its place on the plan', () => {
    const onOpen = vi.fn()
    render(
      <TrainingPlanView
        fit={fit}
        planText={"2027-01-11\tThreshold castle: 3 x (2 x (2' 96% AT sr24 + 2' 104% AT sr28) + 2' 96% AT sr24) / 4'r\tWeights"}
        onPlanTextChange={() => {}}
        sheet={sheet}
        onOpenSession={onOpen}
        now={now}
      />,
    )
    // The Today card has the long line under the heading.
    expect(screen.getAllByText("3 x (2 x (2' 96% AT sr24 + 2' 104% AT sr28) + 2' 96% AT sr24) / 4'r").length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: /Threshold castle/ })[0])
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ workout: expect.objectContaining({ name: 'Threshold castle' }) }), { date: '2027-01-11', index: 0 })
  })

  it('opens the calendar on the day it is given, such as the session last looked at', () => {
    render(
      <TrainingPlanView
        fit={fit}
        planText={"2027-01-11\t60' UT2 sr18-20\n2027-02-17\t4 x 2k / 5'r AT sr24\tWeights"}
        onPlanTextChange={() => {}}
        sheet={sheet}
        onOpenSession={() => {}}
        initialDate="2027-02-17"
        now={now}
      />,
    )
    // The month shown is February, with that day's sessions listed under it.
    expect(screen.getByRole('button', { name: /^Wednesday.*17.*4 x 2k/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByText('Weights').length).toBeGreaterThan(0)
  })

  it('lists a day of the month on one click and opens its erg session on a double click', () => {
    const onOpen = vi.fn()
    render(
      <TrainingPlanView
        fit={fit}
        planText={"2027-01-11\t60' UT2 sr18-20\n2027-02-17\t4 x 2k / 5'r AT sr24\tWeights\n2027-02-18\t60' UT2 sr18-20\t8 x 250m / 1'r AN"}
        onPlanTextChange={() => {}}
        sheet={sheet}
        onOpenSession={onOpen}
        initialDate="2027-02-10"
        now={now}
      />,
    )
    const day = screen.getByRole('button', { name: /^Wednesday.*17.*4 x 2k/ })
    fireEvent.click(day)
    expect(day).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByText('Weights').length).toBeGreaterThan(0)
    expect(onOpen).not.toHaveBeenCalled()
    // The second click of a double click opens the one erg session, whatever else is on the day.
    fireEvent.click(day)
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ text: "4 x 2k / 5'r AT sr24" }), { date: '2027-02-17', index: 0 })
    // With two erg sessions there is no telling which is meant: the day is listed and that is all.
    onOpen.mockClear()
    const two = screen.getByRole('button', { name: /^Thursday.*18/ })
    fireEvent.click(two)
    fireEvent.click(two)
    expect(two).toHaveAttribute('aria-pressed', 'true')
    expect(onOpen).not.toHaveBeenCalled()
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

  it('copies the plan format for an AI to write a plan from, and says where it is when it cannot', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    view('')
    fireEvent.click(screen.getByRole('button', { name: 'Import a plan' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy instructions for an AI' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(planPrompt())
    expect(writeText.mock.calls[0][0]).toContain('Date,Block,Session')

    writeText.mockRejectedValue(new Error('refused'))
    fireEvent.click(screen.getByRole('button', { name: 'Copied' }))
    expect(await screen.findByRole('link', { name: 'llms.txt' })).toHaveAttribute('href', '/llms.txt')
  })

  it("checks a week against the plan's own targets, with its bars drawn against the plan's biggest week", () => {
    // Two hours in the first week, half an hour in this one. The plan sets its own taper: half the biggest week.
    view(
      [
        'Targets\tUT2 %\tUT1 %\tAT %\tTR %\tAN %\tVolume %',
        'Realization\t70\t10\t10\t5\t5\t50',
        'Date\tBlock\tSession',
        "2027-01-04\tAccumulation\t60' UT2 sr18-20",
        "2027-01-05\t\t60' UT2 sr18-20",
        "2027-01-11\tRealization\t30' UT2 sr18-20",
      ].join('\n'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Week' }))
    const plan = screen.getByRole('img', { name: "Plan: UT2 100%; 25% of the plan's biggest week" })
    expect(plan.style.width).toBe('25%')
    expect(plan.parentElement).toHaveClass('review-track')
    const target = screen.getByRole('img', { name: "Target: UT2 70%, UT1 10%, AT 10%, TR 5%, AN 5%; 50% of the plan's biggest week" })
    expect(target.style.width).toBe('50%')
    // Each bar has its size beside it, and the zone shares are in the table under them.
    expect([...document.querySelectorAll('.review-compare-size')].map((el) => el.textContent)).toEqual(['25%', '50%'])
    const cells = (row: string) => [...screen.getByRole('row', { name: new RegExp(`^${row} `) }).querySelectorAll('td')].map((td) => td.textContent)
    expect(cells('Plan')).toEqual(['100%', '0%', '0%', '0%', '0%'])
    expect(cells('Target')).toEqual(['70%', '10%', '10%', '5%', '5%'])
  })
})
