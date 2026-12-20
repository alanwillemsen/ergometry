import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Concept2Callback } from './components/Concept2Callback'
import { CONCEPT2_CALLBACK_PATH } from './lib/concept2/config'
import { GoogleCallback } from './components/GoogleCallback'
import { GOOGLE_CALLBACK_PATH } from './lib/google/config'

// Route the OAuth callback before App mounts so App's hooks aren't invoked
// conditionally (rules-of-hooks).
const root = location.pathname === CONCEPT2_CALLBACK_PATH
  ? <Concept2Callback />
  : location.pathname === GOOGLE_CALLBACK_PATH
    ? <GoogleCallback />
    : <App />

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {root}
  </StrictMode>,
)
