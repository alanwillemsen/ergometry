import { useRef, useState } from 'react'
import { isIsoDate } from '../model/plan'

/**
 * A date typed and shown as 2027-01-31, whatever the browser's own language
 * would make of it: day-first and month-first readers see the same thing. The
 * calendar button opens the browser's date picker for those who prefer it.
 * `onChange` is given whatever is typed; the caller decides what is usable.
 */
export function IsoDateInput({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: string
  onChange: (text: string) => void
  min?: string
  max?: string
  /** Names the field for the calendar button, e.g. "first day". */
  label: string
}) {
  // What is in the box. It follows `value` unless the caller turned the last
  // thing typed down, in which case the typing stays so it can be finished.
  const [typed, setTyped] = useState({ text: value, from: value })
  if (typed.from !== value) setTyped({ text: value, from: value })
  const picker = useRef<HTMLInputElement>(null)
  const bad = typed.text.trim() !== '' && !isIsoDate(typed.text.trim())

  return (
    <span className="iso-date">
      <input
        type="text"
        inputMode="numeric"
        value={typed.text}
        placeholder="YYYY-MM-DD"
        maxLength={10}
        aria-invalid={bad || undefined}
        onChange={(e) => {
          setTyped({ text: e.target.value, from: value })
          onChange(e.target.value.trim())
        }}
      />
      <button
        type="button"
        className="icon-btn"
        aria-label={`Pick the ${label} on a calendar`}
        onClick={() => {
          try {
            picker.current?.showPicker()
          } catch {
            // No picker in this browser: the date can still be typed.
          }
        }}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <rect x="2" y="3" width="12" height="11" rx="1.5" />
          <path d="M2 6.5h12M5 1.5v3M11 1.5v3" />
        </svg>
      </button>
      <input
        ref={picker}
        className="iso-date-picker"
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={isIsoDate(value) ? value : ''}
        min={min && isIsoDate(min) ? min : undefined}
        max={max && isIsoDate(max) ? max : undefined}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value)
        }}
      />
    </span>
  )
}
