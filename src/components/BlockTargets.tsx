import { TRAINING_ZONES, type TrainingZone } from '../model/pacing'
import { BlockName } from './BlockName'
import {
  PHASE_LABEL,
  PHASE_TARGETS,
  resolvePhaseTargets,
  TRAINING_PHASES,
  phaseTargetError,
  type PhaseTargets,
  type TrainingPhase,
} from '../model/review'
import { Term } from './Term'

/** The targets as typed: any number per zone, checked block by block. */
export type BlockTargetInputs = PhaseTargets

export interface BlockTargetsProps {
  /** Null while the defaults are in use. */
  targets: BlockTargetInputs | null
  onChange: (targets: BlockTargetInputs | null) => void
}

/**
 * The share of rowing time each training block aims to put in each zone, which
 * the Review tab compares logged training against. The defaults are a
 * coaching convention, so a coach can replace them with the programme's own.
 */
export function BlockTargets({ targets, onChange }: BlockTargetsProps) {
  // Targets saved before a block existed do not have a row for it.
  const shown = { ...PHASE_TARGETS, ...targets }
  const set = (phase: TrainingPhase, zone: TrainingZone, raw: string) => {
    onChange({ ...shown, [phase]: { ...shown[phase], [zone]: raw === '' ? NaN : Number(raw) } })
  }
  const errors = TRAINING_PHASES.map((p) => ({ phase: p, error: phaseTargetError(shown[p]) })).filter((e) => e.error)

  return (
    <div className="zone-settings block-targets">
      <p className="hint">
        How each block of training should be split between the zones, as a percentage of rowing time. The Logbook tab
        compares your logged rowing with these. The starting values are a coaching convention for a university winter
        season, not a published standard, so change them to match your own programme. Each row must add up to 100%.
      </p>
      <table className="zone-table">
        <thead>
          <tr>
            <th>Block</th>
            {TRAINING_ZONES.map((z) => <th key={z}><Term term={z} /> %</th>)}
            <th>Total</th>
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
                <td className={phaseTargetError(shown[p]) ? 'block-targets-bad' : undefined}>
                  {Math.round(total * 10) / 10}%
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {errors.map((e) => (
        <p className="error" key={e.phase}>
          {PHASE_LABEL[e.phase]}: {e.error} The Logbook tab uses the starting values for this block until it does.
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
