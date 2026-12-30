import { describe, expect, it, vi } from 'vitest'
import { appPlanLink, linkRow, parseSheetUrl, publicCsvUrl, readPublicSheet, readSheetHash, rowsToText, sheetWebUrl } from './planSheet'
import { parsePlanText } from '../model/plan'
import { parseTable } from '../model/plan'
import { createPlanSheet, readSheetWithToken, tabRange, writePlanSheet } from './google/sheets'
// @ts-expect-error plain JS module shared with the server
import { exchangeGoogleToken, googleTokenRequest } from '../../api/google-token.js'

const ID = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
const res = (status: number, body: unknown, type = 'application/json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })

describe('parseSheetUrl', () => {
  it('finds the spreadsheet and tab in the usual addresses', () => {
    expect(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=123`)).toEqual({ id: ID, gid: '123' })
    expect(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=7#gid=7`)).toEqual({ id: ID, gid: '7' })
    expect(parseSheetUrl(`  docs.google.com/spreadsheets/u/1/d/${ID}/edit?usp=sharing `)).toEqual({ id: ID, gid: null })
  })
  it('refuses anything else', () => {
    expect(parseSheetUrl('https://example.org/plan.csv')).toBeNull()
    expect(parseSheetUrl(`https://docs.google.com/document/d/${ID}/edit`)).toBeNull()
    expect(parseSheetUrl('https://docs.google.com/spreadsheets/d/e/2PACX-1vQabcdefghijklmnopqrstuvwxyz/pubhtml')).toBeNull()
    expect(parseSheetUrl('')).toBeNull()
  })
  it('builds the CSV address', () => {
    expect(publicCsvUrl({ id: ID, gid: '5' })).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=5`)
    expect(publicCsvUrl({ id: ID, gid: null })).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv`)
  })
})

describe('readPublicSheet', () => {
  const ref = { id: ID, gid: null }
  it('returns the CSV of a link-shared sheet', async () => {
    const r = await readPublicSheet(ref, async () => res(200, 'Date,Session\n2027-01-04,2k', 'text/csv; charset=utf-8'))
    expect(r).toEqual({ kind: 'ok', text: 'Date,Session\n2027-01-04,2k' })
  })
  it('treats a sign-in page, an error status or a blocked request as private', async () => {
    expect(await readPublicSheet(ref, async () => res(200, '<html>Sign in</html>', 'text/html'))).toEqual({ kind: 'private' })
    expect(await readPublicSheet(ref, async () => res(404, '', 'text/html'))).toEqual({ kind: 'private' })
    expect(await readPublicSheet(ref, async () => { throw new TypeError('Failed to fetch') })).toEqual({ kind: 'private' })
  })
  it('says offline when there is no connection', async () => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await readPublicSheet(ref, async () => res(200, 'x', 'text/csv'))).toEqual({ kind: 'offline' })
    spy.mockRestore()
  })
})

describe('rowsToText', () => {
  it('writes rows that read back unchanged', () => {
    const rows = [
      ['Date', 'Block', 'Session'],
      ['2027-01-04', 'A', '12 x 30" / 30"'],
      ['2027-01-05', '', '6k\nCore'],
      ['2027-01-06', '', '"Quoted" start'],
    ]
    expect(parseTable(rowsToText(rows))).toEqual(rows)
  })
  it('copes with short rows and empty cells', () => {
    expect(rowsToText([['a', null, 3], ['b']])).toBe('a\t\t3\nb')
  })
})

describe('readSheetWithToken', () => {
  const meta = { sheets: [{ properties: { sheetId: 0, title: 'Notes' } }, { properties: { sheetId: 42, title: "Coach's plan" } }] }
  it('reads the tab the address names, by its title', async () => {
    const calls: string[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push(url)
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
      return calls.length === 1 ? res(200, meta) : res(200, { values: [['2027-01-04', '2k'], ['2027-01-05']] })
    }) as typeof fetch
    const r = await readSheetWithToken({ id: ID, gid: '42' }, 'tok', fetcher)
    expect(r).toEqual({ kind: 'ok', text: '2027-01-04\t2k\n2027-01-05' })
    expect(calls[1]).toContain(`/values/${encodeURIComponent("'Coach''s plan'")}?`)
  })
  it('uses the first tab when the address names none', async () => {
    const calls: string[] = []
    const fetcher = (async (url: string) => {
      calls.push(url)
      return calls.length === 1 ? res(200, meta) : res(200, {})
    }) as typeof fetch
    expect(await readSheetWithToken({ id: ID, gid: null }, 'tok', fetcher)).toEqual({ kind: 'ok', text: '' })
    expect(calls[1]).toContain(encodeURIComponent("'Notes'"))
  })
  it('tells apart a dead token, a file the app was not given, and other failures', async () => {
    const answer = (status: number) => (async () => res(status, { error: { message: 'nope' } })) as typeof fetch
    const ref = { id: ID, gid: null }
    expect(await readSheetWithToken(ref, 'tok', answer(401))).toEqual({ kind: 'signed-out' })
    expect(await readSheetWithToken(ref, 'tok', answer(403))).toEqual({ kind: 'no-access' })
    expect(await readSheetWithToken(ref, 'tok', answer(404))).toEqual({ kind: 'no-access' })
    expect(await readSheetWithToken(ref, 'tok', answer(500))).toEqual({ kind: 'error', message: 'Google Sheets answered 500: nope' })
    expect(await readSheetWithToken({ id: ID, gid: '9' }, 'tok', (async () => res(200, meta)) as typeof fetch)).toMatchObject({ kind: 'error' })
  })
  it('quotes tab names', () => {
    expect(tabRange('Plan')).toBe("'Plan'")
  })
})

describe('token function', () => {
  const env = { VITE_GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'shh' }
  it('builds a code exchange and a refresh, adding the secret', () => {
    const a = googleTokenRequest({ code: 'c', redirect_uri: 'https://app/auth/google/callback' }, env)
    expect(Object.fromEntries(a.params)).toEqual({
      client_id: 'cid', client_secret: 'shh', grant_type: 'authorization_code', code: 'c',
      redirect_uri: 'https://app/auth/google/callback',
    })
    const b = googleTokenRequest({ refresh_token: 'r' }, env)
    expect(Object.fromEntries(b.params)).toEqual({ client_id: 'cid', client_secret: 'shh', grant_type: 'refresh_token', refresh_token: 'r' })
  })
  it('refuses bad requests and a server with no secret', () => {
    expect(googleTokenRequest({}, env)).toEqual({ ok: false, status: 400, error: 'invalid_request' })
    expect(googleTokenRequest(null, env)).toMatchObject({ status: 400 })
    expect(googleTokenRequest({ code: 'c' }, env)).toMatchObject({ status: 400 })
    expect(googleTokenRequest({ refresh_token: 'r' }, { VITE_GOOGLE_CLIENT_ID: 'cid' })).toEqual({ ok: false, status: 500, error: 'server_not_configured' })
  })
  it('passes on only the tokens, and never the secret', async () => {
    const out = await exchangeGoogleToken({ refresh_token: 'r' }, env, async () =>
      res(200, { access_token: 'a', expires_in: 3599, scope: 's', id_token: 'jwt', token_type: 'Bearer' }))
    expect(out).toEqual({ status: 200, json: { access_token: 'a', refresh_token: undefined, expires_in: 3599 } })
    expect(JSON.stringify(out)).not.toContain('shh')
  })
  it("passes on Google's refusal", async () => {
    const out = await exchangeGoogleToken({ refresh_token: 'r' }, env, async () =>
      res(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }))
    expect(out).toEqual({ status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } })
    const down = await exchangeGoogleToken({ refresh_token: 'r' }, env, async () => { throw new Error('x') })
    expect(down.status).toBe(502)
  })
})

describe('writing a plan to Google Sheets', () => {
  const rows = [['Date', 'Block', 'Session'], ['2027-01-04', 'Accumulation', "3 x 30' / 1'r UT2"]]
  type Call = { method: string; url: string; body: unknown; auth: string }
  const recorder = (answers: Response[]) => {
    const calls: Call[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? 'GET',
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        auth: (init?.headers as Record<string, string>).Authorization,
      })
      return answers[calls.length - 1]
    }) as typeof fetch
    return { calls, fetcher }
  }

  it('creates a sheet with a frozen header, then writes the rows as plain text', async () => {
    const { calls, fetcher } = recorder([
      res(200, { spreadsheetId: ID, sheets: [{ properties: { sheetId: 77, title: 'Plan' } }] }),
      res(200, { updatedCells: 6 }),
    ])
    const r = await createPlanSheet('Training plan', (ref) => [['link', ref.id], ...rows], 'tok', fetcher)
    expect(r).toEqual({ kind: 'ok', ref: { id: ID, gid: '77' }, url: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=77` })
    expect(calls[0]).toMatchObject({ method: 'POST', auth: 'Bearer tok' })
    expect(calls[0].body).toEqual({
      properties: { title: 'Training plan' },
      sheets: [{ properties: { title: 'Plan', gridProperties: { frozenRowCount: 2 } } }],
    })
    expect(calls[1].method).toBe('PUT')
    expect(calls[1].url).toBe(`https://sheets.googleapis.com/v4/spreadsheets/${ID}/values/'Plan'?valueInputOption=RAW`.replace("'Plan'", encodeURIComponent("'Plan'")))
    expect(calls[1].body).toEqual({ values: [['link', ID], ...rows] })
    // What was written reads back as the address the app then follows.
    expect(parseSheetUrl(r.kind === 'ok' ? r.url : '')).toEqual({ id: ID, gid: '77' })
  })

  it('reports a refused or expired sign-in when creating', async () => {
    expect(await createPlanSheet('t', () => rows, 'tok', recorder([res(401, {})]).fetcher)).toEqual({ kind: 'signed-out' })
    expect(await createPlanSheet('t', () => rows, 'tok', recorder([res(403, {})]).fetcher)).toEqual({ kind: 'no-access' })
    expect(await createPlanSheet('t', () => rows, 'tok', recorder([res(200, {})]).fetcher)).toMatchObject({ kind: 'error' })
  })

  it('overwrites the plan tab: finds it by number, clears it, writes the rows', async () => {
    const { calls, fetcher } = recorder([
      res(200, { sheets: [{ properties: { sheetId: 0, title: 'Notes' } }, { properties: { sheetId: 77, title: 'Plan' } }] }),
      res(200, {}),
      res(200, {}),
    ])
    const r = await writePlanSheet({ id: ID, gid: '77' }, rows, 'tok', fetcher)
    expect(r.kind).toBe('ok')
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST', 'PUT'])
    expect(calls[1].url).toContain(`/values/${encodeURIComponent("'Plan'")}:clear`)
    expect(calls[2].url).toContain(`/values/${encodeURIComponent("'Plan'")}?valueInputOption=RAW`)
    expect(calls[2].body).toEqual({ values: rows })
  })

  it('writes nothing when the tab is gone or the sheet is refused', async () => {
    const gone = recorder([res(200, { sheets: [{ properties: { sheetId: 0, title: 'Notes' } }] })])
    expect(await writePlanSheet({ id: ID, gid: '77' }, rows, 'tok', gone.fetcher)).toMatchObject({ kind: 'error' })
    expect(gone.calls).toHaveLength(1)
    const refused = recorder([res(403, {})])
    expect(await writePlanSheet({ id: ID, gid: '77' }, rows, 'tok', refused.fetcher)).toEqual({ kind: 'no-access' })
    expect(refused.calls).toHaveLength(1)
  })
})

describe('a link that opens the app on a sheet', () => {
  it('names the sheet and tab, and reads back', () => {
    const link = appPlanLink({ id: ID, gid: '77' }, 'https://ergometry.example')
    expect(link).toBe(`https://ergometry.example/plan#sheet=${ID}.77`)
    expect(readSheetHash(new URL(link).hash)).toEqual({ id: ID, gid: '77' })
    expect(readSheetHash(`#sheet=${ID}`)).toEqual({ id: ID, gid: null })
    expect(parseSheetUrl(sheetWebUrl(readSheetHash(`#sheet=${ID}.77`)!))).toEqual({ id: ID, gid: '77' })
  })
  it('ignores other hashes', () => {
    for (const h of ['', '#', '#wkt.v1.abc', '#sheet=', '#sheet=short', `#sheet=${ID}.x`, `#sheet=${ID}&x=1`]) {
      expect(readSheetHash(h), h).toBeNull()
    }
  })
  it('sits above the header without disturbing the plan', () => {
    const rows = [linkRow({ id: ID, gid: '77' }, 'https://ergometry.example'), ['Date', 'Block', 'Session'], ['2027-01-04', 'A', '2k test']]
    const { plan, errors } = parsePlanText(rowsToText(rows))
    expect(errors).toEqual([])
    expect(plan.days).toHaveLength(1)
    expect(plan.days[0].block).toBe('accumulation')
  })
})
