// Light or dark appearance. Kept per browser under its own key, so a phone
// and a laptop can differ and a shared profile link never carries it.
// A browser with no choice saved is Light. index.html applies the choice
// before first paint, and saves one for a browser that has none; keep the
// key, the default and the attribute in step with the script there.
export type Theme = 'system' | 'light' | 'dark'

export const DEFAULT_THEME: Theme = 'light'

const KEY = 'ergometry-theme'

export function loadTheme(): Theme {
  try {
    const raw = localStorage.getItem(KEY)
    return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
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
    // Matching the device is saved like the others: no saved choice means Light.
    localStorage.setItem(KEY, theme)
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
