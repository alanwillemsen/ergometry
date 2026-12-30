import type { Swap, Swaps } from '../model/planAdapt'

// Sessions this rower has changed on their own plan: a hard one traded for an
// easy row, or one rowed as a similar workout. Theirs alone, kept in this
// browser: the coach's plan is not changed.
const SWAPS_KEY = 'plan-swaps-v1'

export function savedSwaps(): Swaps {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SWAPS_KEY) ?? '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const ok = (e: [string, unknown]): e is [string, Swap] =>
      !!e[1] && typeof e[1] === 'object' && typeof (e[1] as Swap).text === 'string'
    return Object.fromEntries(Object.entries(v).filter(ok))
  } catch {
    return {}
  }
}

export function storeSwaps(swaps: Swaps): void {
  try {
    localStorage.setItem(SWAPS_KEY, JSON.stringify(swaps))
  } catch {
    // Storage refused: the change lasts for this visit only.
  }
}
