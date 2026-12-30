import { useEffect } from 'react'

/**
 * Closes a dialog on Escape. The key is caught before the screen underneath
 * hears it: an open workout also closes on Escape, and must not close along
 * with a dialog shown over it.
 */
export function useEscape(onEscape: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onEscape()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [onEscape])
}
