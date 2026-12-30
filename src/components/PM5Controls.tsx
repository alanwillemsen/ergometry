import { useEffect, useRef, useState } from 'react'
import type { Workout, WorkoutPrediction } from '../model/workouts'
import type { PM5State, PM5Status } from '../lib/pm5State'
import type { Concept2State } from '../lib/concept2State'
import { isIOS, webBluetoothSupported } from '../lib/platform'
import { RowingDisplay } from './RowingDisplay'

export interface PM5ControlsProps {
  workout: Workout | null
  prediction: WorkoutPrediction | null
  // Per-interval max split for UT2 / UT1 pieces (see zoneMaxSplits).
  maxSplits?: Array<number | null>
  // Training zone each interval's split lands in.
  zones?: string[]
  pm5: PM5State
  concept2: Concept2State
}

export function PM5Controls({ workout, prediction, maxSplits, zones, pm5, concept2 }: PM5ControlsProps) {
  const [showDisplay, setShowDisplay] = useState(false)

  // Open the display AND request fullscreen synchronously inside the same
  // user-gesture handler. Android Chrome only honors requestFullscreen during
  // an active user activation, which is gone by the time the child's mount
  // effect runs — so we request here on documentElement, and RowingDisplay's
  // own effect re-targets its root once it's mounted.
  const openDisplay = () => {
    document.documentElement.requestFullscreen?.().catch(() => {})
    setShowDisplay(true)
  }

  // Auto-open the rowing display once an upload completes. We only fire on
  // the uploading→done transition, so navigating into the PM5 tab while
  // status is already 'done' from a prior upload doesn't re-launch it.
  // No user gesture is in scope here, so fullscreen won't auto-engage —
  // the user can tap "⛶ Fullscreen" in the display to enter it.
  const prevStatus = useRef<PM5Status | null>(null)
  useEffect(() => {
    if (prevStatus.current === 'uploading' && pm5.status === 'done') {
      setShowDisplay(true)
    }
    prevStatus.current = pm5.status
  }, [pm5.status])

  const connected =
    pm5.status === 'ready' || pm5.status === 'uploading' || pm5.status === 'done'

  // iPhone/iPad Safari has no Web Bluetooth, so the PM5 can't be reached at all.
  // Bluefy is a WebKit browser that adds the API — point iOS users there rather
  // than letting them tap a Connect button that throws.
  const needsBluefy = isIOS() && !webBluetoothSupported()

  // Wipe any prior Logbook upload state before starting a new send — otherwise
  // a second workout in the same session inherits the first run's
  // 'upload-done' status and the upload button stays disabled.
  const startWorkout = () => {
    if (!workout) return
    concept2.resetUploadState()
    pm5.send(workout, prediction?.perIntervalSplitsSeconds)
  }

  return (
    <>
      <div className="pm5-panel">
        {needsBluefy && (
          <div className="pm5-cta">
            <p className="pm5-hint">
              Safari on iPhone can't connect to the PM5 over Bluetooth. Open this
              page in{' '}
              <a
                href="https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055"
                target="_blank"
                rel="noopener noreferrer"
              >
                Bluefy
              </a>{' '}
              — a free browser with Web Bluetooth — to upload workouts to your erg.
            </p>
          </div>
        )}

        {!needsBluefy && (pm5.status === 'idle' || pm5.status === 'error') && (
          <div className="pm5-cta">
            <button
              type="button"
              className="pm5-primary-btn"
              onClick={pm5.connect}
              disabled={!workout}
            >
              Connect to erg
            </button>
            <p className="pm5-hint">
              Press <strong>Connect</strong> on the PM5 menu to make it discoverable.
            </p>
            <ul className="empty-what">
              <li><strong>Loads this workout</strong> onto the erg over Bluetooth, every interval and rest.</li>
              <li><strong>Shows your target split full screen</strong> while you row. On steady rows it shows when you go faster than your zone.</li>
              <li><strong>Uploads the row</strong> to your Concept2 Logbook afterwards, if you have connected it.</li>
            </ul>
          </div>
        )}

        {pm5.status === 'connecting' && (
          <p className="pm5-status">Connecting…</p>
        )}

        {connected && (
          <div className="pm5-cta">
            <div className="pm5-connection">
              <span className="pm5-device">Connected to {pm5.deviceName}</span>
              <button type="button" className="pm5-link" onClick={pm5.disconnect}>
                Disconnect
              </button>
            </div>
            {pm5.hasUploaded ? (
              <>
                <button
                  type="button"
                  className="pm5-primary-btn"
                  onClick={openDisplay}
                >
                  Open display
                </button>
                <button
                  type="button"
                  className="pm5-link"
                  onClick={startWorkout}
                  disabled={!workout || pm5.status === 'uploading'}
                >
                  {pm5.status === 'uploading' ? 'Re-uploading…' : 'Re-upload workout'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pm5-primary-btn"
                onClick={startWorkout}
                disabled={!workout || pm5.status === 'uploading'}
              >
                {pm5.status === 'uploading' ? 'Uploading…' : 'Ready ✓'}
              </button>
            )}
          </div>
        )}

        {pm5.error && <p className="pm5-error">{pm5.error}</p>}
      </div>
      {showDisplay && workout && prediction && pm5.conn && (
        <RowingDisplay
          workout={workout}
          prediction={prediction}
          conn={pm5.conn}
          concept2={concept2}
          maxSplits={maxSplits}
          zones={zones}
          onClose={() => setShowDisplay(false)}
          onRestart={startWorkout}
        />
      )}
    </>
  )
}
