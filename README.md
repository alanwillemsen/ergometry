# Ergometry

A web app for writing an erg workout once and having every rower see it at their own pace. A coach or rower sets each interval by training zone; the app turns that into target splits from the rower's 2K, loads the workout onto a Concept2 PM5, and shows while they row whether they are still in the zone the workout was written for.

Live: <https://ergometry.vercel.app> · Source: <https://github.com/alanwillemsen/ergometry>

## Why this exists

Two things go wrong between a training plan and the erg.

1. **Workouts are hard to communicate.** "3 × 12′ at AT, 4′ rest" means a different split for every rower, and working it out by hand from a pace chart is slow and easy to get wrong. Here a workout is stored relative to the rower, never as fixed splits, so one share link gives each person who opens it their own targets.
2. **Rowers drift out of the intended zone.** Steady rows creep too fast and stop being steady; hard pieces start too fast and fall apart. The app gives a target split for every interval, the fastest split still inside the zone, and a live display that changes colour as the rower moves from on pace to too fast.

The splits come from a critical-power model fitted to a 2K time and a tier. The model is the means, not the point: it is there so the targets suit the rower without a lab test.

## Features

- **Profile**: enter a 2K (or a 2K and 6K) and pick a tier. That sets the two thresholds (LT1 and LT2), the five training zones, and a table of predicted results for the standard tests (2K, 5K, 6K, 10K, 30′, 60′).
- **Workouts**: a drag-to-reorder list of your own workouts, each showing its target splits and time in each zone, filterable by zone. New users start with seven: one per zone and two tests.
- **Workout editor**: set each interval by zone (UT2, UT1, AT, TR, AN), by dragging a pace bar marked with LT1, LT2 and 2K pace, or as Best effort, where the app finds the fastest splits the whole session allows. A bar on each interval shows how much of the rower's reserve above LT2 (W′) is used by its end.
- **Share links**: a workout or profile is encoded in the URL. A shared workout carries zones and relative efforts, so each rower who opens it sees their own splits.
- **PM5 live mode**: connect a Concept2 PM5 over Web Bluetooth, load the workout onto the erg, and row to a full-screen target. The target is white when slower than target, green on pace, amber near the top of the zone and red past it.
- **Heart-rate drift**: on long steady rows the display warns when heart rate has risen more than 5% above its level after a 15-minute warm-up at the same pace and is still climbing. The first 15 minutes of a session and the 5 minutes after each rest are left out, and the warning has to hold for 2 minutes before it shows. The summary afterwards rates the drift. Readings that jump 10 bpm or more within seconds (a wrist sensor losing lock) are flagged and not judged.
- **Concept2 Logbook**: authorize once via OAuth, then upload finished workouts with stroke and split detail.
- **Readable by AI assistants**: the app is drawn by JavaScript, so a fetch of its address would otherwise return an empty page. `src/model/planGuide.md` describes the app and the format of a plan it imports. The build serves it at [`/llms.txt`](https://ergometry.vercel.app/llms.txt) and writes it into `index.html`, and the Import dialog copies it as instructions to paste into a chatbot. Every example in it is read by the app's own parser in `planGuide.test.ts`.
- **Glossary and the science**: every term and abbreviation is defined in the app, and a paper-style page covers the model and its references.
- **Local-first**: profile and workouts live in `localStorage`. Nothing is sent anywhere except a Logbook upload you trigger.

## Training zones

Zones are set by power as a percentage of LT2 power, where LT2 is the model's critical power unless a lactate test is entered.

| Zone | Range | Default target |
|---|---|---|
| UT2 | below LT1 | 75% of LT2 power |
| UT1 | LT1 to 95% of LT2 power | 90% of LT2 power |
| AT | 95% to 105% of LT2 power | LT2 power |
| TR | 105% of LT2 power to 2K power | middle of the range |
| AN | 2K power and above | 2K power |

LT1 is estimated at 87% of LT2 power. The UT2 and UT1 targets are a coach's choice and can be changed in Profile, as can both thresholds from a lactate step test. The 5% band around LT2 for AT is a convention, not a measurement.

## Model

```
Concept2 power/split:    W = 2.80 / (pace_s_per_m)^3  =  350,000,000 / split_s_per_500^3
Critical Power (long):   P(t) = CP + W' / t                         interval dynamics + 6K+
Morton ceiling (short):  P(t) = CP + W'_M / (t + k)                 sprint cap, → P_peak as t→0
Fatigue (Skiba W'bal):   above CP:  dW'/dt = -(P − CP)
                         below CP:  recover toward W'_max with τ(P)
Recovery τ (α-blend):    τ = (1−α)·τ_Skiba + α·τ_Bartram
                           τ_Skiba   = 546·exp(-0.01·(CP − P)) + 316      (mixed cohort)
                           τ_Bartram = 2287.2·(CP − P)^(-0.688)           (elite, ~5× faster)
```

For a given workout, the app bisects over work-pace to find the highest constant power at which W′ stays ≥ a small safety floor through the last rep. Distance-based reps have their duration derived from that pace each iteration, so the distance-vs-duration interaction is baked in. Each interval's power is capped by its own **Morton ceiling** — for short reps this rises toward P<sub>peak</sub>, for long reps it merges with the CP+W′/t curve (so 2K+ predictions are unchanged). One physical limit is applied on top: a session's average power, rests included, cannot exceed the best continuous power for the same total time (CP + W′/T), and Best effort intervals are eased until it fits. Intervals set by zone or pinned to a split are held fixed, and the solver paces the Best effort intervals around them. A workout-level setting limits how much of W′ Best effort may use (100% by default).

### Tier → CP / P<sub>2K</sub> ratio

| Tier | CP/P<sub>2K</sub> | P<sub>peak</sub>/P<sub>2K</sub> | Recovery α | Character |
|---|---|---|---|---|
| World-class | 0.75 | 2.5 | 0.5 (halfway) | Elite; least-squares fit of CP+W′/t to Jensen's 2K/6K/60′ anchors (100% / 85% / 76% of P₂K) |
| Competitive | 0.70 | 2.3 | 0 (Skiba) | Club / collegiate / masters, ~8–11 s/500m fade to 6K |
| Recreational | 0.62 | 2.0 | 0 (Skiba) | Casual / fitness, larger fade |
| Custom | 0.70 or fit | 2.3 or measured | 0–1 slider | See below |

`CP/P_2K` anchors the long-duration end (fit to fleet 2K/6K data); `P_peak/P_2K` anchors the short-duration end (fixed from PM5 5-stroke peak-power observations, since 2K/6K alone don't constrain the sub-10s asymptote); `α` sets sub-CP recovery speed during rests. Long-piece predictions are nearly invariant to `peakRatio`, so the short-end anchor doesn't disturb the long-end CP fit.

CP is `ratio · P_2K`, and the Skiba W′ falls out exactly from `P_2K = CP + W'/t_2K`. The Morton `k` and W′_M are sized so `P(t_2K) = P_2K` and `P(0) = peakRatio · P_2K` both hold.

The Competitive ratio (0.70) is calibrated from actual (2K, 6K) pair data for a small university program (n=24, `scripts/calibrate.mjs`) — empirical median ratio was 0.70. World-class uses a higher ratio because elite rowers hold a larger fraction of 2K power at longer durations.

### Custom tier

Custom starts from Competitive-tier priors and lets you replace any of them with your own data:

- **6K time (optional)** — CP and W′ are least-squares fit on the (P, t) points for your (2K, 6K) pair instead of a population ratio. A recent, all-out 6K helps; a paced/soft 6K hurts.
- **Peak stroke power (optional)** — the highest single-stroke watts from a 5-stroke max effort. Anchors the Morton P<sub>peak</sub> to your measured value; only affects short reps (~<30 s).
- **W′ recovery α (slider)** — interpolates between Skiba (left, slow, mixed cohort) and Bartram (right, ~5× faster, elite). Only the endpoints are anchored to published data; slide between to tune so a known set (e.g. 40/20×20) lands at your real pace.

## Run

```
npm install
npm run dev    # vite at http://localhost:5173
npm test       # vitest unit tests (model, zones, drift, workout categories, card grouping)
npm run lint   # eslint
npm run build  # type-check + static output in dist/
```

### Concept2 integration (optional)

The PM5 live display works with no setup over Web Bluetooth (Chrome/Edge on desktop and Android). **On iPhone/iPad, Safari has no Web Bluetooth at all**, so the PM5 can't be reached there — install [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055), a free WebKit browser that adds the API, and open the app in it. The PM5 tab detects iOS-without-Web-Bluetooth and links you to Bluefy instead of showing a Connect button that can't work. (Relatedly, iPhone WebKit has no Fullscreen API, so the live display's "⛶ Fullscreen" button is hidden there.) Logbook upload needs OAuth credentials — copy `.env.example` to `.env.local` and fill in a Concept2 developer app's client ID/secret:

```
VITE_CONCEPT2_CLIENT_ID=…
VITE_CONCEPT2_CLIENT_SECRET=…
```

The redirect URI is derived at runtime from `window.location.origin + /auth/concept2/callback`; register every origin you use (localhost, LAN IP, tunnel) in the Concept2 app's redirect-URI list. With the vars unset, the rest of the app works and the Logbook affordance shows an "unconfigured" hint. Append `?mockpm5=1` to drive a synthetic PM5 for local UI work without hardware; `mockspeed`, `mockpace`, `mockhr` and `mockdrift` adjust how it rows. `mockcsv=<url>` replays a Concept2 Logbook stroke export instead, and `mockpause=<seconds>` freezes it at that point on the workout clock.

## File map

```
src/
├── model/
│   ├── pacing.ts         power↔split, tier→CP/W′, Morton ceiling, training zones, zone max, pace colours
│   ├── wprime.ts         Skiba/Bartram W'bal simulator, CP decay, workout solver, per-interval limits
│   ├── drift.ts          heart-rate drift: sessions, live warning, after-row rating
│   ├── workouts.ts       Rep / interval / Workout / WorkoutPrediction types
│   ├── tiers.ts          Tier defs: CP ratio, peak ratio, recovery α
│   ├── starters.ts       The seven workouts a new user starts with
│   ├── category.ts       Files a workout under a zone or Test for the list filter
│   ├── presets.ts        Standard test and interval definitions
│   ├── roster.ts         Squad roster parsing (Squad tab is currently switched off)
│   ├── planGuide.md      The app and its plan format, for AI assistants: /llms.txt and the static text in index.html
│   ├── planGuide.ts      The guide as the prompt the Import dialog copies
│   └── cardGrouping.ts   Collapses repeated intervals into "4 × …" lines on cards
├── components/
│   ├── TierInsight.tsx      CP, W′, sustainable split for the profile
│   ├── TestPredictions.tsx  Predicted results for the standard tests
│   ├── ZoneSettings.tsx     Zone targets and lactate-test thresholds
│   ├── Glossary.tsx         Terms, zones and shorthand
│   ├── WorkoutList.tsx      Saved workouts with zone filter (dnd-kit reorder)
│   ├── WorkoutCard.tsx      One workout: split, zone chips, interval lines
│   ├── WorkoutView.tsx      Workout detail: editor, PM5 tab, unsaved-changes prompt
│   ├── WorkoutBuilder.tsx   Interval editor: zone pills, compact rows, Best effort setting
│   ├── PaceBar.tsx          Draggable pace strip marked with LT1, LT2 and 2K pace
│   ├── RedlineChart.tsx     Work time in each zone and reserve used
│   ├── PM5Controls.tsx      Connect / program the PM5
│   ├── RowingDisplay.tsx    Full-screen live display while rowing
│   ├── Concept2Link.tsx     Connect / disconnect the Logbook
│   ├── Concept2Callback.tsx OAuth redirect handler
│   ├── SquadSheet.tsx       Squad target sheet (switched off)
│   └── NerdGuide.tsx        "The science": paper-style model write-up
├── lib/
│   ├── time.ts           parse/format m:ss.t
│   ├── storage.ts        localStorage (v5)
│   ├── urlState.ts       base64url URL hash encode/decode (share links)
│   ├── platform.ts       Browser and device checks (iOS, Web Bluetooth)
│   ├── pm5.ts            PM5 Web Bluetooth: CSAFE control + telemetry stream
│   ├── pm5State.ts       usePM5 hook
│   ├── mockPM5.ts        synthetic PM5 for dev (?mockpm5=1)
│   ├── pm5Clock.ts       whole-workout clock from PM5 notifications
│   ├── concept2State.ts  useConcept2 hook (OAuth + upload)
│   └── concept2/         Logbook OAuth client, tokens, upload payload, config
├── App.tsx
├── main.tsx
└── index.css             CSS variables, light/dark, zone colours
scripts/
├── sanity.mjs            Table of predicted splits across tiers/2K times
├── calibrate.mjs         Fit CP ratio from (2K, 6K) fleet data
├── compare-6k.mjs        Predicted vs. actual 6K check
└── plot-decay.mjs        Regenerate docs/decay.svg
```

## Deploy

Any static host. `npm run build` → `dist/` → drop into Cloudflare Pages, GitHub Pages, Netlify, Vercel static. No server, no secrets in the build (the Concept2 vars are baked at build time only if you set them). Because tabs route to real paths, the host must rewrite unknown paths to `index.html` (SPA fallback) — `vercel.json` does this for Vercel; configure the equivalent on other hosts.

## Long-duration decay

Pure `CP + W'/t` overstates sustainable power beyond ~20 min. A phase-local log decay corrects it:

```
CP_eff(t_phase) = CP · (1 − k · log10(t_phase / 1200))   for t_phase > 1200s
k = 0.16 · (1 − CP/P_2K)                                 (0.04 WC, 0.048 Comp, 0.061 Rec)
```

The decay is reset on any rest phase, so intervals are unchanged; it only bites long continuous efforts (30′, 60′, 10K+). Calibrated so world-class 60′ lands near Jensen's empirical 76% of P₂K (vs ~80% without the correction).

Scaling `k` with `(1 − CP/P_2K)` means less-aerobic tiers fade more on long pieces. The effect is small in absolute terms — even for Recreational, the decay adds under a second per 500m at 60 min:

![Additional seconds per 500m from the long-duration decay, across tiers (7:00 2K)](docs/decay.svg)

Regenerate with `npx tsx scripts/plot-decay.mjs` after any change to `DECAY_COEFF` or `DECAY_ONSET_S`.

## Known limits

- **Zone edges.** LT1 at 87% of LT2 power and the 5% band for AT are conventions drawn from rowing literature, not measurements of the individual. A lactate test replaces the thresholds.
- **Heart-rate drift.** The 5% warning level is a rule of thumb; it needs a heart-rate belt and a steady pace to mean anything.
- **Rest intensity.** Fixed at 100 W in the simulator (light paddle). Users who fully stop recover slightly faster; users who row @ 2:30 pace recover slightly less. Not currently exposed in the UI.
- **Sub-second reps.** Tabata-style 20″/10″ uses sub-second integration steps, but the τ formula itself is coarse at those timescales.
- **Sprint extrapolation.** The Morton ceiling gives a finite, physiologically-bounded power at short durations (no blow-up), but it's an extrapolation off the 2K anchor unless you supply a measured peak in the Custom tier. This tool targets steady-state and interval workouts, not all-out single sprints.

## Calibration

Tier ratios are anchored against published coach-book targets (Jensen for world-class; Wolverine / Concept2 WOD for competitive; C2 beginner guides for recreational) and the reference xlsx's time-based multipliers. Re-run `scripts/sanity.mjs` (via `npx tsx scripts/sanity.mjs`) after changing tier ratios in `src/model/tiers.ts` to eyeball predictions across 6:00 / 7:00 / 7:30 2K × all three tiers.
</content>
</invoke>
