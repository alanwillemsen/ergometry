import { trainingZoneFloors, type FittedProfile } from './pacing'
import type { LoggedResult } from './review'

/** A made-up month for looking at the review without a Logbook (dev only). */
export function sampleLoggedResults(fit: FittedProfile, now: Date): LoggedResult[] {
  const f = trainingZoneFloors(fit)
  const lt2 = fit.bandWatts?.AT ?? fit.cpWatts
  const easy = f.UT1 * 0.85
  const ut1 = (f.UT1 + f.AT) / 2
  const hot = f.AN * 1.04
  const tr = (f.TR + f.AN) / 2
  // [days ago, hour, machine, pieces as [seconds, watts]]
  const plan: Array<[number, number, string, Array<[number, number]>]> = [
    [27, 7, 'rower', [[3600, easy]]],
    [26, 7, 'rower', [[900, easy], [1500, lt2], [300, easy]]],
    [25, 17, 'bike', [[2700, 180]]],
    [24, 7, 'rower', [[2400, easy], [1200, ut1]]],
    [22, 9, 'rower', [[900, easy], [840, hot], [600, easy]]],
    [20, 7, 'rower', [[4200, easy]]],
    [19, 7, 'rower', [[900, easy], [1200, tr], [300, easy]]],
    [18, 7, 'rower', [[900, easy], [1800, lt2]]],
    [17, 7, 'rower', [[3000, easy], [600, ut1]]],
    [15, 9, 'rower', [[5400, easy]]],
    [13, 7, 'rower', [[900, easy], [1440, lt2]]],
    [12, 7, 'rower', [[3600, easy]]],
    [11, 7, 'rower', [[900, easy], [960, hot]]],
    [10, 7, 'rower', [[900, easy], [1200, lt2]]],
    [9, 7, 'rower', [[720, easy], [420, hot]]],
    [8, 9, 'rower', [[900, easy], [1500, tr]]],
    [6, 7, 'rower', [[3600, easy]]],
    [5, 7, 'rower', [[2700, easy], [900, ut1]]],
    [3, 7, 'rower', [[900, easy], [1800, lt2]]],
    [3, 18, 'skierg', [[1800, 150]]],
    [1, 9, 'rower', [[4800, easy]]],
  ]
  return plan.map(([daysAgo, hour, machine, pieces], id) => {
    const seconds = pieces.reduce((sum, p) => sum + p[0], 0)
    return {
      id,
      date: new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour),
      machine,
      seconds,
      meters: Math.round(seconds * 4.2),
      samples: machine === 'rower' ? pieces.map(([s, watts]) => ({ seconds: s, watts })) : null,
      detail: id % 4 === 0 ? 'pieces' : 'strokes',
      ...(machine === 'rower'
        ? { strokeRate: pieces.length > 1 ? 24 : 19, dragFactor: pieces.length > 1 ? 125 : 105 }
        : {}),
    }
  })
}
