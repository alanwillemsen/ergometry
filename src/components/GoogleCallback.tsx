import { useEffect, useState } from 'react'
import { consumeGoogleOAuthState, consumeGoogleReturnPath, exchangeGoogleCode } from '../lib/google/tokens'

// The page Google sends the rower back to after sign-in. It swaps the
// one-time code for tokens and returns to where the rower was.

// A code can be used once; this stops React's double mount in development
// from trying it twice.
const attemptedCodes = new Set<string>()

interface Phase {
  status: 'exchanging' | 'error'
  message: string
  code: string | null
  returnTo: string
}

function initialPhase(): Phase {
  const url = new URL(location.href)
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  const err = url.searchParams.get('error')
  const expected = consumeGoogleOAuthState()
  const returnTo = consumeGoogleReturnPath()
  if (err) {
    const message = err === 'access_denied' ? 'Sign-in was cancelled.' : `Google refused the sign-in: ${err}`
    return { status: 'error', message, code: null, returnTo }
  }
  if (!code || !state) return { status: 'error', message: 'The sign-in answer was incomplete. Try again.', code: null, returnTo }
  if (!expected || expected !== state) {
    return { status: 'error', message: 'This sign-in did not start in this tab. Try again from the Plan tab.', code: null, returnTo }
  }
  return { status: 'exchanging', message: 'Signing in to Google…', code, returnTo }
}

export function GoogleCallback() {
  const [phase, setPhase] = useState<Phase>(initialPhase)

  useEffect(() => {
    if (phase.code === null || attemptedCodes.has(phase.code)) return
    attemptedCodes.add(phase.code)
    exchangeGoogleCode(phase.code)
      .then(() => location.replace(phase.returnTo))
      .catch((e: Error) => setPhase((p) => ({ ...p, status: 'error', message: e.message })))
  }, [phase.code, phase.returnTo])

  return (
    <div className="app">
      <header className="app-header">
        <h1>Ergometry</h1>
      </header>
      <section className="panel">
        <h2>{phase.status === 'error' ? 'Sign-in failed' : 'Signing in…'}</h2>
        <p className={phase.status === 'error' ? 'error' : 'panel-intro'}>{phase.message}</p>
        {phase.status === 'error' && (
          <button type="button" className="view-primary-btn" onClick={() => location.replace(phase.returnTo)}>
            Back to the plan
          </button>
        )}
      </section>
    </div>
  )
}
