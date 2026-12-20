import { rowsToText, sheetWebUrl, type SheetRef } from '../planSheet'

// Reading a sheet through the Sheets API as the signed-in rower. Used for
// sheets that are shared with named people, which the plain CSV link refuses.

const API = 'https://sheets.googleapis.com/v4/spreadsheets'

export type TokenSheetRead =
  | { kind: 'ok'; text: string }
  | { kind: 'offline' }
  /** Google rejected the access token. */
  | { kind: 'signed-out' }
  /** The app has not been given this file, or the rower cannot see it. */
  | { kind: 'no-access' }
  | { kind: 'error'; message: string }

/** A tab's name as the A1 range that means "the whole tab". */
export function tabRange(title: string): string {
  return `'${title.replace(/'/g, "''")}'`
}

async function getJson(url: string, token: string, fetcher: typeof fetch): Promise<{ status: number; data: unknown }> {
  const res = await fetcher(url, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // No body to read; the status says enough.
  }
  return { status: res.status, data }
}

function failure(status: number, data: unknown): TokenSheetRead {
  if (status === 401) return { kind: 'signed-out' }
  if (status === 403 || status === 404) return { kind: 'no-access' }
  const message = (data as { error?: { message?: string } } | null)?.error?.message
  return { kind: 'error', message: `Google Sheets answered ${status}${message ? `: ${message}` : ''}` }
}

export async function readSheetWithToken(
  ref: SheetRef,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<TokenSheetRead> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { kind: 'offline' }
  try {
    // The address names a tab by number; the values call wants its name.
    const meta = await getJson(`${API}/${ref.id}?fields=sheets.properties(sheetId,title)`, token, fetcher)
    if (meta.status !== 200) return failure(meta.status, meta.data)
    const tabs = ((meta.data as { sheets?: { properties?: { sheetId?: number; title?: string } }[] })?.sheets ?? [])
      .map((s) => s.properties)
      .filter((p): p is { sheetId: number; title: string } => typeof p?.title === 'string' && typeof p?.sheetId === 'number')
    const tab = ref.gid === null ? tabs[0] : tabs.find((t) => String(t.sheetId) === ref.gid)
    if (!tab) {
      return { kind: 'error', message: 'That tab is no longer in the spreadsheet. Copy the address again with the plan tab open.' }
    }
    const values = await getJson(
      `${API}/${ref.id}/values/${encodeURIComponent(tabRange(tab.title))}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`,
      token,
      fetcher,
    )
    if (values.status !== 200) return failure(values.status, values.data)
    const rows = (values.data as { values?: unknown[][] })?.values ?? []
    return { kind: 'ok', text: rowsToText(rows) }
  } catch {
    return typeof navigator !== 'undefined' && navigator.onLine === false
      ? { kind: 'offline' }
      : { kind: 'error', message: 'Could not reach Google Sheets.' }
  }
}

// ── Writing ─────────────────────────────────────────────────────────────────
// With per-file access the app may write only to sheets it created itself
// (or ones the rower picked for it and can edit). Values are written RAW, as
// plain text, so Google never reinterprets a session such as "10-12" as a
// date, and dates stay in the unambiguous 2027-01-04 form.

export type SheetWrite =
  | { kind: 'ok'; ref: SheetRef; url: string }
  | { kind: 'offline' }
  | { kind: 'signed-out' }
  | { kind: 'no-access' }
  | { kind: 'error'; message: string }

async function send(
  method: 'POST' | 'PUT',
  url: string,
  token: string,
  body: unknown,
  fetcher: typeof fetch,
): Promise<{ status: number; data: unknown }> {
  const res = await fetcher(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // No body to read; the status says enough.
  }
  return { status: res.status, data }
}

function writeFailure(status: number, data: unknown): SheetWrite {
  const f = failure(status, data)
  return f.kind === 'ok' ? { kind: 'error', message: 'Unexpected answer from Google Sheets.' } : f
}

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false

const PLAN_TAB = 'Plan'
// The link for rowers and the column headings stay in view while scrolling.
const FROZEN_ROWS = 2

/** Create a new spreadsheet in the signed-in person's Drive holding these rows. */
export async function createPlanSheet(
  title: string,
  /** The rows to write, which may depend on where the new sheet turns out to be. */
  rowsFor: (ref: SheetRef) => string[][],
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SheetWrite> {
  if (offline()) return { kind: 'offline' }
  try {
    const made = await send(
      'POST',
      `${API}?fields=spreadsheetId,sheets.properties(sheetId,title)`,
      token,
      { properties: { title }, sheets: [{ properties: { title: PLAN_TAB, gridProperties: { frozenRowCount: FROZEN_ROWS } } }] },
      fetcher,
    )
    if (made.status !== 200) return writeFailure(made.status, made.data)
    const data = made.data as { spreadsheetId?: string; sheets?: { properties?: { sheetId?: number } }[] }
    const id = data.spreadsheetId
    if (!id) return { kind: 'error', message: 'Google created the sheet but did not say where it is.' }
    const ref: SheetRef = { id, gid: String(data.sheets?.[0]?.properties?.sheetId ?? 0) }
    const put = await send(
      'PUT',
      `${API}/${id}/values/${encodeURIComponent(tabRange(PLAN_TAB))}?valueInputOption=RAW`,
      token,
      { values: rowsFor(ref) },
      fetcher,
    )
    if (put.status !== 200) return writeFailure(put.status, put.data)
    return { kind: 'ok', ref, url: sheetWebUrl(ref) }
  } catch {
    return offline() ? { kind: 'offline' } : { kind: 'error', message: 'Could not reach Google Sheets.' }
  }
}

/** Replace the contents of the plan's tab with these rows. */
export async function writePlanSheet(
  ref: SheetRef,
  rows: string[][],
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<SheetWrite> {
  if (offline()) return { kind: 'offline' }
  try {
    const meta = await getJson(`${API}/${ref.id}?fields=sheets.properties(sheetId,title)`, token, fetcher)
    if (meta.status !== 200) return writeFailure(meta.status, meta.data)
    const tabs = ((meta.data as { sheets?: { properties?: { sheetId?: number; title?: string } }[] })?.sheets ?? []).map((t) => t.properties)
    const tab = ref.gid === null ? tabs[0] : tabs.find((t) => String(t?.sheetId) === ref.gid)
    if (!tab?.title) return { kind: 'error', message: 'The plan tab is no longer in the spreadsheet.' }
    const range = encodeURIComponent(tabRange(tab.title))
    // Clear first, so rows and columns the new plan no longer has do not linger.
    const cleared = await send('POST', `${API}/${ref.id}/values/${range}:clear`, token, {}, fetcher)
    if (cleared.status !== 200) return writeFailure(cleared.status, cleared.data)
    const put = await send('PUT', `${API}/${ref.id}/values/${range}?valueInputOption=RAW`, token, { values: rows }, fetcher)
    if (put.status !== 200) return writeFailure(put.status, put.data)
    return { kind: 'ok', ref, url: sheetWebUrl(ref) }
  } catch {
    return offline() ? { kind: 'offline' } : { kind: 'error', message: 'Could not reach Google Sheets.' }
  }
}
