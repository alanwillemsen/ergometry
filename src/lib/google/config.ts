// Google sign-in, used only to read a training-plan sheet that is shared with
// named people and so cannot be read by link alone.
//
// Three values identify this app to Google; none of them is a secret, and all
// are set in .env.local (and in Vercel's environment variables):
//   VITE_GOOGLE_CLIENT_ID  the OAuth client's id
//   VITE_GOOGLE_API_KEY    an API key, needed by Google's file chooser
//   VITE_GOOGLE_APP_ID     the Cloud project's number, also for the chooser
// The client secret is NOT here. It lives only on the server, in
// GOOGLE_CLIENT_SECRET, and is used by /api/google-token.

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'

// Per-file access: the app can read only the files the rower picks for it in
// Google's own file chooser, and nothing else in their Drive.
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.file'

export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
export const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY as string | undefined
export const GOOGLE_APP_ID = import.meta.env.VITE_GOOGLE_APP_ID as string | undefined

export const GOOGLE_CALLBACK_PATH = '/auth/google/callback'
export const GOOGLE_TOKEN_PATH = '/api/google-token'

export function getGoogleRedirectUri(): string {
  return `${window.location.origin}${GOOGLE_CALLBACK_PATH}`
}

export function isGoogleConfigured(): boolean {
  return !!(GOOGLE_CLIENT_ID && GOOGLE_API_KEY && GOOGLE_APP_ID)
}
