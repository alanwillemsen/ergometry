// Light or dark appearance. Kept per browser under its own key, so a phone
// and a laptop can differ and a shared profile link never carries it.
// index.html applies the saved choice before first paint; keep the key and
// the attribute in step with the script there.
export type Theme = 'system' | 'light' | 'dark'

const KEY = 'ergometry-theme'

export function loadTheme(): Theme {
  try {
    const raw = localStorage.getItem(KEY)
    return raw === 'light' || raw === 'dark' ? raw : 'system'
  } catch {
    return 'system'
  }
}

// 'system' removes the attribute, which leaves the choice to the device.
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
}

export function saveTheme(theme: Theme): void {
  applyTheme(theme)
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // storage disabled: the choice still holds until the page is closed
  }
}

// Whether the page is showing light colours: the saved choice, or the
// device's when there is none.
export function isLightTheme(): boolean {
  const set = document.documentElement.getAttribute('data-theme')
  if (set === 'light' || set === 'dark') return set === 'light'
  return !window.matchMedia?.('(prefers-color-scheme: dark)').matches
}
