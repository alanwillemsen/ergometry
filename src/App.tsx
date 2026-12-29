import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fitProfile,
  powerFromSplit,
  withZones,
  DEFAULT_ZONE_CONFIG,
  type AthleteProfile,
  type PresetTier,
  type ZoneConfig,
} from './model/pacing'
import { ZoneSettings } from './components/ZoneSettings'
import { loadTheme, saveTheme, type Theme } from './lib/theme'
import { TIER_DEFS, type Tier } from './model/tiers'
import { parseTime, formatTime, formatSplit } from './lib/time'
import { TierInsight } from './components/TierInsight'
import { WorkoutList } from './components/WorkoutList'
import { type EditableInterval, buildWorkoutFromIntervals, workoutToEditableIntervals } from './components/WorkoutBuilder'
import { WorkoutView } from './components/WorkoutView'
import { NerdGuide } from './components/NerdGuide'
import { SquadSheet } from './components/SquadSheet'
import { NAMED_TIERS, type NamedTier, type RosterRower } from './model/roster'
import { usePM5 } from './lib/pm5State'
import { useConcept2 } from './lib/concept2State'
import { Concept2Link } from './components/Concept2Link'
import { TrainingReview } from './components/TrainingReview'
import { TrainingPlanView } from './components/TrainingPlanView'
import type { TestResultUse } from './components/TestResultPrompt'
import type { PlanSession } from './model/plan'
import { usePlanSheet } from './lib/planSheetState'
import { parseSheetUrl, readSheetHash, sheetWebUrl } from './lib/planSheet'
import { formatShorthand } from './model/shorthand'
import { BlockTargets, type BlockTargetInputs } from './components/BlockTargets'
import { DEFAULT_RACE_RATE, RACE_RATE_MAX, RACE_RATE_MIN, parseRaceRate } from './model/strokeRate'
import { resolvePhaseTargets } from './model/review'
import { STARTER_ID_PREFIX, STARTER_WORKOUTS } from './model/starters'
import { TestPredictions } from './components/TestPredictions'
import { TEST_DISTANCES, predictTestSeconds, testLabel, twoKFromTest } from './model/testPiece'
import { Glossary } from './components/Glossary'
import { StrokeTradeoffs } from './components/StrokeTradeoffs'
import {
  loadState,
  saveState,
  readWorkoutIntervals,
  type PersistedState,
  type SavedWorkout,
} from './lib/storage'
import { buildShareUrl, buildWorkoutShareUrl, readHashState, readHashWorkout } from './lib/urlState'

const ALL_TIERS: Tier[] = ['world-class', 'competitive', 'recreational', 'custom']

type Tab = 'profile' | 'workouts' | 'plan' | 'review' | 'squad'

// The Squad tab is switched off. Its code and any saved roster are kept, so
// setting this to true brings it back as it was.
const SHOW_SQUAD: boolean = false
type Route = Tab | 'nerd'
type ViewState =
  | { kind: 'create'; name?: string; intervals?: EditableInterval[] }
  | { kind: 'edit'; id: string }
  | { kind: 'view-saved'; id: string }
  // A session of the training plan: looked at and rowed, not edited.
  | { kind: 'view-plan'; name: string; intervals: EditableInterval[] }
  | null

function routeFromPath(pathname: string): Route | null {
  if (pathname === '/profile') return 'profile'
  if (pathname === '/workouts') return 'workouts'
  if (pathname === '/plan') return 'plan'
  if (pathname === '/review') return 'review'
  if (pathname === '/squad') return SHOW_SQUAD ? 'squad' : 'workouts'
  // '/nerdsplanation' is the page's old address; links to it still work.
  if (pathname === '/science' || pathname === '/nerdsplanation') return 'nerd'
  return null
}

function pathForRoute(r: Route): string {
  return r === 'nerd' ? '/science' : `/${r}`
}

const DEFAULTS = {
  twoKInput: '7:00',
  testMeters: 2000,
  testInput: '',
  tier: 'competitive' as Tier,
  customRecoveryAlpha: null as number | null,
  estimateTier: 'competitive' as PresetTier,
  customPeakPowerInput: '',
  sixKInput: '',
  raceRateInput: '',
  savedWorkouts: [] as SavedWorkout[],
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2)
}

// Structural fingerprint of (name, intervals) for share-link dedup. Strips
// runtime-only fields (id) and trims whitespace so cosmetic differences don't
// produce false misses; otherwise it's a strict canonical JSON encoding so
// reopening an identical link is a no-op while sender-edited reshares get a
// fresh save.
function fingerprintWorkout(
  name: string,
  intervals: EditableInterval[],
  maxRedline?: number,
): string {
  const canon = intervals.map((iv) => ({
    workKind: iv.workKind,
    workValue: iv.workValue.trim(),
    restValue: iv.restValue.trim(),
    band: iv.band,
    zoneCap: iv.zoneCap,
    redlineTarget: iv.redlineTarget,
    cpPercent: iv.cpPercent,
    effortPercent: iv.effortPercent,
    rate: iv.rateValue?.trim() || undefined,
    notes: iv.notes?.trim() || undefined,
  }))
  return JSON.stringify({ name: name.trim(), maxRedline: maxRedline ?? 100, intervals: canon })
}

// True for first-time / incognito visitors — also true after the default-only
// state has been auto-persisted on mount, so refreshes don't promote a user
// who never touched anything to the Workouts tab.
function isFirstTimeLike(stored: Partial<PersistedState> | null): boolean {
  if (!stored) return true
  const customized =
    (stored.twoKInput !== undefined && stored.twoKInput !== DEFAULTS.twoKInput) ||
    (stored.testMeters !== undefined && stored.testMeters !== DEFAULTS.testMeters) ||
    (stored.tier !== undefined && stored.tier !== DEFAULTS.tier) ||
    // 0 was the saved default before "unset" existed.
    (typeof stored.customRecoveryAlpha === 'number' && stored.customRecoveryAlpha !== 0) ||
    (stored.customPeakPowerInput !== undefined &&
      stored.customPeakPowerInput !== DEFAULTS.customPeakPowerInput) ||
    (stored.sixKInput !== undefined && stored.sixKInput !== DEFAULTS.sixKInput) ||
    // The starter workouts are put there for everyone; only the user's own count.
    (Array.isArray(stored.savedWorkouts) &&
      stored.savedWorkouts.some((w) => !String(w?.id).startsWith(STARTER_ID_PREFIX))) ||
    (Array.isArray(stored.roster) && stored.roster.length > 0)
  return !customized
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fall through to execCommand
    }
  }
  // execCommand fallback for non-HTTPS contexts
  const el = document.createElement('textarea')
  el.value = text
  el.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  document.body.appendChild(el)
  el.select()
  try {
    return document.execCommand('copy')
  } finally {
    document.body.removeChild(el)
  }
}

function initialState() {
  const hash = readHashState()
  const stored = loadState()
  const src = hash ?? stored ?? null
  // A profile share link carries only profile fields. Workouts and the squad
  // list always come from this browser's storage unless the link has its own,
  // otherwise opening (or reloading on) a profile link would wipe them.
  const workoutSrc = Array.isArray(hash?.savedWorkouts) ? hash : stored
  const rosterRaw = stored?.roster
  const roster: RosterRower[] = Array.isArray(rosterRaw)
    ? (rosterRaw as RosterRower[]).filter(
        (r) => r && typeof r.id === 'string' && typeof r.name === 'string' && typeof r.twoK === 'string',
      )
    : []
  // Zone settings travel with a profile share link, else come from storage.
  const zs = hash?.zones ?? stored?.zones
  const zones = {
    ut2Pct: typeof zs?.ut2Pct === 'number' ? zs.ut2Pct : DEFAULT_ZONE_CONFIG.ut2Pct,
    ut1Pct: typeof zs?.ut1Pct === 'number' ? zs.ut1Pct : DEFAULT_ZONE_CONFIG.ut1Pct,
    lt1Split: typeof zs?.lt1Split === 'string' ? zs.lt1Split : '',
    lt2Split: typeof zs?.lt2Split === 'string' ? zs.lt2Split : '',
  }
  const rosterDefaultTier: NamedTier =
    NAMED_TIERS.find((t) => t === stored?.rosterDefaultTier) ?? 'competitive'
  const savedWorkouts = Array.isArray(workoutSrc?.savedWorkouts)
    ? (workoutSrc!.savedWorkouts as SavedWorkout[]).map((sw) => ({
        id: sw.id,
        name: sw.name,
        intervals: readWorkoutIntervals(sw),
        ...(typeof sw.maxRedline === 'number' ? { maxRedline: sw.maxRedline } : {}),
      }))
    : DEFAULTS.savedWorkouts
  // A browser that has never had workouts gets the starter set, once. After
  // that the list is the user's: deleting them all does not bring them back.
  const hasStored = Array.isArray(stored?.savedWorkouts) && stored!.savedWorkouts!.length > 0
  const starters: SavedWorkout[] =
    stored?.starterSeeded !== true && !hasStored
      ? STARTER_WORKOUTS.map((w) => ({
          id: w.id,
          name: w.name,
          intervals: workoutToEditableIntervals(w),
        }))
      : []
  return {
    twoKInput: (src?.twoKInput as string) ?? DEFAULTS.twoKInput,
    testMeters: (TEST_DISTANCES as readonly number[]).includes(src?.testMeters as number)
      ? (src?.testMeters as number)
      : DEFAULTS.testMeters,
    testInput: typeof src?.testInput === 'string' ? src.testInput : DEFAULTS.testInput,
    tier: (src?.tier as Tier) ?? DEFAULTS.tier,
    customRecoveryAlpha:
      typeof src?.customRecoveryAlpha === 'number' ? src.customRecoveryAlpha : DEFAULTS.customRecoveryAlpha,
    estimateTier: NAMED_TIERS.find((t) => t === src?.estimateTier) ?? DEFAULTS.estimateTier,
    customPeakPowerInput:
      (src?.customPeakPowerInput as string) ?? DEFAULTS.customPeakPowerInput,
    sixKInput: (src?.sixKInput as string) ?? DEFAULTS.sixKInput,
    raceRateInput: typeof src?.raceRateInput === 'string' ? src.raceRateInput : DEFAULTS.raceRateInput,
    savedWorkouts: [...savedWorkouts, ...starters],
    roster,
    zones,
    rosterDefaultTier,
    squadWorkoutId: typeof stored?.squadWorkoutId === 'string' ? stored.squadWorkoutId : '',
  }
}

function App() {
  const init = useMemo(initialState, [])

  // Profile state
  const [twoKInput, setTwoKInput] = useState(init.twoKInput)
  const [splitInput, setSplitInput] = useState(() => {
    const t = parseTime(init.twoKInput)
    return isFinite(t) && t > 0 ? formatSplit(t / 4) : ''
  })
  // The profile's anchor piece. 2K is typed straight into twoKInput; a longer
  // test is kept here and turned into an equivalent 2K through the tier.
  const [testMeters, setTestMeters] = useState<number>(init.testMeters)
  const [testInput, setTestInput] = useState(init.testInput)
  const [testSplitInput, setTestSplitInput] = useState(() => {
    const t = parseTime(init.testInput)
    return isFinite(t) && t > 0 ? formatSplit((t * 500) / init.testMeters) : ''
  })
  const [tier, setTier] = useState<Tier>(init.tier)
  // null = not set by hand: the recovery speed is estimated from the tier.
  const [customRecoveryAlpha, setCustomRecoveryAlpha] = useState<number | null>(
    init.customRecoveryAlpha,
  )
  // The tier "From my tests" estimates from when there is no 6K to derive it.
  const [estimateTier, setEstimateTier] = useState<PresetTier>(init.estimateTier)
  const [customPeakPowerInput, setCustomPeakPowerInput] = useState<string>(
    init.customPeakPowerInput,
  )
  const [sixKInput, setSixKInput] = useState(init.sixKInput)
  const [sixKSplitInput, setSixKSplitInput] = useState(() => {
    const t = parseTime(init.sixKInput)
    return isFinite(t) && t > 0 ? formatSplit(t / 12) : ''
  })

  // The rower's 2K race rate, against which a prescribed rate is checked.
  const [raceRateInput, setRaceRateInput] = useState(init.raceRateInput)
  const raceRateInvalid = raceRateInput.trim() !== '' && parseRaceRate(raceRateInput) === null
  const raceRate = parseRaceRate(raceRateInput) ?? DEFAULT_RACE_RATE

  // Workouts state
  const [savedWorkouts, setSavedWorkouts] = useState<SavedWorkout[]>(init.savedWorkouts)
  const [zones, setZones] = useState(init.zones)
  const [blockTargets, setBlockTargets] = useState<BlockTargetInputs | null>(() => {
    const t = loadState()?.blockTargets
    return t && typeof t === 'object' ? (t as BlockTargetInputs) : null
  })
  const phaseTargets = useMemo(() => resolvePhaseTargets(blockTargets), [blockTargets])
  // The training plan, kept as the pasted spreadsheet rows and read afresh each time.
  const [planText, setPlanText] = useState<string>(() => {
    const t = loadState()?.planText
    return typeof t === 'string' ? t : ''
  })
  // A followed Google Sheet replaces the plan's rows each time it is read.
  const planSheet = usePlanSheet(setPlanText)
  // Saved workouts that shorthand can express, offered when building a plan.
  const planLibrary = useMemo(() => {
    const out: string[] = []
    for (const sw of savedWorkouts) {
      const w = buildWorkoutFromIntervals(sw.name, readWorkoutIntervals(sw) as EditableInterval[], sw.maxRedline)
      const text = w && formatShorthand(w)
      if (text) out.push(text)
    }
    return out
  }, [savedWorkouts])
  // Squad state
  const [roster, setRoster] = useState<RosterRower[]>(init.roster)
  const [rosterDefaultTier, setRosterDefaultTier] = useState<NamedTier>(init.rosterDefaultTier)
  const [squadWorkoutId, setSquadWorkoutId] = useState<string>(init.squadWorkoutId)
  const [shareStatuses, setShareStatuses] = useState<Record<string, 'copied' | 'error'>>({})

  // UI state — `route` is the URL-bound page (profile, workouts, squad, the science page).
  // `activeTab` is the currently-active tab; equals route when route is a tab,
  // and is preserved as a fallback target when route is 'nerd' (so closing the
  // NerdGuide returns to the tab the user was on).
  const initialRoute: Route = useMemo(() => {
    const r = routeFromPath(location.pathname)
    if (r) return r
    const saved = loadState()
    // With a training plan, the app opens on it: what to row today. Shared
    // profile and workout links (a hash, no path) keep their own landing tab.
    if (!location.hash && (saved?.planText ?? '').trim() !== '') return 'plan'
    return isFirstTimeLike(saved) ? 'profile' : 'workouts'
  }, [])
  const [route, setRouteState] = useState<Route>(initialRoute)
  const [lastTab, setLastTab] = useState<Tab>(initialRoute === 'nerd' ? 'profile' : initialRoute)
  const activeTab: Tab = route === 'nerd' ? lastTab : route
  const [view, setViewRaw] = useState<ViewState>(null)
  const viewKeyRef = useRef<string | null>(null)
  const popGuardRef = useRef(false)
  const pm5 = usePM5()
  const concept2 = useConcept2()

  // Push a URL change for tab/nerd navigation and update local state.
  // No-op when already on the target route.
  const navigate = useCallback((target: Route) => {
    if (target === route) return
    history.pushState(null, '', pathForRoute(target) + location.search)
    if (target !== 'nerd') setLastTab(target)
    setRouteState(target)
  }, [route])

  // On mount, if the URL doesn't already reflect a known route (e.g. user
  // landed on `/` or a legacy share URL with no path), rewrite it so the bar
  // matches the visible page — making the link copyable as-is.
  useEffect(() => {
    if (routeFromPath(location.pathname) !== route) {
      history.replaceState(null, '', pathForRoute(route) + location.search + location.hash)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // setView wraps the raw setter with history-stack management. Only the
  // first transition from null→view pushes a history entry; subsequent mode
  // changes (e.g. view-saved → edit) reuse the same entry. Closing the view
  // pops the entry so the URL/history match the visible state, and a
  // hardware back-button (popstate) closes the view without double-popping.
  const leaveGuardRef = useRef<(() => boolean) | null>(null)
  const registerLeaveGuard = useCallback((guard: (() => boolean) | null) => {
    leaveGuardRef.current = guard
  }, [])
  const setView = useCallback((next: ViewState) => {
    const wasOpen = viewKeyRef.current !== null
    if (next !== null && !wasOpen) {
      const key = `v${Date.now()}-${Math.random().toString(36).slice(2)}`
      viewKeyRef.current = key
      history.pushState({ viewKey: key }, '')
      // Chrome on localhost fires a synchronous popstate on pushState. Suppress
      // it for one frame so the listener doesn't immediately close us.
      popGuardRef.current = true
      requestAnimationFrame(() => { popGuardRef.current = false })
    } else if (next === null && wasOpen) {
      if (history.state?.viewKey === viewKeyRef.current) {
        history.back()
      }
      viewKeyRef.current = null
    }
    setViewRaw(next)
  }, [])

  useEffect(() => {
    const handlePop = (e: PopStateEvent) => {
      // Always sync route from the current URL — covers back/forward between
      // /profile, /workouts, /squad and /science.
      const r = routeFromPath(location.pathname)
        ?? (isFirstTimeLike(loadState()) ? 'profile' : 'workouts')
      if (r !== 'nerd') setLastTab(r)
      setRouteState(r)
      if (popGuardRef.current) return
      if (!e.state?.viewKey) {
        // Back was pressed with unsaved edits: put the view's history entry
        // back and let the view ask what to do.
        if (viewKeyRef.current !== null && leaveGuardRef.current?.()) {
          history.pushState({ viewKey: viewKeyRef.current }, '')
          popGuardRef.current = true
          requestAnimationFrame(() => { popGuardRef.current = false })
          return
        }
        viewKeyRef.current = null
        setViewRaw(null)
      }
    }
    window.addEventListener('popstate', handlePop)
    return () => window.removeEventListener('popstate', handlePop)
  }, [])
  const [profileShareStatus, setProfileShareStatus] = useState<'' | 'copied' | 'error'>('')
  const [theme, setTheme] = useState<Theme>(loadTheme)
  const [helpOpen, setHelpOpen] = useState(() => isFirstTimeLike(loadState()))

  // Shared workouts land via `#wkt.v1.…` hash. Strip the hash first (so the
  // share URL doesn't re-trigger on reload), then auto-save the workout
  // unless a structurally identical one already exists. Either way we open
  // it as a saved workout — the user can Delete from there if unwanted.
  // Ref-guarded so React StrictMode's double-invoke doesn't dupe in dev.
  const sharedHandledRef = useRef(false)
  useEffect(() => {
    if (sharedHandledRef.current) return
    sharedHandledRef.current = true
    const w = readHashWorkout()
    if (!w) return
    // Strip the share hash and pin the path to /workouts so the visible URL
    // reflects what's on screen (a saved workout, viewed via the Workouts tab).
    history.replaceState(null, '', pathForRoute('workouts'))
    const incoming = w.intervals as EditableInterval[]
    const fp = fingerprintWorkout(w.name, incoming, w.maxRedline)
    const existing = savedWorkouts.find((sw) => {
      const ivs = readWorkoutIntervals(sw) as EditableInterval[]
      return fingerprintWorkout(sw.name, ivs, sw.maxRedline) === fp
    })
    const id = existing ? existing.id : generateId()
    if (!existing) {
      setSavedWorkouts((prev) => [
        {
          id,
          name: w.name,
          intervals: incoming,
          ...(w.maxRedline !== undefined ? { maxRedline: w.maxRedline } : {}),
        },
        ...prev,
      ])
    }
    setLastTab('workouts')
    setRouteState('workouts')
    setView({ kind: 'view-saved', id })
    // savedWorkouts is read once on mount — re-running this on changes would
    // re-open the share on every edit. Refs preserve our one-shot intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A plan link (`#sheet=…`, written into sheets the app saves) opens the
  // Plan tab following that sheet. The hash is stripped so a reload does not
  // ask again, and a plan already in this browser is only replaced on a yes.
  const sheetLinkHandledRef = useRef(false)
  useEffect(() => {
    if (sheetLinkHandledRef.current) return
    sheetLinkHandledRef.current = true
    const ref = readSheetHash(location.hash)
    if (!ref) return
    history.replaceState(null, '', pathForRoute('plan'))
    setLastTab('plan')
    setRouteState('plan')
    const current = planSheet.url ? parseSheetUrl(planSheet.url) : null
    if (current && current.id === ref.id && current.gid === ref.gid) return
    if (planText.trim() !== '') {
      // A plan that lives only in this browser cannot be got back; one that
      // is in a Google Sheet can be followed again.
      const warning = planSheet.url
        ? 'This link opens a different training plan. Switch to it? The plan you follow now stays in its Google Sheet, and you can follow it again later.'
        : 'This link opens a different training plan. Replace the plan in this browser with it? Your current plan is saved only in this browser and will be lost.'
      if (!confirm(warning)) return
    }
    planSheet.follow(sheetWebUrl(ref))
    // Read once on mount, like the workout share link above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist state
  useEffect(() => {
    saveState({
      twoKInput,
      testMeters,
      testInput,
      tier,
      customRecoveryAlpha: customRecoveryAlpha ?? undefined,
      estimateTier,
      customPeakPowerInput,
      sixKInput,
      raceRateInput,
      savedWorkouts,
      starterSeeded: true,
      zones,
      blockTargets: blockTargets ?? undefined,
      planText: planText || undefined,
      roster,
      rosterDefaultTier,
      squadWorkoutId,
    })
  }, [
    twoKInput, testMeters, testInput, tier, customRecoveryAlpha, estimateTier, customPeakPowerInput, sixKInput, raceRateInput, savedWorkouts,
    roster, rosterDefaultTier, squadWorkoutId, zones, blockTargets, planText,
  ])

  // Derived profile
  const isCustom = tier === 'custom'
  // Custom fits its own curve from a 2K and a 6K, so it always takes the 2K.
  const usesTest = !isCustom && testMeters !== 2000
  const testSeconds = parseTime(testInput)
  const twoKSeconds = useMemo(
    () => (usesTest ? twoKFromTest(testMeters, testSeconds, tier) : parseTime(twoKInput)),
    [usesTest, testMeters, testSeconds, tier, twoKInput],
  )
  const sixKSecondsRaw = isCustom && sixKInput ? parseTime(sixKInput) : NaN
  const sixKValid =
    isFinite(sixKSecondsRaw) &&
    isFinite(twoKSeconds) &&
    sixKSecondsRaw > 3 * twoKSeconds
  const sixKInvalid = isCustom && sixKInput !== '' && !sixKValid
  // Peak power validated against P_2K — must exceed it to make Morton sense.
  const customPeakPowerRaw =
    isCustom && customPeakPowerInput.trim() !== ''
      ? Number(customPeakPowerInput)
      : NaN
  const p2kForValidation = isFinite(twoKSeconds)
    ? powerFromSplit(twoKSeconds / 4)
    : NaN
  const customPeakPowerValid =
    isFinite(customPeakPowerRaw) &&
    customPeakPowerRaw > 0 &&
    customPeakPowerRaw < 3000 &&
    (!isFinite(p2kForValidation) || customPeakPowerRaw > p2kForValidation)
  const customPeakPowerInvalid =
    isCustom && customPeakPowerInput.trim() !== '' && !customPeakPowerValid

  const profile: AthleteProfile | null = useMemo(() => {
    if (!isFinite(twoKSeconds) || twoKSeconds < 300 || twoKSeconds > 900) return null
    return {
      twoKSeconds,
      tier,
      customRecoveryAlpha: isCustom && customRecoveryAlpha !== null ? customRecoveryAlpha : undefined,
      estimateTier: isCustom ? estimateTier : undefined,
      customPeakPowerWatts:
        isCustom && customPeakPowerValid ? customPeakPowerRaw : undefined,
      sixKSeconds: sixKValid ? sixKSecondsRaw : undefined,
    }
  }, [
    twoKSeconds,
    tier,
    isCustom,
    customRecoveryAlpha,
    estimateTier,
    customPeakPowerValid,
    customPeakPowerRaw,
    sixKSecondsRaw,
    sixKValid,
  ])

  // Typed lactate-test splits become powers; blank or unparseable = not set.
  const zoneConfig: ZoneConfig = useMemo(() => {
    const watts = (split: string) => {
      const s = parseTime(split)
      return isFinite(s) && s >= 60 && s <= 600 ? powerFromSplit(s) : undefined
    }
    return {
      ut2Pct: zones.ut2Pct,
      ut1Pct: zones.ut1Pct,
      lt1Watts: watts(zones.lt1Split),
      lt2Watts: watts(zones.lt2Split),
    }
  }, [zones])
  const fit = useMemo(
    () => (profile ? withZones(fitProfile(profile), zoneConfig) : null),
    [profile, zoneConfig],
  )
  // What the blank "From my tests" fields are currently estimated as, shown
  // greyed in the empty inputs.
  const estimated6K = useMemo(
    () => (isCustom && fit && !sixKValid ? predictTestSeconds(6000, twoKSeconds, fit.estimateTier) : NaN),
    [isCustom, fit, sixKValid, twoKSeconds],
  )
  const estimatedPeakWatts = fit ? TIER_DEFS[fit.estimateTier].peakRatio * fit.p2kWatts : NaN
  const recoveryAlphaShown = customRecoveryAlpha ?? fit?.recoveryAlpha ?? 0
  // The squad shares the coach's UT percentages but not their lactate test.
  const squadZones: ZoneConfig = useMemo(
    () => ({ ut2Pct: zones.ut2Pct, ut1Pct: zones.ut1Pct }),
    [zones.ut2Pct, zones.ut1Pct],
  )

  // Input handlers
  const onTwoKChange = (v: string) => {
    setTwoKInput(v)
    const t = parseTime(v)
    if (isFinite(t) && t > 0) setSplitInput(formatSplit(t / 4))
  }
  const onSplitChange = (v: string) => {
    setSplitInput(v)
    const s = parseTime(v)
    if (isFinite(s) && s > 0) setTwoKInput(formatTime(s * 4))
  }
  const onTestChange = (v: string) => {
    setTestInput(v)
    const t = parseTime(v)
    if (isFinite(t) && t > 0) setTestSplitInput(formatSplit((t * 500) / testMeters))
  }
  const onTestSplitChange = (v: string) => {
    setTestSplitInput(v)
    const s = parseTime(v)
    if (isFinite(s) && s > 0) setTestInput(formatTime((s * testMeters) / 500))
  }
  // Changing the distance keeps the profile where it is: the new field starts
  // at what the current profile predicts for that distance.
  const onTestMetersChange = (meters: number) => {
    if (meters === testMeters) return
    const have2K = isFinite(twoKSeconds) && twoKSeconds >= 300 && twoKSeconds <= 900
    if (meters === 2000) {
      if (have2K) onTwoKChange(formatTime(twoKSeconds))
    } else if (have2K) {
      const t = predictTestSeconds(meters, twoKSeconds, tier)
      setTestInput(formatTime(t))
      setTestSplitInput(formatSplit((t * 500) / meters))
    } else {
      setTestInput('')
      setTestSplitInput('')
    }
    setTestMeters(meters)
  }
  const onTierChange = (t: Tier) => {
    if (t === 'custom' && tier !== 'custom') {
      // "From my tests" works from a 2K: hand it the one the longer test implied.
      if (usesTest && isFinite(twoKSeconds)) onTwoKChange(formatTime(twoKSeconds))
      // It starts out estimating everything from the tier just left.
      setEstimateTier(tier)
      setCustomRecoveryAlpha(null)
    }
    setTier(t)
  }
  const onSixKChange = (v: string) => {
    setSixKInput(v)
    const t = parseTime(v)
    if (isFinite(t) && t > 0) setSixKSplitInput(formatSplit(t / 12))
  }
  const onSixKSplitChange = (v: string) => {
    setSixKSplitInput(v)
    const s = parseTime(v)
    if (isFinite(s) && s > 0) setSixKInput(formatTime(s * 12))
  }

  // The result of a test the plan set, entered on the Plan tab.
  const applyTestResult = (meters: 2000 | 6000, seconds: number, use: TestResultUse) => {
    const text = formatTime(seconds)
    if (meters === 2000) {
      // A profile built on a longer test goes back to the 2K itself.
      if (usesTest) setTestMeters(2000)
      onTwoKChange(text)
    } else if (isCustom) {
      onSixKChange(text)
    } else if (use === 'fromTests') {
      onTierChange('custom')
      onSixKChange(text)
    } else {
      setTestMeters(6000)
      setTestInput(text)
      setTestSplitInput(formatSplit(seconds / 12))
    }
  }

  // Profile share
  const handleProfileShare = async () => {
    const url = buildShareUrl({
      twoKInput,
      ...(testMeters !== 2000 ? { testMeters, testInput } : {}),
      tier,
      ...(customRecoveryAlpha !== null ? { customRecoveryAlpha } : {}),
      ...(isCustom ? { estimateTier } : {}),
      customPeakPowerInput,
      sixKInput,
      ...(parseRaceRate(raceRateInput) !== null ? { raceRateInput } : {}),
      zones,
    })
    const ok = await copyToClipboard(url)
    if (ok) history.replaceState(null, '', url)
    setProfileShareStatus(ok ? 'copied' : 'error')
    setTimeout(() => setProfileShareStatus(''), 2000)
  }

  // Workout list actions
  const handleAddWorkout = () => {
    setView({ kind: 'create' })
  }

  const handleOpenSavedWorkout = (id: string) => {
    setView({ kind: 'view-saved', id })
  }

  const handleDeleteWorkout = (id: string) => {
    setSavedWorkouts((prev) => prev.filter((w) => w.id !== id))
    setView(null)
  }

  // A copy placed just above the original and opened for editing, as the
  // starting point for a similar workout.
  const handleDuplicateWorkout = (id: string) => {
    const copyId = generateId()
    setSavedWorkouts((prev) => {
      const at = prev.findIndex((w) => w.id === id)
      if (at < 0) return prev
      const copy = { ...prev[at], id: copyId, name: `${prev[at].name} (copy)` }
      return [...prev.slice(0, at), copy, ...prev.slice(at)]
    })
    setView({ kind: 'edit', id: copyId })
  }

  const handleMoveWorkoutToEdge = (id: string, edge: 'top' | 'bottom') => {
    setSavedWorkouts((prev) => {
      const idx = prev.findIndex((w) => w.id === id)
      if (idx < 0) return prev
      const item = prev[idx]
      const without = prev.filter((_, i) => i !== idx)
      return edge === 'top' ? [item, ...without] : [...without, item]
    })
  }

  const handleReorderWorkouts = (activeId: string, overId: string) => {
    setSavedWorkouts((prev) => {
      const from = prev.findIndex((w) => w.id === activeId)
      const to = prev.findIndex((w) => w.id === overId)
      if (from < 0 || to < 0 || from === to) return prev
      const next = prev.slice()
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  const handleShareWorkout = async (id: string) => {
    const w = savedWorkouts.find((sw) => sw.id === id)
    if (!w) return
    const url = buildWorkoutShareUrl({
      name: w.name,
      intervals: readWorkoutIntervals(w),
      maxRedline: w.maxRedline,
    })
    const ok = await copyToClipboard(url)
    const status = ok ? 'copied' : 'error'
    setShareStatuses((prev) => ({ ...prev, [id]: status }))
    setTimeout(() => setShareStatuses((prev) => { const n = { ...prev }; delete n[id]; return n }), 2000)
  }

  const handleBuilderSave = (name: string, intervals: EditableInterval[], maxRedline: number) => {
    if (view?.kind === 'edit') {
      const id = view.id
      setSavedWorkouts((prev) =>
        prev.map((w) => (w.id === id ? { ...w, name, intervals, maxRedline } : w)),
      )
    } else {
      setSavedWorkouts((prev) => [{ id: generateId(), name, intervals, maxRedline }, ...prev])
    }
    setView(null)
  }


  const handleOpenPlanSession = (session: PlanSession) => {
    if (!session.workout) return
    setView({ kind: 'view-plan', name: session.text, intervals: workoutToEditableIntervals(session.workout) })
  }

  const renderView = () => {
    if (!view) return null
    if (view.kind === 'view-plan') {
      const { name, intervals } = view
      return (
        <WorkoutView
          key={`plan-${name}`}
          mode="view-preset"
          fit={fit}
          raceRate={raceRate}
          pm5={pm5}
          concept2={concept2}
          initialName={name}
          initialIntervals={intervals}
          onCopy={() => {
            const id = generateId()
            setSavedWorkouts((prev) => [{ id, name, intervals, maxRedline: 100 }, ...prev])
            setView({ kind: 'view-saved', id })
          }}
          onClose={() => setView(null)}
        />
      )
    }
    if (view.kind === 'edit' || view.kind === 'view-saved') {
      const w = savedWorkouts.find((sw) => sw.id === view.id)
      if (!w) return null
      const id = view.id
      const kind = view.kind
      return (
        <WorkoutView
          key={`saved-${id}`}
          mode={kind}
          fit={fit}
          raceRate={raceRate}
          pm5={pm5}
          concept2={concept2}
          initialName={w.name}
          initialIntervals={readWorkoutIntervals(w) as EditableInterval[]}
          initialMaxRedline={w.maxRedline}
          onSave={handleBuilderSave}
          onDelete={() => handleDeleteWorkout(id)}
          onEdit={() => setView({ kind: 'edit', id })}
          onCopy={() => handleDuplicateWorkout(id)}
          onClose={() => setView(null)}
          registerLeaveGuard={registerLeaveGuard}
        />
      )
    }
    return (
      <WorkoutView
        key="create"
        mode="create"
        fit={fit}
        raceRate={raceRate}
        pm5={pm5}
        concept2={concept2}
        initialName={view.name}
        initialIntervals={view.intervals}
        onSave={handleBuilderSave}
        onClose={() => setView(null)}
        registerLeaveGuard={registerLeaveGuard}
      />
    )
  }

  return (
    <div className="app">
      <header className="app-header">
        <h1>Ergometry</h1>
        <p>Target splits for any erg workout.</p>
      </header>

      {route === 'nerd' ? (
        <NerdGuide onClose={() => { history.back() }} />
      ) : view ? renderView() : (<>
      <details
        className="how-it-works"
        open={helpOpen}
        onToggle={(e) => setHelpOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        <summary>How it works</summary>
        <ol>
          <li>
            <strong>Profile</strong>: enter your 2K (or a longer test such as a 6K) and pick a tier. That sets your two thresholds (LT1 and LT2) and your five training zones: UT2, UT1, AT, TR and AN. Have both a 2K and a recent all-out 6K? Choose <em>From my tests</em> and the app fits your own fade from 2K to 6K instead of an average rower's.
          </li>
          <li>
            <strong>Workouts</strong>: start from the workouts provided or build your own. Give each interval a zone, drag the pace bar to an exact split, or choose <em>Best effort</em> and the app finds the fastest splits you can hold across the whole session.
          </li>
          <li>
            <strong>Row it</strong>: connect a Concept2 PM5 over Bluetooth to load the workout onto the erg and row to a full-screen target. The target changes colour as you go from on pace to too fast, and long steady rows warn you if your heart rate drifts up. Afterwards, upload the row to your Concept2 Logbook.
          </li>
          <li>
            <strong>Plan</strong>: follow your coach's Google Sheet, import a plan from a spreadsheet or build one here, and see it as a calendar with your own target splits for every erg session.
          </li>
          {SHOW_SQUAD && <li>
            <strong>Squad</strong>: for coaches. Enter your rowers' 2K times to get everyone's target splits for one workout on a single sheet.
          </li>}
        </ol>
        <p className="hint">
          Targets are estimates from a critical-power model fitted to your profile. They are worked out from watts alone, and assume you row at the stroke rate and technique that suit you. Your data stays in this browser.
        </p>
        <StrokeTradeoffs
          p2kWatts={fit?.p2kWatts}
          peakWatts={fit ? fit.cpWatts + fit.wPrimeMortonJoules / fit.kSeconds : undefined}
          raceRate={parseRaceRate(raceRateInput)}
          onScience={() => navigate('nerd')}
        />
        <Glossary />
        <p className="hint">
          <button
            type="button"
            className="link-button nerd-link"
            onClick={() => navigate('nerd')}
          >
            The science →
          </button>
          <span className="nerd-link-hint"> the model, the maths and the references.</span>
        </p>
      </details>


      <nav className="tab-bar" role="tablist">
        <button
          role="tab"
          aria-selected={activeTab === 'profile'}
          className={`tab-btn${activeTab === 'profile' ? ' active' : ''}`}
          onClick={() => navigate('profile')}
        >
          Profile
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'workouts'}
          className={`tab-btn${activeTab === 'workouts' ? ' active' : ''}`}
          onClick={() => navigate('workouts')}
        >
          Workouts
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'plan'}
          className={`tab-btn${activeTab === 'plan' ? ' active' : ''}`}
          onClick={() => navigate('plan')}
        >
          Plan
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'review'}
          className={`tab-btn${activeTab === 'review' ? ' active' : ''}`}
          onClick={() => navigate('review')}
        >
          Review
        </button>
        {SHOW_SQUAD && <button
          role="tab"
          aria-selected={activeTab === 'squad'}
          className={`tab-btn${activeTab === 'squad' ? ' active' : ''}`}
          onClick={() => navigate('squad')}
        >
          Squad
        </button>}
      </nav>

      {activeTab === 'profile' && (
        <section className="panel">
          <h2>Your profile</h2>
          <p className="panel-intro">
            Your test and tier anchor every prediction on the other tabs. The tier sets how much your pace fades on longer pieces — if you have both a 2K and a 6K, <em>From my tests</em> measures that fade instead of assuming it.
          </p>
          {/* "From my tests" keeps its 2K with its other tests, below the tiers. */}
          {!isCustom && <div className="twok-inputs has-distance">
              <label className="field">
                <span>Test</span>
                <select
                  value={testMeters}
                  onChange={(e) => onTestMetersChange(Number(e.target.value))}
                >
                  {TEST_DISTANCES.map((m) => (
                    <option key={m} value={m}>{testLabel(m)}</option>
                  ))}
                </select>
              </label>
            {usesTest ? (
              <>
                <label className="field">
                  <span>{testLabel(testMeters)} time</span>
                  <input
                    type="text"
                    value={testInput}
                    onChange={(e) => onTestChange(e.target.value)}
                    placeholder="m:ss"
                  />
                </label>
                <label className="field">
                  <span>{testLabel(testMeters)} split /500m</span>
                  <input
                    type="text"
                    value={testSplitInput}
                    onChange={(e) => onTestSplitChange(e.target.value)}
                    placeholder="m:ss.t"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  <span>2K time</span>
                  <input
                    type="text"
                    value={twoKInput}
                    onChange={(e) => onTwoKChange(e.target.value)}
                    placeholder="m:ss"
                  />
                </label>
                <label className="field">
                  <span>2K split /500m</span>
                  <input
                    type="text"
                    value={splitInput}
                    onChange={(e) => onSplitChange(e.target.value)}
                    placeholder="m:ss.t"
                  />
                </label>
              </>
            )}
          </div>}
          {usesTest && profile && (
            <p className="hint">
              Equivalent 2K: <strong>{formatTime(twoKSeconds)}</strong> ({formatSplit(twoKSeconds / 4)} /500m),
              estimated from your {testLabel(testMeters)} and the {TIER_DEFS[tier as NamedTier].label} tier's
              fade. The tier now decides your 2K and sprint end instead of your long pieces, so
              threshold and steady-state paces are pinned more tightly than from a 2K alone. With
              both a 2K and a 6K, <em>From my tests</em> fits the fade itself.
            </p>
          )}

          <fieldset className="tier-group">
            <legend>Tier</legend>
            <p className="hint">
              Your 2K time sets how fast you are. The tier sets how aerobic that 2K is: a more
              aerobic tier means a faster sustainable pace.
            </p>
            {ALL_TIERS.map((t) => (
              <label key={t} className={`tier-option ${tier === t ? 'selected' : ''}`}>
                <input
                  type="radio"
                  name="tier"
                  value={t}
                  checked={tier === t}
                  onChange={() => onTierChange(t)}
                />
                <span className="tier-label">
                  {t === 'custom' ? 'From my tests' : TIER_DEFS[t].label}
                </span>
                {t !== 'custom' && <span className="tier-desc">{TIER_DEFS[t].description}</span>}
                {t === 'custom' && (
                  <span className="tier-desc">
                    The most accurate option when you have the numbers: a
                    2K with a recent, all-out 6K measures your own fade
                    (a paced or soft 6K hurts more than it helps), and a
                    peak-power test measures your sprint end. Anything you
                    leave blank is estimated from a tier.
                  </span>
                )}
              </label>
            ))}
          </fieldset>

          {tier === 'custom' && (
            <div className="custom-controls">
              <div className="scores-inputs">
                <div className="twok-inputs">
                  <label className="field">
                      <span>2K time</span>
                      <input
                      type="text"
                      value={twoKInput}
                      onChange={(e) => onTwoKChange(e.target.value)}
                      placeholder="m:ss"
                    />
                  </label>
                  <label className="field">
                      <span>2K split /500m</span>
                      <input
                      type="text"
                      value={splitInput}
                      onChange={(e) => onSplitChange(e.target.value)}
                      placeholder="m:ss.t"
                    />
                  </label>
                </div>
                <div className="twok-inputs">
                  <label className="field">
                    <span>6K time (optional)</span>
                    <input
                      type="text"
                      value={sixKInput}
                      onChange={(e) => onSixKChange(e.target.value)}
                      placeholder={isFinite(estimated6K) ? `est. ${formatTime(estimated6K)}` : 'm:ss'}
                    />
                  </label>
                  <label className="field">
                    <span>6K split /500m</span>
                    <input
                      type="text"
                      value={sixKSplitInput}
                      onChange={(e) => onSixKSplitChange(e.target.value)}
                      placeholder={isFinite(estimated6K) ? `est. ${formatSplit(estimated6K / 12)}` : 'm:ss.t'}
                    />
                  </label>
                </div>
                {sixKInvalid ? (
                  <p className="error">
                    6K split must be slower than your 2K split (6K time &gt;{' '}
                    {formatTime(3 * twoKSeconds)}).
                  </p>
                ) : sixKValid && fit ? (
                  <p className="hint">
                    CP/W′ is fit from your (2K, 6K) pair: critical power is{' '}
                    {((100 * fit.cpWatts) / fit.p2kWatts).toFixed(0)}% of your 2K power, closest to
                    the <strong>{TIER_DEFS[fit.estimateTier].label}</strong> tier (
                    {(100 * TIER_DEFS[fit.estimateTier].cpRatio).toFixed(0)}%). Anything left blank
                    below is estimated from that tier.
                  </p>
                ) : (
                  <p className="hint">
                    Blank: your 2K-to-6K fade is estimated from the tier chosen below. Add a 6K
                    to measure it, and the tier is then worked out from your two tests.
                  </p>
                )}
              </div>

              {!sixKValid && (
                <label className="field estimate-tier">
                  <span>Estimate blank fields as</span>
                  <select
                    value={estimateTier}
                    onChange={(e) => setEstimateTier(e.target.value as PresetTier)}
                  >
                    {NAMED_TIERS.map((t) => (
                      <option key={t} value={t}>{TIER_DEFS[t].label}</option>
                    ))}
                  </select>
                </label>
              )}

              <label className="field">
                <span>Peak stroke power (W, optional)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={customPeakPowerInput}
                  onChange={(e) => setCustomPeakPowerInput(e.target.value)}
                  placeholder={isFinite(estimatedPeakWatts) ? `est. ${estimatedPeakWatts.toFixed(0)}` : 'watts'}
                />
                {customPeakPowerInvalid ? (
                  <span className="error">
                    Peak power must exceed your 2K power (
                    {isFinite(p2kForValidation) ? `${p2kForValidation.toFixed(0)} W` : '—'}
                    ) and be under 3000 W.
                  </span>
                ) : (
                  <span className="hint">
                    Highest single-stroke watts from a 5-stroke max effort
                    (3-5 warmup strokes to spin the flywheel, then 5 all-out;
                    read the largest PM5 Watts number). Anchors the Morton
                    ceiling P<sub>peak</sub> at your measured value.
                    {fit && !customPeakPowerValid && (
                      <>
                        {' '}Blank: estimated as {TIER_DEFS[fit.estimateTier].peakRatio} × your 2K
                        power ({(TIER_DEFS[fit.estimateTier].peakRatio * fit.p2kWatts).toFixed(0)} W),
                        the {TIER_DEFS[fit.estimateTier].label} tier's figure.
                      </>
                    )}{' '}
                    Only affects short reps (~&lt;30 s); long pieces unchanged.
                  </span>
                )}
              </label>

              <label className="field">
                <span>
                  W′ recovery speed: <code>{recoveryAlphaShown.toFixed(2)}</code>
                  {customRecoveryAlpha === null ? (
                    fit && <> (estimated: the {TIER_DEFS[fit.estimateTier].label} tier's value)</>
                  ) : (
                    <>
                      {' '}(set by you){' '}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={(e) => {
                          e.preventDefault()
                          setCustomRecoveryAlpha(null)
                        }}
                      >
                        Use the estimate
                      </button>
                    </>
                  )}
                </span>
                <div className="slider-with-marks">
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={recoveryAlphaShown}
                    onChange={(e) => setCustomRecoveryAlpha(Number(e.target.value))}
                  />
                  <div className="slider-marks" aria-hidden="true">
                    {[
                      { v: 0, label: 'Skiba' },
                      { v: 1, label: 'Bartram' },
                    ].map(({ v, label }) => (
                      <div
                        key={label}
                        className="slider-mark"
                        style={{
                          left: `${v * 100}%`,
                          // Edge marks: anchor label to the container edge so
                          // the text doesn't spill outside the slider.
                          transform: v === 0 ? 'translateX(0)' : v === 1 ? 'translateX(-100%)' : undefined,
                          alignItems: v === 0 ? 'flex-start' : v === 1 ? 'flex-end' : undefined,
                        }}
                      >
                        <span className="mark-tick" />
                        <span className="mark-label">
                          {label}
                          <br />
                          <code>{v.toFixed(2)}</code>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <span className="hint">
                  No single test measures this, so it stays an estimate until you move it.
                  Controls how fast W′ refills during rests. Left (Skiba) fits a
                  mixed-fitness cohort; right (Bartram) fits elite athletes and
                  recovers ~5× faster. Only the endpoints are anchored to
                  published data — slide between to tune to your own
                  observations (e.g., what α makes 40/20×20 land at your 2K
                  pace?). Doesn't affect long continuous pieces like 2K or 6K.
                </span>
              </label>
            </div>
          )}

          <div className="rate-hints">
            <label className="field">
              <span>2K race stroke rate (optional)</span>
              <input
                type="text"
                inputMode="decimal"
                value={raceRateInput}
                onChange={(e) => setRaceRateInput(e.target.value)}
                placeholder={String(DEFAULT_RACE_RATE)}
              />
              {raceRateInvalid ? (
                <span className="error">
                  Enter your average rate over a 2K, between {RACE_RATE_MIN} and {RACE_RATE_MAX} strokes per minute.
                </span>
              ) : (
                <span className="hint">
                  Your average strokes per minute in a 2K. No target depends on it: every split assumes your own
                  choice of rate, drive length and drag factor. It is used for two things. When a workout sets a
                  stroke rate, the work each stroke must do is compared with your 2K race stroke, and the interval is
                  marked as a heavy stroke above 120% of it. It is also where the rate slider in the relationship section
                  (inside "How it works") starts. Leave blank to use {DEFAULT_RACE_RATE}.
                </span>
              )}
            </label>
          </div>

          {!profile && (
            <p className="error">
              {usesTest
                ? `Enter a plausible ${testLabel(testMeters)} time (one that matches a 2K of 5:00–15:00).`
                : 'Enter a plausible 2K time (5:00–15:00).'}
            </p>
          )}
          {fit && <TierInsight fit={fit} />}
          {fit && <TestPredictions fit={fit} />}
          {fit && (
            <ZoneSettings
              fit={fit}
              config={zoneConfig}
              zones={zones}
              thresholdIsFitted={profile?.sixKSeconds !== undefined}
              onChange={setZones}
            />
          )}

          <BlockTargets targets={blockTargets} onChange={setBlockTargets} />

          <Concept2Link concept2={concept2} />

          <label className="field estimate-tier">
            <span>Appearance</span>
            <select
              value={theme}
              onChange={(e) => {
                const next = e.target.value as Theme
                setTheme(next)
                saveTheme(next)
              }}
            >
              <option value="system">Match this device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
            <span className="hint">Saved on this device only.</span>
          </label>

          <button className="share-button" type="button" onClick={handleProfileShare}>
            {profileShareStatus === 'copied' ? 'link copied ✓' : profileShareStatus === 'error' ? 'copy failed' : 'Share profile'}
          </button>
        </section>
      )}

      {activeTab === 'workouts' && (
        <section className="panel">
          <h2>Target splits</h2>
          <p className="panel-intro">
            The splits to aim for in each of your workouts. Tap <em>+ Add workout</em> to build your own, or tap a card to open it.
          </p>
          <WorkoutList
            fit={fit}
            savedWorkouts={savedWorkouts}
            shareStatuses={shareStatuses}
            onAddWorkout={handleAddWorkout}
            onOpenSavedWorkout={handleOpenSavedWorkout}
            onShareWorkout={handleShareWorkout}
            onReorderWorkouts={handleReorderWorkouts}
            onMoveWorkoutToEdge={handleMoveWorkoutToEdge}
          />
        </section>
      )}
      {activeTab === 'plan' && (
        <section className="panel">
          <h2>Training plan</h2>
          <p className="panel-intro">
            Your coach's plan as a calendar, with your own target splits for each erg session. Tap a session to open it and load it onto the erg.
          </p>
          <TrainingPlanView
            fit={fit}
            planText={planText}
            onPlanTextChange={setPlanText}
            sheet={planSheet}
            library={planLibrary}
            targets={phaseTargets}
            testProfile={{
              fromTests: isCustom,
              tierLabel: TIER_DEFS[isCustom ? estimateTier : (tier as NamedTier)].label,
              twoKSeconds,
              apply: applyTestResult,
            }}
            logbookConnected={concept2.status === 'connected'}
            onOpenSession={handleOpenPlanSession}
          />
        </section>
      )}
      {activeTab === 'review' && (
        <section className="panel">
          <h2>Training review</h2>
          <p className="panel-intro">
            Your training in the Concept2 Logbook, set against the zones of your current profile. It starts with the last four weeks.
          </p>
          <TrainingReview fit={fit} concept2={concept2} targets={phaseTargets} />
        </section>
      )}
      {SHOW_SQUAD && activeTab === 'squad' && (
        <section className="panel">
          <h2>Squad sheet</h2>
          <SquadSheet
            rowers={roster}
            defaultTier={rosterDefaultTier}
            zones={squadZones}
            workoutId={squadWorkoutId}
            savedWorkouts={savedWorkouts}
            onRowersChange={setRoster}
            onDefaultTierChange={setRosterDefaultTier}
            onWorkoutIdChange={setSquadWorkoutId}
          />
        </section>
      )}
      </>)}

      <footer className="app-footer">
        <p>Targets are estimates. Your own pace is the ground truth.</p>
        <p className="footer-links">
          <a
            href="https://github.com/alanwillemsen/ergometry"
            target="_blank"
            rel="noopener noreferrer"
          >
            Source on GitHub
          </a>
        </p>
      </footer>
    </div>
  )
}

export default App
