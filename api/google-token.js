// Vercel serverless function: POST /api/google-token
//
// Swaps a Google sign-in code for tokens, or a refresh token for a new access
// token. Google requires the app's client secret for both, and a secret
// cannot be shipped to browsers, so this is the one step that runs on a
// server. It is stateless: it adds the secret, forwards the request to
// Google, returns Google's answer, and stores and logs nothing.
//
// Environment: GOOGLE_CLIENT_SECRET (required), and the client id as
// GOOGLE_CLIENT_ID or VITE_GOOGLE_CLIENT_ID.

const TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * The request to forward to Google, or an error. Kept apart from the HTTP
 * handling so the dev server and the tests can use it too.
 * @param {unknown} body
 * @param {Record<string, string | undefined>} env
 * @returns {{ ok: true, params: URLSearchParams } | { ok: false, status: number, error: string }}
 */
export function googleTokenRequest(body, env) {
  const clientId = env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID
  const clientSecret = env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) return { ok: false, status: 500, error: 'server_not_configured' }
  const b = body && typeof body === 'object' ? /** @type {Record<string, unknown>} */ (body) : {}
  const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret })
  if (typeof b.code === 'string' && b.code && typeof b.redirect_uri === 'string' && b.redirect_uri) {
    params.set('grant_type', 'authorization_code')
    params.set('code', b.code)
    params.set('redirect_uri', b.redirect_uri)
  } else if (typeof b.refresh_token === 'string' && b.refresh_token) {
    params.set('grant_type', 'refresh_token')
    params.set('refresh_token', b.refresh_token)
  } else {
    return { ok: false, status: 400, error: 'invalid_request' }
  }
  return { ok: true, params }
}

/**
 * @param {unknown} body
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} [fetcher]
 * @returns {Promise<{ status: number, json: Record<string, unknown> }>}
 */
export async function exchangeGoogleToken(body, env, fetcher = fetch) {
  const req = googleTokenRequest(body, env)
  if (!req.ok) return { status: req.status, json: { error: req.error } }
  let res
  try {
    res = await fetcher(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: req.params.toString(),
    })
  } catch {
    return { status: 502, json: { error: 'google_unreachable' } }
  }
  /** @type {Record<string, unknown>} */
  let data = {}
  try {
    data = await res.json()
  } catch {
    return { status: 502, json: { error: 'bad_google_response' } }
  }
  if (!res.ok) {
    return { status: res.status, json: { error: data.error ?? 'google_error', error_description: data.error_description } }
  }
  // Only what the browser needs; the id token and scope list are dropped.
  return {
    status: 200,
    json: { access_token: data.access_token, refresh_token: data.refresh_token, expires_in: data.expires_in },
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'method_not_allowed' })
    return
  }
  let body = req.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      body = null
    }
  }
  const out = await exchangeGoogleToken(body, process.env)
  res.status(out.status).json(out.json)
}
