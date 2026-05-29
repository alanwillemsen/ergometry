// Platform/capability detection, kept in one place so the UI can adapt to the
// quirks of iOS WebKit: iPhone has no element Fullscreen API, and Safari has no
// Web Bluetooth at all (only third-party WebKit browsers like Bluefy add it).

export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  // iPhone/iPod/iPad are unambiguous; iPadOS 13+ reports as "Macintosh", so
  // also treat a touch-capable Mac as iOS.
  return (
    /iPhone|iPod|iPad/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  )
}

// The Element Fullscreen API is absent on iPhone WebKit, which every iOS browser
// (Bluefy included) inherits. Our requestFullscreen calls are optional-chained
// and silently no-op there, so the UI uses this to hide a button that would do
// nothing when tapped.
export function fullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false
  return !!document.documentElement.requestFullscreen
}

// Web Bluetooth is missing in iOS Safari but present in Bluefy (a WebKit browser
// that adds it). Used to nudge iPhone/iPad users toward Bluefy so they can
// upload workouts to the PM5.
export function webBluetoothSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!(navigator as Navigator & { bluetooth?: unknown }).bluetooth
  )
}
