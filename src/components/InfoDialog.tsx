import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useEscape } from './useEscape'

export interface InfoDialogProps {
  title: string
  onClose: () => void
  children: ReactNode
}

/**
 * A small dialog that explains something and is then closed. Drawn on the
 * page itself, not inside the heading or table cell it was opened from, so it
 * does not take on that element's no-wrap, bold or capitals.
 */
export function InfoDialog({ title, onClose, children }: InfoDialogProps) {
  useEscape(onClose)

  return createPortal(
    // Clicks stop here: the dialog may have been opened from inside something
    // that is itself clickable.
    <div
      className="leave-prompt-backdrop"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        className="leave-prompt review-about"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h3>{title}</h3>
        {children}
        <button type="button" className="view-secondary-btn" onClick={onClose} autoFocus>
          Close
        </button>
      </div>
    </div>,
    document.body,
  )
}
