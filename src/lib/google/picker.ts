import type { SheetRef } from '../planSheet'
import { GOOGLE_API_KEY, GOOGLE_APP_ID } from './config'

// Google's own file chooser. With per-file access (the drive.file scope) the
// app can read a file only after the rower has picked it here, so this is the
// one extra step for a sheet that is not link-shared. The chooser is opened
// showing just the sheet whose address the rower saved.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    gapi?: any
    google?: any
  }
}

let loading: Promise<void> | null = null

function loadPicker(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const fail = () => {
      loading = null
      reject(new Error("Could not load Google's file chooser. Check your connection and try again."))
    }
    const ready = () => window.gapi.load('picker', { callback: () => resolve(), onerror: fail })
    if (window.gapi?.load) return ready()
    const script = document.createElement('script')
    script.src = 'https://apis.google.com/js/api.js'
    script.async = true
    script.onload = ready
    script.onerror = fail
    document.head.appendChild(script)
  })
  return loading
}

/** Ask the rower to pick the sheet. True when they picked it, false when they closed the chooser. */
export async function pickSheet(ref: SheetRef, accessToken: string): Promise<boolean> {
  await loadPicker()
  const picker = window.google.picker
  return new Promise<boolean>((resolve) => {
    const view = new picker.DocsView(picker.ViewId.SPREADSHEETS).setFileIds(ref.id)
    const built = new picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(GOOGLE_API_KEY)
      .setAppId(GOOGLE_APP_ID)
      .setTitle('Choose the training plan sheet')
      .setCallback((data: any) => {
        const action = data?.[picker.Response.ACTION]
        if (action === picker.Action.PICKED) {
          const docs: any[] = data[picker.Response.DOCUMENTS] ?? []
          resolve(docs.some((d) => d?.[picker.Document.ID] === ref.id))
        } else if (action === picker.Action.CANCEL) {
          resolve(false)
        }
      })
      .build()
    built.setVisible(true)
  })
}
