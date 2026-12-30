import { useState } from 'react'
import { createPortal } from 'react-dom'
import { TRAINING_ZONES } from '../model/pacing'
import { PHASE_ABOUT, PHASE_LABEL, type PhaseTargets, type TrainingPhase } from '../model/review'

export interface BlockNameProps {
  phase: TrainingPhase
  /** The targets in force, shown in the explanation. */
  targets: PhaseTargets
  /** Show only the initial (A, T or R), for a narrow column heading. */
  short?: boolean
  /** Say where the target comes from and can be changed (for use away from the plan builder). */
  editHint?: boolean
}

/**
 * The name of a training block, underlined. Tapping it opens a short
 * explanation of the block, since accumulation, transmutation and realization
 * are not words most rowers know.
 */
export function BlockName({ phase, targets, short = false, editHint = false }: BlockNameProps) {
  const [open, setOpen] = useState(false)
  const label = PHASE_LABEL[phase]
  return (
    <>
      <button
        type="button"
        className="review-term"
        aria-label={short ? `About ${label}` : undefined}
        title={short ? label : undefined}
        onClick={() => setOpen(true)}
      >
        {short ? label[0] : label}
      </button>
      {/* Drawn on the page itself, not inside the table cell or heading the name sits
          in, so it does not take on that cell's no-wrap, bold or capitals. */}
      {open && createPortal(
        <div className="leave-prompt-backdrop" onClick={() => setOpen(false)}>
          <div
            className="leave-prompt review-about"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
          >
            <h3>{label}</h3>
            <p className="review-about-length">{PHASE_ABOUT[phase].length}</p>
            <p>{PHASE_ABOUT[phase].aim}</p>
            <p>
              Target, as a share of rowing time:{' '}
              {TRAINING_ZONES.map((z) => `${targets[phase][z]}% ${z}`).join(', ')}.
              {editHint && ' A training plan can set its own in the plan builder.'}
            </p>
            <p>
              It is one of the three blocks of block periodization (the ATR model), which splits a season into short
              blocks with one main aim each: accumulation, then transmutation, then realization, then round again. What
              one block builds lasts long enough to carry into the next.
            </p>
            <button type="button" className="view-secondary-btn" onClick={() => setOpen(false)} autoFocus>
              Close
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
