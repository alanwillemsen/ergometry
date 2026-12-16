# Ergometry

A small web app that predicts the average split you can hold for any Concept2 erg workout — presets or your own — from a single 2K time, using a Critical Power + W′ model with a Morton sprint ceiling and the Skiba/Bartram W′bal fatigue simulator. Optionally connect a PM5 over Bluetooth to row the workout live and upload the result to your Concept2 Logbook.

Source: <https://github.com/alanwillemsen/ergometry>

## Why this exists

The reference pace chart (`Copy of Key Workout Chart.xlsx`) uses fixed multipliers on the 2K split for each workout. That works "okay" for time-based pieces at one implicit fitness profile but has two flaws:

1. It doesn't account for **tier** — the same 2K time at a very aerobic athlete vs. a sprint-biased athlete implies different sustainable power at longer durations.
2. For **distance-based** pieces, the rep duration itself depends on the athlete's pace, which the CP/W′ model captures naturally via a cubic in split.

A surprise from the math: with a fixed CP / P<sub>2K</sub> ratio, the fractional gap between 1K and 2K pace is actually *scale-invariant* in 2K time. So the distance-piece "flaw" is smaller than it first appears. The real issue is tier-agnosticism, which affects all workouts.

## Features

- **Profile** — enter a 2K (or a 2K/6K pair) and pick a tier; everything else is derived.
- **Workouts** — target splits for your own drag-to-reorder list of workouts, filterable by training zone. New users start with seven: one per zone and two tests. The builder sets each interval by zone, by dragging a pace bar, or as Best effort.
- **Share links** — profiles and workouts encode into the URL (base64url hash); tabs and the explainer route to real paths (`/profile`, `/workouts`, `/science`) so any view is copy-pasteable.
- **The science** — a paper-style write-up of the math and physiology behind the model.
- **PM5 live mode** — connect a Concept2 PM5 over Web Bluetooth, program the workout onto the erg via CSAFE, and watch a full-screen live display (split, pace, interval-of-N, HR) while you row.
- **Concept2 Logbook** — authorize once via OAuth, then upload finished workouts (with stroke- and split-level detail) straight to your logbook.
- **Local-first** — all profile and workout data lives in `localStorage`; nothing is sent anywhere except a Logbook upload you explicitly trigger.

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

For a given workout, the app bisects over work-pace to find the highest constant power at which W′ stays ≥ a small safety floor through the last rep. Distance-based reps have their duration derived from that pace each iteration, so the distance-vs-duration interaction is baked in. Each interval's power is capped by its own **Morton ceiling** — for short reps this rises toward P<sub>peak</sub>, for long reps it merges with the CP+W′/t curve (so 2K+ predictions are unchanged). Per-interval W′ "locks" partition the workout into sub-problems solved in sequence.

### Tier → CP / P<sub>2K</sub> ratio

| Tier | CP/P<sub>2K</sub> | P<sub>peak</sub>/P<sub>2K</sub> | Recovery α | Character |
|---|---|---|---|---|
| World-class | 0.75 | 2.5 | 1 (Bartram) | Elite; least-squares fit of CP+W′/t to Jensen's 2K/6K/60′ anchors (100% / 85% / 76% of P₂K) |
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
npm test       # vitest unit tests (power↔split, CP/W′ fit, Morton, W'bal, predictWorkout, card grouping)
npm run lint   # eslint
npm run build  # type-check + static output in dist/
```

### Concept2 integration (optional)

The PM5 live display works with no setup over Web Bluetooth (Chrome/Edge on desktop and Android). **On iPhone/iPad, Safari has no Web Bluetooth at all**, so the PM5 can't be reached there — install [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055), a free WebKit browser that adds the API, and open the app in it. The PM5 tab detects iOS-without-Web-Bluetooth and links you to Bluefy instead of showing a Connect button that can't work. (Relatedly, iPhone WebKit has no Fullscreen API, so the live display's "⛶ Fullscreen" button is hidden there.) Logbook upload needs OAuth credentials — copy `.env.example` to `.env.local` and fill in a Concept2 developer app's client ID/secret:

```
VITE_CONCEPT2_CLIENT_ID=…
VITE_CONCEPT2_CLIENT_SECRET=…
```

The redirect URI is derived at runtime from `window.location.origin + /auth/concept2/callback`; register every origin you use (localhost, LAN IP, tunnel) in the Concept2 app's redirect-URI list. With the vars unset, the rest of the app works and the Logbook affordance shows an "unconfigured" hint. Append `?mockpm5=1` to drive a synthetic PM5 for local UI work without hardware.

## File map

```
src/
├── model/
│   ├── pacing.ts         power↔split, tier→CP/W′, Morton ceiling, least-squares fit, Newton solvers
│   ├── wprime.ts         Skiba/Bartram W'bal simulator, CP decay, bisection predictWorkout
│   ├── workouts.ts       Rep / interval / Workout / WorkoutPrediction types
│   ├── tiers.ts          Tier defs: CP ratio, peak ratio, recovery α
│   ├── presets.ts        Preset workout catalog, grouped
│   └── cardGrouping.ts   Groups preset cards for display
├── components/
│   ├── TierInsight.tsx   CP, W′, sustainable split, implied 6K / 60′
│   ├── WorkoutList.tsx   Preset groups + saved workouts (dnd-kit reorder)
│   ├── WorkoutCard.tsx
│   ├── WorkoutView.tsx   Workout detail: builder + predicted splits + live mode
│   ├── WorkoutBuilder.tsx Custom workout editor (controlled)
│   ├── PM5Controls.tsx   Connect / program the PM5
│   ├── RowingDisplay.tsx Full-screen live telemetry while rowing
│   ├── Concept2Link.tsx  Connect / disconnect the Logbook
│   ├── Concept2Callback.tsx OAuth redirect handler
│   └── NerdGuide.tsx     Paper-style model explainer
├── lib/
│   ├── time.ts           parse/format m:ss.t
│   ├── storage.ts        localStorage (v5)
│   ├── urlState.ts       base64url URL hash encode/decode (share links)
│   ├── pm5.ts            PM5 Web Bluetooth: CSAFE control + telemetry stream
│   ├── pm5State.ts       usePM5 hook
│   ├── mockPM5.ts        synthetic PM5 for dev (?mockpm5=1)
│   ├── concept2State.ts  useConcept2 hook (OAuth + upload)
│   └── concept2/         Logbook OAuth client, tokens, upload payload, config
├── App.tsx
├── main.tsx
└── index.css             CSS variables, light/dark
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

- **Rest intensity.** Fixed at 100 W in the simulator (light paddle). Users who fully stop recover slightly faster; users who row @ 2:30 pace recover slightly less. Not currently exposed in the UI.
- **Sub-second reps.** Tabata-style 20″/10″ uses sub-second integration steps, but the τ formula itself is coarse at those timescales.
- **Sprint extrapolation.** The Morton ceiling gives a finite, physiologically-bounded power at short durations (no blow-up), but it's an extrapolation off the 2K anchor unless you supply a measured peak in the Custom tier. This tool targets steady-state and interval workouts, not all-out single sprints.

## Calibration

Tier ratios are anchored against published coach-book targets (Jensen for world-class; Wolverine / Concept2 WOD for competitive; C2 beginner guides for recreational) and the reference xlsx's time-based multipliers. Re-run `scripts/sanity.mjs` (via `npx tsx scripts/sanity.mjs`) after changing tier ratios in `src/model/tiers.ts` to eyeball predictions across 6:00 / 7:00 / 7:30 2K × all three tiers.
</content>
</invoke>
