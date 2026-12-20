import { GOOGLE_TOKEN_PATH, getGoogleRedirectUri } from './config'

// The rower's Google tokens, kept in this browser only. The access token
// lasts about an hour; the refresh token gets a new one without asking the
// rower again. Both exchanges go through /api/google-token, which adds the
// app's client secret and keeps nothing.

export interface GoogleToken {
  access_token: string
  refresh_token: string
  /** Unix seconds. */
  expires_at: number
}

const TOKEN_KEY = 'google-token-v1'
const STATE_KEY = 'google-oauth-state'
const RETURN_KEY = 'google-oauth-return'
const EXPIRY_SKEW_SEC = 60

export function loadGoogleToken(): GoogleToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY)
    if (!raw) return null
    const t = JSON.parse(raw) as GoogleToken
    return t && typeof t.refresh_token === 'string' && t.refresh_token ? t : null
  } catch {
    return null
  }
}

export function saveGoogleToken(t: GoogleToken): void {
  try { localStorage.setItem(TOKEN_KEY, JSON.stringify(t)) } catch { /* ignore */ }
}

export function clearGoogleToken(): void {
  try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ }
}

/** Thrown when Google no longer accepts the refresh token: the rower must sign in again. */
export class GoogleSignedOutError extends Error {}

async function postToken(body: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(GOOGLE_TOKEN_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data: Record<string, unknown> = {}
  try {
    data = (await res.json()) as Record<string, unknown>
  } catch {
    // Not JSON: reported below by status.
  }
  if (!res.ok) {
    if (data.error === 'invalid_grant') throw new GoogleSignedOutError('Google sign-in has expired.')
    const detail = typeof data.error_description === 'string' ? data.error_description : typeof data.error === 'string' ? data.error : ''
    throw new Error(`Google sign-in failed (${res.status})${detail ? `: ${detail}` : ''}`)
  }
  return data
}

function expiresAt(data: Record<string, unknown>): number {
  const seconds = Number(data.expires_in ?? 0)
  return Math.floor(Date.now() / 1000) + (isFinite(seconds) ? seconds : 0)
}

/** Swap the one-time code from Google's redirect for tokens, and keep them. */
export async function exchangeGoogleCode(code: string): Promise<void> {
  const data = await postToken({ code, redirect_uri: getGoogleRedirectUri() })
  const access_token = String(data.access_token ?? '')
  // Google leaves the refresh token out when it has already issued one for
  // this rower and was not asked to prompt again; keep the one we have.
  const refresh_token = String(data.refresh_token ?? '') || loadGoogleToken()?.refresh_token || ''
  if (!access_token || !refresh_token) throw new Error('Google did not return a usable sign-in. Try again.')
  saveGoogleToken({ access_token, refresh_token, expires_at: expiresAt(data) })
}

let refreshing: Promise<string | null> | null = null

/**
 * An access token that is good for at least another minute, or null when
 * nobody is signed in. A dead refresh token signs the rower out.
 */
export function getFreshGoogleToken(): Promise<string | null> {
  const t = loadGoogleToken()
  if (!t) return Promise.resolve(null)
  if (Math.floor(Date.now() / 1000) + EXPIRY_SKEW_SEC < t.expires_at) return Promise.resolve(t.access_token)
  // One refresh at a time, shared by everyone who asks meanwhile.
  refreshing ??= (async () => {
    try {
      const data = await postToken({ refresh_token: t.refresh_token })
      const access_token = String(data.access_token ?? '')
      if (!access_token) throw new Error('Google did not return an access token.')
      saveGoogleToken({ access_token, refresh_token: t.refresh_token, expires_at: expiresAt(data) })
      return access_token
    } catch (e) {
      if (e instanceof GoogleSignedOutError) {
        clearGoogleToken()
        return null
      }
      throw e
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

// ── Short-lived values for the redirect (gone when the tab closes) ──────────

export function saveGoogleOAuthState(state: string): void {
  try { sessionStorage.setItem(STATE_KEY, state) } catch { /* ignore */ }
}
export function consumeGoogleOAuthState(): string | null {
  try {
    const v = sessionStorage.getItem(STATE_KEY)
    if (v !== null) sessionStorage.removeItem(STATE_KEY)
    return v
  } catch {
    return null
  }
}
export function saveGoogleReturnPath(path: string): void {
  try { sessionStorage.setItem(RETURN_KEY, path) } catch { /* ignore */ }
}
export function consumeGoogleReturnPath(): string {
  try {
    const v = sessionStorage.getItem(RETURN_KEY)
    if (v !== null) sessionStorage.removeItem(RETURN_KEY)
    return v ?? '/plan'
  } catch {
    return '/plan'
  }
}
