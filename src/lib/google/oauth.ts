import { GOOGLE_AUTH_URL, GOOGLE_CLIENT_ID, GOOGLE_SCOPE, getGoogleRedirectUri } from './config'
import { saveGoogleOAuthState, saveGoogleReturnPath } from './tokens'

function randomState(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function buildGoogleAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID ?? '',
    redirect_uri: getGoogleRedirectUri(),
    response_type: 'code',
    scope: GOOGLE_SCOPE,
    state,
    // "offline" asks for a refresh token; "consent" makes Google send one
    // even if this rower has signed in before (in another browser, say).
    access_type: 'offline',
    prompt: 'consent',
  })
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

/** Send the rower to Google to sign in; they come back to the callback page. */
export function startGoogleSignIn(): void {
  const state = randomState()
  saveGoogleOAuthState(state)
  saveGoogleReturnPath(location.pathname + location.search)
  location.assign(buildGoogleAuthUrl(state))
}
