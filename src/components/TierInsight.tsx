import { useMemo } from 'react'
import type { FittedProfile } from '../model/pacing'
import {
  powerFromSplit, splitFromPower, impliedDistanceTime, mortonPowerAtDuration,
} from '../model/pacing'
import { formatSplit } from '../lib/time'
import { RaceCourse, RaceFinish } from './RaceFinish'

// How much slower than 2K pace the held-back example rows to 1750 m.
const HOLD_BACK_SECONDS = 2

export function TierInsight({ fit }: { fit: FittedProfile }) {
  const insight = useMemo(() => {
    const sustainableSplit = splitFromPower(fit.cpWatts)
    // The reserve in rowing terms: the share of it one 500 m uses at a given
    // split, (P − CP) × split ÷ W'. At 2K pace four of those empty it.
    const shareOfReserve = (split: number) =>
      Math.round((100 * (powerFromSplit(split) - fit.cpWatts) * split) / fit.wPrimeJoules)
    const twoKSplit = splitFromPower(fit.p2kWatts)
    // Going out too fast: the split that empties the reserve at 1500 m, after
    // which the last 500 m can be no faster than sustainable pace.
    const fastSplit = impliedDistanceTime(fit.cpWatts, fit.wPrimeJoules, 1500) / 3
    const drain = {
      twoKSplit,
      twoKShare: shareOfReserve(twoKSplit),
      fastSplit,
      fasterBy: twoKSplit - fastSplit,
      lostSeconds: 3 * fastSplit + sustainableSplit - 4 * twoKSplit,
      // Where the faded boat is when the even-paced one finishes: it is
      // moving at sustainable pace by then.
      lostMeters: ((3 * fastSplit + sustainableSplit - 4 * twoKSplit) * 500) / sustainableSplit,
    }
    // Holding back: 2 seconds per 500 m slower than 2K pace to 1750 m, then
    // the split over the last 250 m that spends what is left of the reserve.
    // The sprint cannot exceed the short-effort ceiling; if that binds, some
    // reserve is left at the line.
    const slowSplit = twoKSplit + HOLD_BACK_SECONDS
    const left = fit.wPrimeJoules - (powerFromSplit(slowSplit) - fit.cpWatts) * 3.5 * slowSplit
    // Reserve spent, and the ceiling's headroom, over a 250 m sprint at `split`.
    const spent = (split: number) => (powerFromSplit(split) - fit.cpWatts) * (split / 2)
    const headroom = (split: number) =>
      mortonPowerAtDuration(fit.cpWatts, fit.wPrimeMortonJoules, fit.kSeconds, split / 2) -
      powerFromSplit(split)
    // Both fall as the split slows, so bisect for the fastest allowed split.
    let lo = 60, hi = sustainableSplit
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2
      if (spent(mid) > left || headroom(mid) < 0) lo = mid
      else hi = mid
    }
    const sprintSplit = hi
    const sprintLost = 3.5 * slowSplit + 0.5 * sprintSplit - 4 * twoKSplit
    const sprint = {
      slowSplit,
      sprintSplit,
      lostSeconds: sprintLost,
      lostMeters: (sprintLost * 500) / sprintSplit,
      unusedShare: Math.round((100 * (left - spent(sprintSplit))) / fit.wPrimeJoules),
    }
    return { sustainableSplit, drain, sprint }
  }, [fit])

  return (
    <div className="insight-wrap">
      <div className="insight">
          <div className="insight-row">
            <span className="insight-label">Sustainable pace</span>
            <code>{formatSplit(insight.sustainableSplit)} /500m</code>
            <span className="insight-note">
              The fastest split at which your body can still settle into a steady state
              (<code>Critical Power</code> = {fit.cpWatts.toFixed(0)} W). Hard all the same: most
              people last about 20 to 40 minutes at it. Rowing any faster uses up W′, your finite (mostly anaerobic) work capacity.
            </span>
          </div>
          <div className="insight-row">
            <span className="insight-label">W′</span>
            <code>{(fit.wPrimeJoules / 1000).toFixed(1)} kJ</code>
            <span className="insight-note">
              Said “W prime”: the energy you have for going above sustainable pace.
              At your 2K pace of {formatSplit(insight.drain.twoKSplit)}, each 500 m uses about{' '}
              {insight.drain.twoKShare}% of W′, so it drains steadily through the race
              and is empty at the finish. Go out at {formatSplit(insight.drain.fastSplit)} instead, only{' '}
              {insight.drain.fasterBy.toFixed(1)} seconds per 500 m faster, and W′ is
              empty at 1500 m. From there you can hold no better than sustainable pace, so the
              last 500 m drops to {formatSplit(insight.sustainableSplit)} or slower and the 2K
              ends up at least {insight.drain.lostSeconds.toFixed(1)} seconds slower than the
              even-paced one. Hold back at {formatSplit(insight.sprint.slowSplit)} instead,{' '}
              {HOLD_BACK_SECONDS} seconds per 500 m slower, and sprint the last 250 m: the sprint
              can be {formatSplit(insight.sprint.sprintSplit)}
              {insight.sprint.unusedShare > 0
                ? `, which still leaves about ${insight.sprint.unusedShare}% of W′ unused`
                : ', which empties W′ at the finish'}
              , and the 2K is {insight.sprint.lostSeconds.toFixed(1)} seconds slower than the
              even-paced one.
            </span>
          </div>
          <RaceCourse
            plans={[
              {
                label: 'Even pace',
                stretches: [{ toMeters: 2000, split: formatSplit(insight.drain.twoKSplit) }],
                emptyAtMeters: 2000,
              },
              {
                label: 'Late sprint',
                stretches: [
                  { toMeters: 1750, split: formatSplit(insight.sprint.slowSplit) },
                  { toMeters: 2000, split: formatSplit(insight.sprint.sprintSplit) },
                ],
                emptyAtMeters: 2000,
                note: insight.sprint.unusedShare > 0
                  ? `${insight.sprint.unusedShare}% of W′ unused`
                  : undefined,
              },
              {
                label: 'Out too fast',
                stretches: [
                  { toMeters: 1500, split: formatSplit(insight.drain.fastSplit) },
                  { toMeters: 2000, split: formatSplit(insight.sustainableSplit), faded: true },
                ],
                emptyAtMeters: 1500,
              },
            ]}
          />
          <RaceFinish
            boats={[
              { label: 'Even pace', gapMeters: 0 },
              { label: 'Late sprint', gapMeters: insight.sprint.lostMeters },
              { label: 'Out too fast', gapMeters: insight.drain.lostMeters },
            ]}
          />
          <p className="insight-why">
          Why even pace wins: the power needed rises with the cube of boat or flywheel speed, so
          the fast stretch of a race costs more W′ than the slow stretch saves. A sprint finish
          is still right when you reach the last 250 m with W′ in hand. It just means the
          earlier pace could have been a little faster.
        </p>
        <p className="insight-source">
            {fit.source === 'tier'
              ? 'Derived from your 2K time and chosen tier.'
              : fit.source === 'tier+refinement'
                ? 'Fit from your 2K and 6K times.'
                : 'Using your own test numbers, with the rest estimated from a tier.'}{' '}
            Predictions use a Critical-Power model with the Skiba integral W′bal
            simulator for interval fatigue, a Morton 3-parameter ceiling on short
            reps (asymptotes to peak power at ~10s rather than flat-topping),
            and a small long-duration decay above 20 minutes.
          </p>
      </div>
    </div>
  )
}
