import { beforeEach, describe, expect, it } from 'vitest'
import { applyTheme, isLightTheme, loadTheme, saveTheme } from './theme'

describe('appearance', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('is Light for a browser with no choice saved', () => {
    expect(loadTheme()).toBe('light')
    localStorage.setItem('ergometry-theme', 'nonsense')
    expect(loadTheme()).toBe('light')
  })

  it('keeps each choice, matching the device included', () => {
    for (const theme of ['light', 'dark', 'system'] as const) {
      saveTheme(theme)
      expect(localStorage.getItem('ergometry-theme')).toBe(theme)
      expect(loadTheme()).toBe(theme)
    }
  })

  it('sets the page to light or dark, and leaves it to the device otherwise', () => {
    applyTheme('dark')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(isLightTheme()).toBe(false)
    applyTheme('light')
    expect(isLightTheme()).toBe(true)
    applyTheme('system')
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })
})
