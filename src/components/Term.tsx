import { useCallback, useState, type ReactNode } from 'react'
import { InfoDialog } from './InfoDialog'
import { glossaryTerm } from './glossaryTerms'

export interface TermProps {
  /** The name the term is listed under in the glossary. */
  term: string
  /** What to show, when it is not the term itself. */
  children?: ReactNode
}

/**
 * A word from the glossary, underlined. Tapping it opens its entry, so the
 * rower does not have to go and look it up. A term the glossary does not have
 * is shown as plain text.
 */
export function Term({ term, children }: TermProps) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const entry = glossaryTerm(term)
  if (!entry) return <>{children ?? term}</>
  return (
    <>
      <button
        type="button"
        className="review-term"
        aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
      >
        {children ?? term}
      </button>
      {open && (
        <InfoDialog title={entry.term} onClose={close}>
          <p>{entry.text}</p>
        </InfoDialog>
      )}
    </>
  )
}
