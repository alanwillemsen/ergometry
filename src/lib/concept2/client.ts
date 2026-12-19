import { CONCEPT2_API_BASE } from './config'
import { clearToken, getFreshToken } from './tokens'
import type { Concept2ResultPayload, Concept2User } from './types'
import type { Concept2Result, Concept2Stroke } from './results'

async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getFreshToken()
  if (!token) throw new Error('Not connected to Concept2 Logbook')
  const headers = new Headers(init.headers ?? {})
  headers.set('Authorization', `Bearer ${token.access_token}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  headers.set('Accept', 'application/json')
  const res = await fetch(`${CONCEPT2_API_BASE}${path}`, { ...init, headers })
  // 401 after a getFreshToken() means the refresh token itself is dead —
  // drop the token so the UI demotes to "not connected".
  if (res.status === 401) clearToken()
  return res
}

async function jsonOrThrow<T>(res: Response, ctx: string): Promise<T> {
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`${ctx} ${res.status}: ${text.slice(0, 500)}`)
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Error(`${ctx} response not JSON: ${text.slice(0, 300)}`)
  }
}

// /users/me is wrapped in { data: {...} } for some deployments and naked for
// others (erg-warriors handles both) — accept either shape.
interface MeEnvelope { data?: unknown }

function parseUser(raw: unknown): Concept2User {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const idVal = obj.user_id ?? obj.id
  if (idVal === undefined || idVal === null) {
    throw new Error('Concept2 /users/me missing user id')
  }
  return {
    user_id:      String(idVal),
    username:     typeof obj.username === 'string' ? obj.username : '',
    first_name:   typeof obj.first_name === 'string' ? obj.first_name : undefined,
    last_name:    typeof obj.last_name === 'string' ? obj.last_name : undefined,
    email:        typeof obj.email === 'string' ? obj.email : undefined,
    gender:       typeof obj.gender === 'string' ? obj.gender : undefined,
    weight_class: typeof obj.weight_class === 'string' ? obj.weight_class : undefined,
  }
}

export async function getMe(): Promise<Concept2User> {
  const res = await authedFetch('/users/me')
  const env = await jsonOrThrow<MeEnvelope>(res, 'Concept2 /users/me')
  return parseUser(env.data ?? env)
}

// POST /users/me/results. Returns whatever the server echoes so the UI can
// show a link back to the logbook entry if desired.
export async function postResult(payload: Concept2ResultPayload): Promise<unknown> {
  const res = await authedFetch('/users/me/results', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return jsonOrThrow(res, 'Concept2 POST /users/me/results')
}

interface ResultsPage {
  data?: unknown
  meta?: { pagination?: { current_page?: number; total_pages?: number } }
}

// GET /users/me/results between two 'yyyy-mm-dd hh:mm:ss' dates (inclusive),
// every page. The results:write scope the app already asks for includes
// reading, so no new permission is needed.
export async function listResults(from: string, to: string): Promise<Concept2Result[]> {
  const out: Concept2Result[] = []
  // 40 pages of 250 is far more than a month holds; the cap only stops a
  // malformed pagination block from looping for ever.
  for (let page = 1; page <= 40; page++) {
    const params = new URLSearchParams({ from, to, number: '250', page: String(page) })
    const res = await authedFetch(`/users/me/results?${params.toString()}`)
    const body = await jsonOrThrow<ResultsPage>(res, 'Concept2 GET /users/me/results')
    if (Array.isArray(body.data)) out.push(...(body.data as Concept2Result[]))
    const p = body.meta?.pagination
    if (!p || !(Number(p.total_pages) > Number(p.current_page))) break
  }
  return out
}

// GET /users/me/results/{id}/strokes. A result without stroke data answers 404,
// which is not an error here.
export async function getResultStrokes(id: number): Promise<Concept2Stroke[]> {
  const res = await authedFetch(`/users/me/results/${id}/strokes`)
  if (res.status === 404) return []
  const body = await jsonOrThrow<{ data?: unknown }>(res, 'Concept2 GET strokes')
  return Array.isArray(body.data) ? (body.data as Concept2Stroke[]) : []
}
