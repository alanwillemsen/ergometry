import { useCallback, useState } from 'react'
import { connectPM5, sendWorkout, type PM5Connection } from './pm5'
import { connectMockPM5, isMockConnection, parseConcept2Csv, type MockOptions } from './mockPM5'
import type { Workout } from '../model/workouts'

// Dev/test escape hatch: drive a synthetic PM5 connection that walks through
// the workout's intervals at the predicted pace. Enable with `?mockpm5=1`
// (search) or `&mockpm5=1` inside the hash. Off by default; intentionally
// unsigned/unauthenticated since this is local-only and side-effect-free.
function isMockMode(): boolean {
  if (typeof window === 'undefined' || !window.location) return false
  const search = window.location.search ?? ''
  if (new URLSearchParams(search).get('mockpm5') === '1') return true
  const hash = window.location.hash ?? ''
  return /(?:^|[?&#])mockpm5=1\b/.test(hash)
}

// Numeric mock parameter from the search string or the hash, e.g. mockhr=140.
function mockNumber(name: string): number | undefined {
  const search = new URLSearchParams(window.location.search ?? '').get(name)
  const fromHash = (window.location.hash ?? '').match(new RegExp(`(?:^|[?&#])${name}=(-?[\\d.]+)`))
  const raw = search ?? fromHash?.[1]
  if (raw == null || raw === '') return undefined
  const n = Number(raw)
  return isFinite(n) ? n : undefined
}

// Text mock parameter from the search string or the hash, e.g. mockcsv=/row.csv.
function mockString(name: string): string | undefined {
  const search = new URLSearchParams(window.location.search ?? '').get(name)
  const fromHash = (window.location.hash ?? '').match(new RegExp(`(?:^|[?&#])${name}=([^&#]+)`))
  return search ?? (fromHash ? decodeURIComponent(fromHash[1]) : undefined) ?? undefined
}

// Mock simulation settings from the URL; see mockPM5.ts for what each does.
// mockcsv names a Concept2 stroke export to fetch and replay.
async function mockOptions(): Promise<Partial<MockOptions>> {
  const speed = mockNumber('mockspeed')
  const pauseAt = mockNumber('mockpause')
  const csv = mockString('mockcsv')
  let replay: MockOptions['replay']
  if (csv) {
    const res = await fetch(csv)
    if (!res.ok) throw new Error(`Could not load ${csv} to replay (${res.status})`)
    replay = parseConcept2Csv(await res.text())
    if (replay.length === 0) throw new Error(`${csv} is not a Concept2 stroke export`)
  }
  return {
    ...(replay ? { replay } : {}),
    ...(pauseAt !== undefined && pauseAt > 0 ? { pauseAtSeconds: pauseAt } : {}),
    ...(speed !== undefined && speed > 0 ? { speed: Math.min(speed, 600) } : {}),
    heartRate: mockNumber('mockhr') ?? 0,
    driftPctPerHour: mockNumber('mockdrift') ?? 0,
    paceOffsetSeconds: mockNumber('mockpace') ?? 0,
  }
}

export type PM5Status = 'idle' | 'connecting' | 'ready' | 'uploading' | 'done' | 'error'

export interface PM5State {
  status: PM5Status
  error: string | null
  deviceName: string | null
  hasUploaded: boolean
  conn: PM5Connection | null
  connect: () => Promise<void>
  disconnect: () => void
  send: (workout: Workout, perIntervalPaceSeconds?: number[]) => Promise<void>
}

// Hoisted to App so the GATT session survives navigation between the workout
// list and an open workout view. Calling it inside a child that unmounts on
// navigation would tear down the connection on every back-button press.
export function usePM5(): PM5State {
  const [status, setStatus] = useState<PM5Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [deviceName, setDeviceName] = useState<string | null>(null)
  const [hasUploaded, setHasUploaded] = useState(false)
  const [conn, setConn] = useState<PM5Connection | null>(null)

  const connect = useCallback(async () => {
    const mock = isMockMode()
    if (!mock && !('bluetooth' in navigator)) {
      setError('Web Bluetooth not supported in this browser')
      setStatus('error')
      return
    }
    setStatus('connecting')
    setError(null)
    try {
      const c = mock ? connectMockPM5(await mockOptions()) : await connectPM5()
      setConn(c)
      // Concept2 advertises devices as "PM5 <serial> <Row|Ski|Bike>". The
      // trailing erg-type tag is redundant in this app and causes the name to
      // wrap onto a second line on narrow screens — strip it.
      const raw = c.device.name ?? 'PM5'
      setDeviceName(raw.replace(/\s+(Row|Ski|Bike)$/i, ''))
      setStatus('ready')
      c.device.addEventListener('gattserverdisconnected', () => {
        setConn(null)
        setStatus('idle')
        setDeviceName(null)
        setHasUploaded(false)
      })
    } catch (e) {
      const err = e as Error
      if (err.name === 'NotFoundError') {
        setStatus('idle')
      } else {
        setError(err.message)
        setStatus('error')
      }
    }
  }, [])

  const disconnect = useCallback(() => {
    conn?.device.gatt?.disconnect()
    setConn(null)
    setStatus('idle')
    setDeviceName(null)
    setError(null)
    setHasUploaded(false)
  }, [conn])

  const send = useCallback(async (
    workout: Workout,
    perIntervalPaceSeconds?: number[],
  ) => {
    if (!conn) return
    setStatus('uploading')
    setError(null)
    try {
      if (isMockConnection(conn)) {
        // No BLE programming round-trip — just kick the synthetic clock.
        // Yield once so the 'uploading' status renders, as it does with a
        // real erg; the rowing display opens on the uploading → done change.
        await new Promise((r) => setTimeout(r, 0))
        conn.startMockWorkout(workout, perIntervalPaceSeconds)
      } else {
        await sendWorkout(conn, workout, { perIntervalPaceSeconds })
      }
      setStatus('done')
      setHasUploaded(true)
      setTimeout(() => setStatus(s => s === 'done' ? 'ready' : s), 2000)
    } catch (e) {
      setError((e as Error).message)
      setStatus('error')
    }
  }, [conn])

  return { status, error, deviceName, hasUploaded, conn, connect, disconnect, send }
}
