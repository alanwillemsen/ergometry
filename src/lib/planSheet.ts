// Reading a training plan from a Google Sheet.
//
// A sheet shared as "anyone with the link can view" can be read by the
// browser with no sign-in and no key: Google's CSV export answers
// cross-origin requests. A sheet shared only with named people needs the
// rower to sign in with Google (see ./google).

export interface SheetRef {
  /** The spreadsheet's id, from its address. */
  id: string
  /** The tab's id (the gid in the address), or null for the first tab. */
  gid: string | null
}

/** The spreadsheet and tab a Google Sheets address points at, or null if it is not one. */
export function parseSheetUrl(url: string): SheetRef | null {
  const t = url.trim()
  const m = t.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/)
  if (!m) return null
  // Published-to-web addresses (/d/e/2PACX-…) name a different kind of id.
  if (/\/spreadsheets\/(?:u\/\d+\/)?d\/e\//.test(t)) return null
  const gid = t.match(/[#?&]gid=(\d+)/)
  return { id: m[1], gid: gid ? gid[1] : null }
}

export function sheetWebUrl(ref: SheetRef): string {
  return `https://docs.google.com/spreadsheets/d/${ref.id}/edit${ref.gid ? `#gid=${ref.gid}` : ''}`
}

export function publicCsvUrl(ref: SheetRef): string {
  return `https://docs.google.com/spreadsheets/d/${ref.id}/export?format=csv${ref.gid ? `&gid=${ref.gid}` : ''}`
}

export type SheetRead =
  | { kind: 'ok'; text: string }
  /** No connection, so nothing can be said about the sheet. */
  | { kind: 'offline' }
  /** Google would not hand the sheet over without a sign-in. */
  | { kind: 'private' }

/**
 * Read a link-shared sheet as CSV. A sheet that is not link-shared sends the
 * browser to a sign-in page, which a cross-origin request cannot follow; that
 * arrives here as a failed request or as a page that is not CSV.
 */
export async function readPublicSheet(ref: SheetRef, fetcher: typeof fetch = fetch): Promise<SheetRead> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { kind: 'offline' }
  try {
    const res = await fetcher(publicCsvUrl(ref), { credentials: 'omit', cache: 'no-store' })
    if (!res.ok) return { kind: 'private' }
    const type = res.headers.get('content-type') ?? ''
    if (!type.includes('text/csv')) return { kind: 'private' }
    return { kind: 'ok', text: await res.text() }
  } catch {
    return typeof navigator !== 'undefined' && navigator.onLine === false ? { kind: 'offline' } : { kind: 'private' }
  }
}

/** Rows of cells as tab-separated text that parseTable reads back unchanged. */
export function rowsToText(rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const s = cell == null ? '' : String(cell)
          return /^\s*"|[\t\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
        })
        .join('\t'),
    )
    .join('\n')
}

// ── A link that opens the app on a sheet ────────────────────────────────────
// https://…/plan#sheet=<spreadsheet id>.<tab id>. Opening it makes the app
// follow that sheet, so a rower needs one tap and no copying of addresses.
// The link grants nothing: Google still decides who may read the sheet.

/** Where rowers reach the app. A link made on a development machine points at the public site. */
export function publicAppOrigin(): string {
  const set = import.meta.env.VITE_PUBLIC_URL as string | undefined
  if (set) return set.replace(/\/+$/, '')
  const local = /^(localhost|127\.|10\.|192\.168\.|\[?::1)/.test(location.hostname)
  return local ? 'https://ergometry.vercel.app' : location.origin
}

export function appPlanLink(ref: SheetRef, origin: string = publicAppOrigin()): string {
  return `${origin}/plan#sheet=${ref.id}${ref.gid ? `.${ref.gid}` : ''}`
}

/** The sheet a #sheet=… link names, or null. */
export function readSheetHash(hash: string): SheetRef | null {
  const m = hash.replace(/^#/, '').match(/^sheet=([A-Za-z0-9_-]{20,})(?:\.(\d+))?$/)
  return m ? { id: m[1], gid: m[2] ?? null } : null
}

/** The row written above a plan's header in a sheet the app saves, with the link for rowers. */
export function linkRow(ref: SheetRef, origin?: string): string[] {
  return ['Rowers: open this plan in Ergometry', appPlanLink(ref, origin)]
}
