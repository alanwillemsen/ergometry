import {
  DEFAULT_ZONE_CONFIG,
  LT1_SHARE_OF_AT,
  lactateError,
  resolveZones,
  splitFromPower,
  zoneConfigError,
  type FittedProfile,
  type ZoneConfig,
} from '../model/pacing'
import { formatSplit } from '../lib/time'
import { Term } from './Term'

// What the Profile tab stores: the two UT percentages plus lactate-test
// splits exactly as typed (empty = not tested).
export interface ZoneInputs {
  ut2Pct: number
  ut1Pct: number
  lt1Split: string
  lt2Split: string
}

export interface ZoneSettingsProps {
  fit: FittedProfile
  // `zones` with the typed splits already converted to watts.
  config: ZoneConfig
  zones: ZoneInputs
  // True when threshold was fit from a 2K + 6K pair rather than a tier average.
  thresholdIsFitted: boolean
  onChange: (zones: ZoneInputs) => void
}

// Individual CP/P_2K varies by about ±0.05 around the tier average (see the
// guide's Limitations), which is the honest width of a tier-based threshold.
const TIER_RATIO_SPREAD = 0.05

export function ZoneSettings({ fit, config, zones, thresholdIsFitted, onChange }: ZoneSettingsProps) {
  const r = resolveZones(fit, config)
  const pctError = zoneConfigError(config)
  const lacError = lactateError(config, fit.p2kWatts)
  const split = (watts: number) => formatSplit(splitFromPower(watts))
  const pctDefault =
    zones.ut2Pct === DEFAULT_ZONE_CONFIG.ut2Pct && zones.ut1Pct === DEFAULT_ZONE_CONFIG.ut1Pct
  const hasLactate = zones.lt1Split !== '' || zones.lt2Split !== ''
  const isDefault = pctDefault && !hasLactate

  const ratio = fit.cpWatts / fit.p2kWatts
  const atRange =
    r.atSource === 'model' && !thresholdIsFitted
      ? `${split(fit.p2kWatts * (ratio + TIER_RATIO_SPREAD))} to ${split(fit.p2kWatts * (ratio - TIER_RATIO_SPREAD))}`
      : null
  const atBasis =
    r.atSource === 'lactate'
      ? 'from your lactate test'
      : thresholdIsFitted
        ? 'fitted from your 2K and 6K'
        : 'estimated from your 2K and tier'

  // UT1 below the first threshold is really UT2; UT2 above it is really UT1.
  const ut1BelowBoundary = !pctError && r.ut1Watts < r.lt1Watts
  const ut2AboveBoundary = !pctError && r.ut2Watts > r.lt1Watts
  const boundaryName = r.lt1Source === 'lactate' ? 'your measured LT1' : 'the LT1 guide'

  const pctInput = (key: 'ut2Pct' | 'ut1Pct', label: string) => (
    <input
      type="number"
      min={30}
      max={99}
      step={1}
      value={Number.isFinite(zones[key]) ? zones[key] : ''}
      aria-label={label}
      onChange={(e) => onChange({ ...zones, [key]: e.target.value === '' ? NaN : Number(e.target.value) })}
    />
  )

  return (
    <div className="zone-settings">
      <p className="hint">
        Two real boundaries divide training intensity. <strong>LT2</strong>, the second lactate
        threshold (also called AT), is the hardest pace you can hold in a steady state.{' '}
        <strong>LT1</strong>, the first lactate threshold, lower down, is where lactate starts to
        rise above resting level. UT2 is anywhere below LT1 and UT1 is anywhere between the two,
        so the exact UT2 and UT1 targets are a coach's choice, set here as a percent of LT2
        power (watts, not split). Each zone's <strong>max</strong> is the fastest split still
        inside it.
      </p>
      <table className="zone-table zone-levels">
        <thead>
          <tr>
            <th scope="col">Level</th>
            <th scope="col">% of LT2 power</th>
            <th scope="col">Your split</th>
            <th scope="col">Basis</th>
          </tr>
        </thead>
        <tbody>
          <tr className="is-boundary">
            <th scope="row"><Term term="LT2" /> (<Term term="AT" />)</th>
            <td><code>100%</code></td>
            <td><code>{split(r.atWatts)}</code></td>
            <td className="zone-ref">
              {atBasis}
              {atRange && <> · likely between {atRange}</>}
            </td>
          </tr>
          <tr>
            <th scope="row"><Term term="UT1" /></th>
            <td>{pctInput('ut1Pct', 'UT1 target as a percent of LT2 power')}</td>
            <td><code>{pctError ? '—' : split(r.ut1Watts)}</code></td>
            <td className="zone-ref">
              target, coach's choice
              {!pctError && r.ut1Watts < r.atWatts && <> · max {split(r.atWatts)} (LT2)</>}
            </td>
          </tr>
          <tr className="is-boundary">
            <th scope="row"><Term term="LT1" /></th>
            <td><code>{((r.lt1Watts / r.atWatts) * 100).toFixed(0)}%</code></td>
            <td><code>{split(r.lt1Watts)}</code></td>
            <td className="zone-ref">
              {r.lt1Source === 'lactate'
                ? 'from your lactate test'
                : `guide only: ${(LT1_SHARE_OF_AT * 100).toFixed(0)}% of LT2 power in elite rowers`}
            </td>
          </tr>
          <tr>
            <th scope="row"><Term term="UT2" /></th>
            <td>{pctInput('ut2Pct', 'UT2 target as a percent of LT2 power')}</td>
            <td><code>{pctError ? '—' : split(r.ut2Watts)}</code></td>
            <td className="zone-ref">
              target, coach's choice
              {!pctError && r.ut2Watts < r.lt1Watts && (
                <> · max {split(r.lt1Watts)} (LT1{r.lt1Source === 'guide' ? ' guide' : ''})</>
              )}
            </td>
          </tr>
        </tbody>
      </table>
      {pctError && <p className="error">{pctError} Using 75% and 90% until this is fixed.</p>}
      {ut1BelowBoundary && (
        <p className="hint">UT1 is below {boundaryName}, so it will train like UT2.</p>
      )}
      {ut2AboveBoundary && (
        <p className="hint">UT2 is above {boundaryName}, so it will train like UT1.</p>
      )}

      <details className="zone-lactate" open={zones.lt1Split !== '' || zones.lt2Split !== ''}>
        <summary>I have a lactate test</summary>
        <p className="hint">
          Enter the split at each threshold from your step test. They replace the estimates
          above for the zones. Either one can be left blank.
        </p>
        <div className="twok-inputs">
          <label className="field">
            <span>Split at LT2 (second threshold, AT)</span>
            <input
              type="text"
              value={zones.lt2Split}
              placeholder="m:ss.t"
              onChange={(e) => onChange({ ...zones, lt2Split: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Split at LT1 (first threshold)</span>
            <input
              type="text"
              value={zones.lt1Split}
              placeholder="m:ss.t"
              onChange={(e) => onChange({ ...zones, lt1Split: e.target.value })}
            />
          </label>
        </div>
        {lacError && <p className="error">{lacError} Ignoring the lactate test until this is fixed.</p>}
        {!lacError && r.atSource === 'lactate' && (
          <p className="hint">
            Your measured LT2 is {split(r.atWatts)}; the performance model puts it at{' '}
            {split(fit.cpWatts)}. Redline and Auto pacing still use the model's figure, because
            that is what your 2K{thresholdIsFitted ? ' and 6K' : ''} support.
            {r.atWatts > fit.cpWatts * 1.005 && ' AT intervals will therefore raise Redline.'}
          </p>
        )}
      </details>
      {!isDefault && (
        <button
          type="button"
          className="view-secondary-btn zone-reset"
          onClick={() => onChange({ ...zones, ...DEFAULT_ZONE_CONFIG, lt1Split: '', lt2Split: '' })}
        >
          {hasLactate
            ? 'Reset zones to defaults (75% and 90%, no lactate test)'
            : 'Reset zones to defaults (75% and 90% of LT2 power)'}
        </button>
      )}

      <p className="hint">
        The LT1 guide comes from 76 world-championship finalists (Nevill, Allen &amp;
        Ingham 2011), where power at 2 mmol/L lactate was 86–87% of power at 4 mmol/L in every
        group. There is no equivalent data for club or university rowers.
      </p>
    </div>
  )
}
