import { useCallback, useEffect, useState } from 'react'
import { loadLoggedResults } from './concept2/results'
import { REVIEW_WEEKS, reviewPeriod, type LoggedResult } from '../model/review'

export type LoggedResultsState =
  | { status: 'off' }
  | { status: 'loading'; done: number; total: number }
  /** `weeks` is how many calendar weeks back the results reach; `loadingMore` while earlier ones are being read. */
  | { status: 'ready'; results: LoggedResult[]; now: Date; weeks: number; loadingMore: boolean }
  | { status: 'error'; error: string }

interface Loaded {
  results: LoggedResult[]
  now: Date
  weeks: number
}

// What has been read, by where the weeks end ('today', or a date), kept for the
// life of the page: switching tabs or going back to a month already looked at
// does not read the Logbook again. Refresh drops the one on screen.
const cache = new Map<string, Loaded>()

const DAY_MS = 24 * 3600_000

/**
 * Logbook results for `weeks` calendar weeks, read once `enabled` is true. The
 * weeks end today, or in the week of `end` when one is given, so an old month
 * is read on its own without everything since. Asking for more weeks reads
 * only the earlier ones and adds them.
 */
export function useLoggedResults(
  enabled: boolean,
  weeks: number = REVIEW_WEEKS,
  end?: Date | null,
): { state: LoggedResultsState; refresh: () => void } {
  const key = end ? `to-${end.getFullYear()}-${end.getMonth() + 1}-${end.getDate()}` : 'today'
  const endTime = end ? end.getTime() : null
  // Bumped when the cache changes, to draw again.
  const [, setVersion] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const [progress, setProgress] = useState<{ key: string; done: number; total: number } | null>(null)
  const [failed, setFailed] = useState<{ key: string; error: string } | null>(null)

  useEffect(() => {
    const have = cache.get(key)
    if (!enabled || (have && have.weeks >= weeks)) return
    let cancelled = false
    const now = have?.now ?? new Date()
    const endDate = endTime === null ? undefined : new Date(endTime)
    // A day or two either side: the review does its own trimming, and this
    // keeps a result from being lost to how the Logbook reads the bounds.
    const from = new Date(reviewPeriod(now, weeks, endDate).from.getTime() - DAY_MS)
    const to = have
      ? new Date(reviewPeriod(now, have.weeks, endDate).from.getTime() + DAY_MS)
      : new Date(reviewPeriod(now, weeks, endDate).to.getTime() + 2 * DAY_MS)
    loadLoggedResults(from, to, (done, total) => { if (!cancelled) setProgress({ key, done, total }) })
      .then((more) => {
        if (cancelled) return
        const seen = new Set(more.map((r) => r.id))
        cache.set(key, { results: [...more, ...(have?.results ?? []).filter((r) => !seen.has(r.id))], now, weeks })
        setProgress(null)
        setVersion((n) => n + 1)
      })
      .catch((e) => {
        if (!cancelled) setFailed({ key, error: (e as Error).message })
      })
    return () => { cancelled = true }
  }, [enabled, weeks, key, endTime, attempt])

  const refresh = useCallback(() => {
    cache.delete(key)
    setProgress(null)
    setFailed(null)
    setAttempt((n) => n + 1)
  }, [key])

  const loaded = cache.get(key)
  const state: LoggedResultsState = !enabled
    ? { status: 'off' }
    : failed?.key === key
      ? { status: 'error', error: failed.error }
      : loaded
        ? { status: 'ready', ...loaded, loadingMore: loaded.weeks < weeks }
        : {
            status: 'loading',
            done: progress?.key === key ? progress.done : 0,
            total: progress?.key === key ? progress.total : 0,
          }
  return { state, refresh }
}
