import { useCallback, useState, type ReactNode } from 'react'
import { InfoDialog } from './InfoDialog'

// How a session is written as one line of text: the cheat sheet, and a word
// that opens it. Shown wherever sessions are typed, so the notation never has
// to be remembered.

export const SHORTHAND_HELP_TITLE = 'How to write a session'

/** The cheat sheet itself: each kind of line with what it means. */
export function ShorthandSheet() {
  return (
    <div className="plan-help">
    <table className="zone-table">
      <tbody>
        <tr><th scope="row"><code>3 x 30' / 1'r UT2 sr18-20</code></th><td>3 × 30 min, 1 min rest, in UT2, at stroke rate 18 to 20</td></tr>
        <tr><th scope="row"><code>4 x 2k / 5'r AT sr24</code></th><td>4 × 2000 m, 5 min rest, in AT, at stroke rate 24</td></tr>
        <tr><th scope="row"><code>8 x 250m / 2'r</code></th><td>No zone, so each rower gets their best-effort splits</td></tr>
        <tr><th scope="row"><code>5 x 5:00 / 5:00r TR</code></th><td>Times can be m:ss; TR and AN are best effort up to that zone</td></tr>
        <tr><th scope="row"><code>2 x 20' / 5'r UT1 + 10' AT</code></th><td>Sets joined with +</td></tr>
        <tr><th scope="row"><code>3 x (5' sr18 + 3' sr20 + 2' sr22) / 1'r UT2</code></th><td>Sets in brackets are rowed as one and repeated; the rest, zone or rate after the brackets is for the whole group</td></tr>
        <tr><th scope="row"><code>10' UT2 sr18-20 + 2' UT2 sr18 [legs only]</code></th><td>A note in square brackets is shown to the rower during that piece</td></tr>
        <tr><th scope="row"><code>2' 96% AT sr24 + 2' 104% AT sr28</code></th><td>A percentage before a zone is of that zone's target power: a little under AT, then a little over. UT2, UT1 and AT only</td></tr>
        <tr><th scope="row"><code>20' 92% CP</code></th><td>92% of critical power</td></tr>
        <tr><th scope="row"><code>3' 80% effort</code></th><td>80% of the way from critical power to all-out for a piece of that length</td></tr>
        <tr><th scope="row"><code>4 x 1k / 4'r redline 70%</code></th><td>Each piece ends with 70% of the reserve (W′) used</td></tr>
        <tr><th scope="row"><code>6 x 500m / 2'r max redline 80%</code></th><td>Written last: best effort that never uses more than 80% of the reserve</td></tr>
        <tr><th scope="row"><code>Threshold castle: 3 x (2' 96% AT + 2' 104% AT) / 4'r</code></th><td>Text before a colon and a space is the session's name: the calendar lists it in place of the long line, and the workout is there when it is opened</td></tr>
        <tr><th scope="row"><code>2k test</code></th><td>A single all-out piece</td></tr>
        <tr><th scope="row"><code>Weights</code></th><td>Anything else is shown as written</td></tr>
      </tbody>
    </table>
    <p className="hint">
      Zones are UT2, UT1, AT, TR and AN. A slash parts the work from the rest after it, and the rest ends in{' '}
      <code>r</code>: <code>/ 1'r</code> is one minute of rest. <code>sr</code> is stroke rate:{' '}
      <code>sr18-20</code> is 18 to 20 strokes a minute. A bare number for a rest is minutes up to 10 and seconds
      above (<code>/5r</code> is five minutes, <code>/90r</code> is ninety seconds). An entry is only treated as a
      workout when every part of it is understood.
    </p>
    </div>
  )
}

/**
 * A word, underlined like a glossary term, that opens the cheat sheet. Left
 * with nothing inside it reads "shorthand".
 */
export function ShorthandTerm({ children }: { children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button
        type="button"
        className="review-term"
        aria-haspopup="dialog"
        title={SHORTHAND_HELP_TITLE}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
      >
        {children ?? 'shorthand'}
      </button>
      {open && (
        <InfoDialog title={SHORTHAND_HELP_TITLE} onClose={close} wide>
          <ShorthandSheet />
        </InfoDialog>
      )}
    </>
  )
}
