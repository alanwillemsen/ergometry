import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { PlanBuilder, type PlanBuilderProps } from './PlanBuilder'
import { fitProfile } from '../model/pacing'
import { emptyBuilderPlan, type BuilderPlan } from '../model/planBuilder'

const fit = fitProfile({ twoKSeconds: 420, tier: 'competitive' })
const now = new Date(2027, 0, 4, 9, 0, 0) // Monday 4 January 2027

const CASTLE = "Threshold castle: 3 x (2' 96% AT sr24 + 2' 104% AT sr28) / 4'r"
const STEADY = "3 x 30' / 1'r UT2"
const LIBRARY = [CASTLE, STEADY]

/** One week with these sessions on its Monday. */
const mondayOf = (sessions: string[]): BuilderPlan => {
  const plan = emptyBuilderPlan('2027-01-04', 1)
  plan.weeks[0].days[0] = sessions
  return plan
}

const build = (sessions: string[], props: Partial<PlanBuilderProps> = {}) =>
  render(
    <PlanBuilder
      fit={fit}
      initial={mondayOf(sessions)}
      library={LIBRARY}
      onSave={() => {}}
      onDelete={() => {}}
      onCancel={() => {}}
      now={now}
      {...props}
    />,
  )

const WHERE = 'Monday week 1, session 1'
const box = () => screen.getByLabelText(WHERE) as HTMLInputElement
const openLibrary = () => fireEvent.click(screen.getByRole('button', { name: `Choose from your library for ${WHERE}` }))
const NAME = 'Name on the calendar (optional)'
const editButton = () => screen.getByRole('button', { name: `Edit ${WHERE} in the workout editor` })

describe('a session of the plan builder', () => {
  afterEach(() => vi.restoreAllMocks())

  it('is filled from the library, under the workout\'s name', () => {
    build([''])
    openLibrary()
    const dialog = screen.getByRole('dialog', { name: 'Choose a session' })
    // A workout with no name of its own is listed by its line.
    expect(within(dialog).getByText(STEADY)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByText('Threshold castle'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(box().value).toBe(CASTLE)
    // Its name is there to read in the box, so nothing more is said about it.
    expect(document.querySelector('.plan-blisted')).toBeNull()
  })

  it('says what the calendar lists a long line as, when the line has no name', () => {
    build([STEADY])
    expect(document.querySelector('.plan-blisted')).toBeNull()
    fireEvent.change(box(), { target: { value: "6 x (5' sr18 + 3' sr20 + 2' sr22) UT2" } })
    expect(document.querySelector('.plan-blisted')).toHaveTextContent("Listed on the calendar as 60' UT2 rate steps")
    fireEvent.change(box(), { target: { value: "Easy hour: 6 x (5' sr18 + 3' sr20 + 2' sr22) UT2" } })
    expect(document.querySelector('.plan-blisted')).toBeNull()
  })

  it('labels the session boxes and opens the shorthand cheat sheet from the label', () => {
    build([STEADY])
    const head = document.querySelector('.plan-bhead') as HTMLElement
    expect(head).toHaveTextContent('Session, in shorthand or any text')
    fireEvent.click(within(head).getByRole('button', { name: 'shorthand' }))
    const sheet = screen.getByRole('dialog', { name: 'How to write a session' })
    expect(sheet).toHaveTextContent("3 x 30' / 1'r UT2 sr18-20")
    expect(sheet).toHaveTextContent("Text before a colon and a space is the session's name")
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('takes a test or a session that is not erg work from the same dialog', () => {
    build([STEADY])
    openLibrary()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(`in place of ${STEADY}`)
    fireEvent.click(within(dialog).getByRole('button', { name: '2k test' }))
    expect(box().value).toBe('2k test')
  })

  it('shows the library by zone', () => {
    build([''])
    openLibrary()
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'AT' }))
    expect(within(dialog).getByText('Threshold castle')).toBeInTheDocument()
    expect(within(dialog).queryByText(STEADY)).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'All' }))
    expect(within(dialog).getByText(STEADY)).toBeInTheDocument()
  })

  it('opens in the workout editor and is written back as a line, under the name given', () => {
    build(["4 x 2k / 5'r AT sr24"])
    fireEvent.click(editButton())
    const dialog = screen.getByRole('dialog', { name: 'Edit session' })
    expect(dialog).toHaveTextContent('Monday, week 1')
    fireEvent.change(within(dialog).getByLabelText(NAME), { target: { value: 'Tuesday 2ks' } })
    expect(dialog).toHaveTextContent("Written in the plan, in shorthand, as Tuesday 2ks: 4 x 2k / 5'r AT sr24")
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use in plan' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(box().value).toBe("Tuesday 2ks: 4 x 2k / 5'r AT sr24")
  })

  it('opens a named session with its name, and keeps the words of one left as it was', () => {
    build([CASTLE, '6K test'])
    fireEvent.click(editButton())
    expect((within(screen.getByRole('dialog')).getByLabelText(NAME) as HTMLInputElement).value).toBe('Threshold castle')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit Monday week 1, session 2 in the workout editor' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use in plan' }))
    expect((screen.getByLabelText('Monday week 1, session 2') as HTMLInputElement).value).toBe('6K test')
  })

  it('says in the editor what the calendar lists the session as, when it has no name', () => {
    build(["6 x (5' sr18 + 3' sr20 + 2' sr22) UT2"])
    fireEvent.click(editButton())
    const dialog = screen.getByRole('dialog')
    const name = within(dialog).getByLabelText(NAME) as HTMLInputElement
    // With no name the box shows the name the app makes, which is what the week grid shows too.
    expect(name.value).toBe('')
    expect(name.placeholder).toBe("60' UT2 rate steps")
    const hint = () => dialog.querySelector('.builder-name .hint')
    expect(hint()).toHaveTextContent("Left empty, the session is listed as 60' UT2 rate steps: a short name made from its pieces")
    // A name of the coach's own needs no explaining.
    fireEvent.change(name, { target: { value: 'Easy hour' } })
    expect(hint()).toBeNull()
    fireEvent.change(name, { target: { value: '123' } })
    expect(hint()).toHaveTextContent('A name needs a letter in it')
  })

  it('says a plain line with no name is listed as written', () => {
    build([STEADY])
    fireEvent.click(editButton())
    expect(screen.getByRole('dialog').querySelector('.builder-name .hint')).toHaveTextContent(
      `Left empty, the session is listed by its line: ${STEADY}.`,
    )
  })

  it('has nothing to edit when it is not an erg workout', () => {
    build(['Weights'])
    expect(editButton()).toBeDisabled()
  })

  it('asks before throwing away what was changed in the editor', () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    build([STEADY])
    fireEvent.click(editButton())
    fireEvent.change(screen.getByLabelText(NAME), { target: { value: 'Long steady' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(ask).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    ask.mockReturnValue(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(box().value).toBe(STEADY)
  })

  it('is built new from the library dialog, and kept in the library when asked', () => {
    const onSaveWorkout = vi.fn()
    build([''], { onSaveWorkout })
    openLibrary()
    fireEvent.click(screen.getByRole('button', { name: '+ New workout' }))
    const dialog = screen.getByRole('dialog', { name: 'New workout' })
    fireEvent.change(within(dialog).getByLabelText(NAME), { target: { value: 'Fives' } })
    fireEvent.click(within(dialog).getByLabelText('Also save to my library'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use in plan' }))
    expect(box().value).toBe("Fives: 5'")
    expect(onSaveWorkout).toHaveBeenCalledTimes(1)
    const [name, intervals, maxRedline] = onSaveWorkout.mock.calls[0]
    expect(name).toBe('Fives')
    expect(intervals).toHaveLength(1)
    expect(intervals[0]).toMatchObject({ workKind: 'duration', workValue: '5:00' })
    expect(maxRedline).toBe(100)
  })

  it('does not offer to keep a workout when there is no library to keep it in', () => {
    build([STEADY])
    fireEvent.click(editButton())
    expect(screen.queryByLabelText('Also save to my library')).toBeNull()
  })
})
