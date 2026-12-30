import { createPortal } from 'react-dom'
import { Glossary } from './Glossary'
import { NerdGuide } from './NerdGuide'
import { StrokeSliders } from './StrokeSliders'
import { useEscape } from './useEscape'

export interface HelpProps {
  /** The help itself, or the science write-up or the stroke sliders, which are shown in the same dialog. */
  view: 'main' | 'science' | 'sliders'
  onClose: () => void
  /** Closes the help and opens one of the app's sections. */
  onGo: (section: 'profile' | 'workouts' | 'plan' | 'review') => void
  /** Shows the science write-up. */
  onScience: () => void
  /** Shows the stroke sliders. */
  onSliders: () => void
  /** Goes from the science or the sliders back to the help. */
  onMain: () => void
  /** What the stroke sliders start from: the rower's 2K power, peak power and 2K race rate. */
  sliders: { p2kWatts?: number; peakWatts?: number; raceRate: number }
  /** The Squad section is switched on. */
  squad?: boolean
}

/**
 * What the app does, step by step, and every term it uses. Opened from the
 * Help button at the head of each screen, and shown over whatever the rower
 * was doing, so that looking something up does not lose their place. The app
 * itself explains a term where it is used; this is the whole list.
 */
export function Help({ view, onClose, onGo, onScience, onSliders, onMain, sliders, squad = false }: HelpProps) {
  useEscape(onClose)
  const section = (id: Parameters<HelpProps['onGo']>[0], label: string) => (
    <button type="button" className="link-button" onClick={() => onGo(id)}>{label}</button>
  )
  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal help-dialog${view === 'science' ? ' is-science' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          {view !== 'main' && (
            <button type="button" className="view-back-btn" onClick={onMain}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              Help
            </button>
          )}
          <h2 id="help-title">{view === 'science' ? 'The science' : view === 'sliders' ? 'Try it' : 'Help'}</h2>
          <button type="button" className="modal-close" aria-label="Close" onClick={onClose} autoFocus>×</button>
        </div>
        {/* Keyed, so each starts at its top. */}
        {view === 'science' ? (
          <div className="modal-body help-body" key="science">
            <NerdGuide onBack={onMain} />
          </div>
        ) : view === 'sliders' ? (
          <div className="modal-body help-body" key="sliders">
            <section>
              <h3>How split, rate, length, force and drag relate</h3>
              <div className="stroke-tradeoffs">
                <StrokeSliders
                  p2kWatts={sliders.p2kWatts}
                  peakWatts={sliders.peakWatts}
                  raceRate={sliders.raceRate}
                  onScience={onScience}
                />
              </div>
            </section>
          </div>
        ) : (
        <div className="modal-body help-body" key="main">
          <section>
            <h3>How it works</h3>
            <ol className="help-steps">
              <li>
                <strong>{section('profile', 'Profile')}</strong>: enter your 2K (or a longer test such as a 6K) and pick a tier. That sets your two thresholds (LT1 and LT2) and your five training zones: UT2, UT1, AT, TR and AN. Have both a 2K and a recent all-out 6K? Choose <em>From my tests</em> and the app fits your own fade from 2K to 6K instead of an average rower's.
              </li>
              <li>
                <strong>{section('workouts', 'Library')}</strong>: the workouts you keep. Start from the ones provided or build your own. Give each interval a zone, drag the pace bar to an exact split, or choose <em>Best effort</em> and the app finds the fastest splits you can hold across the whole session.
              </li>
              <li>
                <strong>Row it</strong>: open a workout and choose <em>PM5</em> to connect a Concept2 PM5 over Bluetooth, load the workout onto the erg and row to a full-screen target. On steady rows the target shows when you go faster than your zone, and warns you if your heart rate drifts up. Afterwards, upload the row to your Concept2 Logbook.
              </li>
              <li>
                <strong>{section('plan', 'Plan')}</strong>: follow your coach's Google Sheet, import a plan from a spreadsheet or build one here, and see it as a calendar with your own target splits for every erg session.
              </li>
              <li>
                <strong>{section('review', 'Logbook')}</strong>: connect your Concept2 Logbook to see the training you have done, set against the zones of your profile.
              </li>
              {squad && (
                <li>
                  <strong>Squad</strong>: for coaches. Enter your rowers' 2K times to get everyone's target splits for one workout on a single sheet.
                </li>
              )}
            </ol>
            <p className="hint">
              Targets are estimates from a critical-power model fitted to your profile. They are worked out from watts alone, and assume you row at the stroke rate and technique that suit you. Your data stays in this browser.
            </p>
            <ul className="help-more">
              <li>
                <button type="button" className="link-button nerd-link" onClick={onScience}>The science →</button>
                <span className="nerd-link-hint"> the model, the maths and the references.</span>
              </li>
              <li>
                <button type="button" className="link-button nerd-link" onClick={onSliders}>
                  How split, rate, length, force and drag relate →
                </button>
                <span className="nerd-link-hint"> sliders that show how one split can be rowed in different ways. A demonstration: they change no setting.</span>
              </li>
            </ul>
          </section>

          <section>
            <h3>Glossary</h3>
            <p className="help-intro">
              Every term and piece of shorthand the app uses. In the app, a word with a dotted underline can be tapped to read its entry.
            </p>
            <Glossary />
          </section>
        </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
