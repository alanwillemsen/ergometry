import { TRAINING_ZONES, type TrainingZone } from '../model/pacing'
import { BlockName } from './BlockName'
import {
  PHASE_LABEL,
  PHASE_TARGETS,
  PHASE_VOLUME_MAX,
  PHASE_VOLUME_MIN,
  PHASE_VOLUMES,
  resolvePhaseTargets,
  TRAINING_PHASES,
  phaseTargetError,
  phaseVolumeError,
  type PlanTargets,
  type TrainingPhase,
} from '../model/review'
import { Term } from './Term'

/** The targets as typed: for each block any number per zone, and its volume. */
export type BlockTargetInputs = Record<TrainingPhase, Record<TrainingZone, number> & { volume?: number }>

export interface BlockTargetsProps {
  /** The plan's own targets. Null while it uses the starting values. */
  targets: PlanTargets | null
  onChange: (targets: BlockTargetInputs | null) => void
}

/**
 * A plan's targets for each training block: the share of rowing time in each
 * zone, which the plan's weeks and logged rowing are compared with, and how
 * big the block's weeks are, which the plan guide fits its weeks to. The
 * starting values are a coaching convention, so a coach can replace them with
 * the programme's own.
 */
export function BlockTargets({ targets, onChange }: BlockTargetsProps) {
  // A block the plan has no row for shows the starting values.
  const shown: BlockTargetInputs = { ...PHASE_TARGETS, ...targets }
  const volumeOf = (phase: TrainingPhase) => shown[phase].volume ?? PHASE_VOLUMES[phase]
  const set = (phase: TrainingPhase, key: TrainingZone | 'volume', raw: string) => {
    onChange({ ...shown, [phase]: { ...shown[phase], [key]: raw === '' ? NaN : Number(raw) } })
  }
  const errors = TRAINING_PHASES.map((p) => ({ phase: p, error: phaseTargetError(shown[p]) })).filter((e) => e.error)
  const volumeErrors = TRAINING_PHASES.filter((p) => phaseVolumeError(volumeOf(p)))

  return (
    <div className="zone-settings block-targets">
      <p className="hint">
        For each block: the share of rowing time in each zone (a row adds up to 100%), and the size of its weeks as a
        percentage of the max weekly volume. Saved with this plan. Fill the plan again to refit its weeks.
      </p>
      <table className="zone-table">
        <thead>
          <tr>
            <th>Block</th>
            {TRAINING_ZONES.map((z) => <th key={z}><Term term={z} /> %</th>)}
            <th>Total</th>
            <th>Volume %</th>
          </tr>
        </thead>
        <tbody>
          {TRAINING_PHASES.map((p) => {
            const total = TRAINING_ZONES.reduce((sum, z) => sum + (Number.isFinite(shown[p][z]) ? shown[p][z] : 0), 0)
            return (
              <tr key={p} className="is-boundary">
                <th><BlockName phase={p} targets={resolvePhaseTargets(shown)} /></th>
                {TRAINING_ZONES.map((z) => (
                  <td key={z}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      inputMode="decimal"
                      aria-label={`${PHASE_LABEL[p]} ${z}, percent of rowing time`}
                      value={Number.isFinite(shown[p][z]) ? shown[p][z] : ''}
                      onChange={(e) => set(p, z, e.target.value)}
                    />
                  </td>
                ))}
                <td className={`block-targets-total${phaseTargetError(shown[p]) ? ' block-targets-bad' : ''}`}>
                  {Math.round(total * 10) / 10}%
                </td>
                <td className="block-targets-volume">
                  {/* Shown on a phone, where the column has no heading. The box has its own label. */}
                  <span className="block-targets-volume-label" aria-hidden="true">Volume %</span>
                  <input
                    type="number"
                    min={PHASE_VOLUME_MIN}
                    max={PHASE_VOLUME_MAX}
                    step={5}
                    inputMode="decimal"
                    aria-label={`${PHASE_LABEL[p]} volume, percent of the max weekly volume`}
                    aria-invalid={phaseVolumeError(volumeOf(p)) ? true : undefined}
                    value={Number.isFinite(volumeOf(p)) ? volumeOf(p) : ''}
                    onChange={(e) => set(p, 'volume', e.target.value)}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {errors.map((e) => (
        <p className="error" key={e.phase}>
          {PHASE_LABEL[e.phase]}: {e.error} The starting values are used for this block until it does.
        </p>
      ))}
      {volumeErrors.map((p) => (
        <p className="error" key={p}>
          {PHASE_LABEL[p]}: {phaseVolumeError(volumeOf(p))} {PHASE_VOLUMES[p]}% of the max weekly volume is used until
          it does.
        </p>
      ))}
      {targets && (
        <button type="button" className="link-button zone-reset" onClick={() => onChange(null)}>
          Reset to the starting values
        </button>
      )}
    </div>
  )
}
