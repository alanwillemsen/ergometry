import { useCallback, useEffect, useRef, useState } from 'react'
import { parsePlanText } from '../model/plan'
import { linkRow, parseSheetUrl, readPublicSheet, type SheetRef } from './planSheet'
import { isGoogleConfigured } from './google/config'
import { startGoogleSignIn } from './google/oauth'
import { clearGoogleToken, getFreshGoogleToken, loadGoogleToken } from './google/tokens'
import { createPlanSheet, readSheetWithToken, writePlanSheet, type SheetWrite } from './google/sheets'
import { pickSheet } from './google/picker'

// Following a Google Sheet: the rower saves the sheet's address once, and the
// app re-reads it when opened, when the tab comes back into view, and every
// few minutes while it stays open. The last copy read is the plan itself
// (kept with the rest of the app's state), so it is still there offline.

export type PlanSheetStatus =
  | { kind: 'off' }
  | { kind: 'loading' }
  | { kind: 'ok' }
  /** No connection: the saved copy is shown. */
  | { kind: 'offline' }
  /** Not link-shared, and nobody is signed in to Google. */
  | { kind: 'needs-signin' }
  /** Signed in, but this app has not been given the sheet yet. */
  | { kind: 'needs-access' }
  | { kind: 'error'; message: string }

type Via = 'link' | 'google'

interface Saved {
  url: string
  /** When the sheet was last read, in ms. */
  at: number | null
  /** How it was last read, tried first next time. */
  via: Via | null
  /** True for a sheet this app created, which it may also write to. */
  own?: boolean
}

const KEY = 'plan-sheet-v1'
const REFRESH_MS = 5 * 60_000
const REFOCUS_MIN_MS = 60_000

function loadSaved(): Saved | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<Saved>
    if (typeof v.url !== 'string' || !parseSheetUrl(v.url)) return null
    return {
      url: v.url,
      at: typeof v.at === 'number' ? v.at : null,
      via: v.via === 'google' || v.via === 'link' ? v.via : null,
      ...(v.own === true ? { own: true } : {}),
    }
  } catch {
    return null
  }
}

function store(saved: Saved | null): void {
  try {
    if (saved) localStorage.setItem(KEY, JSON.stringify(saved))
    else localStorage.removeItem(KEY)
  } catch {
    // Storage full or switched off: the link is simply not remembered.
  }
}

// The sheets this app has created, remembered apart from the one being
// followed, so that following another plan for a while and coming back does
// not lose the right to save to your own.
const OWN_KEY = 'plan-sheets-own-v1'

function ownSheets(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(OWN_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rememberOwn(id: string): void {
  try {
    localStorage.setItem(OWN_KEY, JSON.stringify([...new Set([...ownSheets(), id])]))
  } catch {
    // Not remembered: the sheet can still be followed, just not saved to later.
  }
}

export interface PlanSheetState {
  /** The sheet being followed, or null. */
  url: string | null
  status: PlanSheetStatus
  /** When the sheet was last read successfully, in ms. */
  syncedAt: number | null
  /** True when this copy of the app can sign rowers in to Google. */
  googleAvailable: boolean
  googleSignedIn: boolean
  /** Start following a sheet. Returns an error message when the address is not one. */
  follow: (url: string) => string | null
  unfollow: () => void
  refresh: () => void
  signIn: () => void
  signOut: () => void
  /** Open Google's file chooser so the rower can hand this sheet to the app. */
  grantAccess: () => void
  /** True when the followed sheet was created by this app, so plans can be saved to it. */
  canEdit: boolean
  /** Create a sheet in the signed-in person's Drive from these rows and follow it. Resolves to an error message, or null. */
  createSheet: (title: string, rows: string[][]) => Promise<string | null>
  /** Write these rows to the followed sheet. Resolves to an error message, or null. */
  saveRows: (rows: string[][]) => Promise<string | null>
}

function writeError(r: Exclude<SheetWrite, { kind: 'ok' }>): string {
  if (r.kind === 'offline') return 'No connection. Try again when you are back online.'
  if (r.kind === 'signed-out') return 'Your Google sign-in has expired. Sign in again, then save.'
  if (r.kind === 'no-access') return 'Google would not let this app change that sheet.'
  return r.message
}

export function usePlanSheet(onText: (text: string) => void): PlanSheetState {
  const [saved, setSaved] = useState<Saved | null>(loadSaved)
  const [status, setStatus] = useState<PlanSheetStatus>(() => (loadSaved() ? { kind: 'loading' } : { kind: 'off' }))
  const [signedIn, setSignedIn] = useState(() => !!loadGoogleToken())
  const savedRef = useRef(saved)
  const onTextRef = useRef(onText)
  useEffect(() => {
    savedRef.current = saved
    onTextRef.current = onText
  })
  // Only the latest read may report, so a slow answer cannot overwrite a newer one.
  const runRef = useRef(0)

  const update = useCallback((next: Saved | null) => {
    savedRef.current = next
    setSaved(next)
    store(next)
  }, [])

  const sync = useCallback(async () => {
    const current = savedRef.current
    const ref: SheetRef | null = current ? parseSheetUrl(current.url) : null
    if (!current || !ref) return
    const run = ++runRef.current
    const live = () => run === runRef.current && savedRef.current?.url === current.url
    setStatus((s) => (s.kind === 'ok' || s.kind === 'offline' ? s : { kind: 'loading' }))

    const accept = (text: string, via: Via) => {
      if (!live()) return
      if (parsePlanText(text).plan.days.length === 0) {
        setStatus({ kind: 'error', message: 'That tab has no rows that start with a date, so there is no plan to show.' })
        return
      }
      onTextRef.current(text)
      update({ ...current, at: Date.now(), via })
      setStatus({ kind: 'ok' })
    }

    let needsAccess = false
    const order: Via[] = current.via === 'google' ? ['google', 'link'] : ['link', 'google']
    for (const via of order) {
      if (via === 'link') {
        const r = await readPublicSheet(ref)
        if (r.kind === 'ok') return accept(r.text, 'link')
        if (r.kind === 'offline') {
          if (live()) setStatus({ kind: 'offline' })
          return
        }
        continue
      }
      if (!isGoogleConfigured()) continue
      let token: string | null = null
      try {
        token = await getFreshGoogleToken()
      } catch {
        token = null
      }
      if (live()) setSignedIn(!!token)
      if (!token) continue
      const r = await readSheetWithToken(ref, token)
      if (r.kind === 'ok') return accept(r.text, 'google')
      if (r.kind === 'offline') {
        if (live()) setStatus({ kind: 'offline' })
        return
      }
      if (r.kind === 'signed-out') {
        clearGoogleToken()
        if (live()) setSignedIn(false)
        continue
      }
      if (r.kind === 'no-access') needsAccess = true
      else if (live()) {
        setStatus({ kind: 'error', message: r.message })
        return
      }
    }
    if (!live()) return
    if (needsAccess) setStatus({ kind: 'needs-access' })
    else if (isGoogleConfigured()) setStatus({ kind: 'needs-signin' })
    else {
      setStatus({
        kind: 'error',
        message:
          'Could not read that sheet. It has to be shared as "Anyone with the link can view" (Share, then General access).',
      })
    }
  }, [update])

  // Read on opening, on coming back to the tab, and every few minutes.
  const url = saved?.url ?? null
  useEffect(() => {
    if (!url) return
    void sync()
    const due = (min: number) => Date.now() - (savedRef.current?.at ?? 0) >= min
    const onVisible = () => {
      if (document.visibilityState === 'visible' && due(REFOCUS_MIN_MS)) void sync()
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void sync()
    }, REFRESH_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [url, sync])

  const follow = useCallback((raw: string): string | null => {
    if (!parseSheetUrl(raw)) {
      return 'That is not a Google Sheets address. Copy it from the address bar while the sheet is open.'
    }
    setStatus({ kind: 'loading' })
    const own = ownSheets().includes(parseSheetUrl(raw)!.id)
    update({ url: raw.trim(), at: null, via: null, ...(own ? { own: true } : {}) })
    return null
  }, [update])

  const unfollow = useCallback(() => {
    runRef.current++
    update(null)
    setStatus({ kind: 'off' })
  }, [update])

  const signIn = useCallback(() => startGoogleSignIn(), [])

  const signOut = useCallback(() => {
    clearGoogleToken()
    setSignedIn(false)
    void sync()
  }, [sync])

  const grantAccess = useCallback(() => {
    const current = savedRef.current
    const ref = current ? parseSheetUrl(current.url) : null
    if (!ref) return
    void (async () => {
      try {
        const token = await getFreshGoogleToken()
        if (!token) {
          setSignedIn(false)
          setStatus({ kind: 'needs-signin' })
          return
        }
        if (await pickSheet(ref, token)) {
          update({ ...current!, via: 'google' })
          await sync()
        }
      } catch (e) {
        setStatus({ kind: 'error', message: (e as Error).message })
      }
    })()
  }, [sync, update])

  const createSheet = useCallback(async (title: string, rows: string[][]): Promise<string | null> => {
    let token: string | null
    try {
      token = await getFreshGoogleToken()
    } catch (e) {
      return (e as Error).message
    }
    if (!token) {
      setSignedIn(false)
      return 'Sign in with Google first.'
    }
    const r = await createPlanSheet(title, (ref) => [linkRow(ref), ...rows], token)
    if (r.kind !== 'ok') {
      if (r.kind === 'signed-out') {
        clearGoogleToken()
        setSignedIn(false)
      }
      return writeError(r)
    }
    runRef.current++
    rememberOwn(r.ref.id)
    update({ url: r.url, at: Date.now(), via: 'google', own: true })
    setStatus({ kind: 'ok' })
    return null
  }, [update])

  const saveRows = useCallback(async (rows: string[][]): Promise<string | null> => {
    const current = savedRef.current
    const ref = current ? parseSheetUrl(current.url) : null
    if (!current || !ref) return 'No sheet is being followed.'
    let token: string | null
    try {
      token = await getFreshGoogleToken()
    } catch (e) {
      return (e as Error).message
    }
    if (!token) {
      setSignedIn(false)
      return 'Your Google sign-in has expired. Sign in again, then save.'
    }
    const r = await writePlanSheet(ref, [linkRow(ref), ...rows], token)
    if (r.kind !== 'ok') {
      if (r.kind === 'signed-out') {
        clearGoogleToken()
        setSignedIn(false)
      }
      return writeError(r)
    }
    runRef.current++
    update({ ...current, at: Date.now(), via: 'google' })
    setStatus({ kind: 'ok' })
    return null
  }, [update])

  return {
    canEdit: !!saved?.own,
    createSheet,
    saveRows,
    url,
    status: url ? status : { kind: 'off' },
    syncedAt: saved?.at ?? null,
    googleAvailable: isGoogleConfigured(),
    googleSignedIn: signedIn,
    follow,
    unfollow,
    refresh: () => void sync(),
    signIn,
    signOut,
    grantAccess,
  }
}
