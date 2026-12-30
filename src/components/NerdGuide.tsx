// Research-paper-style explainer for the math and physiology behind the
// prediction model. Read inside the help dialog, reached from the help and
// from the stroke sliders.

interface NerdGuideProps {
  /** Goes back to the help, from the foot of the write-up. */
  onBack?: () => void
}

// The sections, for the list of contents. Each id is on that section's heading.
const SECTIONS: [id: string, title: string][] = [
  ['nerd-1', '1. The Concept2 power–pace law'],
  ['nerd-2', '2. The critical-power hyperbola'],
  ['nerd-3', '3. The Morton 3-parameter sprint ceiling'],
  ['nerd-4', '4. Tier calibration'],
  ['nerd-5', '5. W′ balance during a workout'],
  ['nerd-6', '6. Training bands and the anaerobic continuum'],
  ['nerd-7', '7. The interval solver'],
  ['nerd-8', '8. Stroke mechanics: split, rate, length, force and drag'],
  ['nerd-9', '9. Limitations'],
  ['nerd-refs', 'References'],
]

// Scrolls to a section without touching the address: the app reads the hash
// for shared workouts and plans, so a contents link must not change it.
function goTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export function NerdGuide({ onBack }: NerdGuideProps) {
  return (
    <article className="nerd-guide">
      <header className="nerd-header">
        <h1>A Critical-Power Model for Rowing-Erg Workouts</h1>
        <p className="nerd-byline">
          A walk through the math and physiology behind Ergometry’s predictions.
        </p>
      </header>

      <section className="nerd-abstract">
        <h2>Abstract</h2>
        <p>
          We predict per-interval splits for arbitrary indoor-rowing workouts
          by combining four classical ingredients: Concept2’s power–pace
          identity, Monod &amp; Scherrer’s critical-power hyperbola, Morton’s
          3-parameter sprint ceiling, and Skiba’s differential W′
          balance with empirical recovery time-constant. A single 2K time
          plus a tier (or a 2K/6K pair) fits all parameters; the solver
          allocates effort across an interval set by bisecting a shared
          scalar that scales each interval’s solo-max power down until the
          whole workout is W′-feasible.
        </p>
      </section>

      <nav className="nerd-toc" aria-label="Contents">
        <h2>Contents</h2>
        <ol>
          {SECTIONS.map(([id, title]) => (
            <li key={id}>
              <button type="button" className="link-button" onClick={() => goTo(id)}>{title}</button>
            </li>
          ))}
        </ol>
      </nav>

      <section>
        <h2 id="nerd-1">1. The Concept2 power–pace law</h2>
        <p>
          The PM5 displays a 500m split <em>s</em> (s/500m) computed from
          flywheel power <em>P</em> (W) by the published relation
        </p>
        <p className="eq">
          P = 2.80 · v<sup>3</sup>, &nbsp;&nbsp; v = 500 / s &nbsp;⇒&nbsp;
          P = K / s<sup>3</sup>,&nbsp; K = 2.80 · 500<sup>3</sup> ≈ 3.5 × 10<sup>8</sup>.
        </p>
        <p>
          This is the bridge between any physiological power model and the
          on-screen split. A 2K average split of 1:45 (s = 105 s/500m)
          corresponds to P ≈ 302 W; halving the split would multiply
          power by eight.
        </p>
      </section>

      <section>
        <h2 id="nerd-2">2. The critical-power hyperbola</h2>
        <p>
          The 2-parameter <em>critical power</em> model of Monod &amp;
          Scherrer (1965), popularised in rowing by Skiba, posits that
          the highest constant power <em>P</em> sustainable for duration
          <em> t</em> satisfies the hyperbola
        </p>
        <p className="eq">
          P(t) = CP + W′ / t.
        </p>
        <p>
          <em>CP</em> (W) is interpreted as the upper bound of fully aerobic
          sustainable power — the asymptote of indefinite work — and
          <em> W′</em> (J) as a finite, work-above-CP reservoir that
          empties when <em>P&nbsp;&gt;&nbsp;CP</em> and refills when
          <em> P&nbsp;≤&nbsp;CP</em>. Equivalently, total work above CP
          in any single all-out effort is fixed: <em>(P − CP)·t = W′</em>.
        </p>
        <p>
          Closing a 2K of duration <em>t<sub>2K</sub></em> at average
          power <em>P<sub>2K</sub></em> pins one point on this curve. With
          a tier-implied ratio <em>r = CP / P<sub>2K</sub></em> we recover
          both parameters from a single 2K:
        </p>
        <p className="eq">
          CP = r · P<sub>2K</sub>,&nbsp;&nbsp; W′ = (P<sub>2K</sub> − CP) · t<sub>2K</sub>.
        </p>
        <p>
          When the athlete also supplies a 6K time we drop the assumed
          <em> r</em> and solve the two-point linear least-squares fit of
          <em> P = CP + W′/t</em> instead (closed-form normal equations on
          the design columns <em>[1, 1/t]</em>).
        </p>
      </section>

      <section>
        <h2 id="nerd-3">3. The Morton 3-parameter sprint ceiling</h2>
        <p>
          The pure CP hyperbola diverges at <em>t→0</em>: at one second it
          predicts an impossible 350 kW for a strong rower. Morton (1996)
          replaced it with a 3-parameter form having a finite peak
          asymptote:
        </p>
        <p className="eq">
          P(t) = CP + W′<sub>M</sub> / (t + k).
        </p>
        <p>
          <em>k</em> (s) is a time offset; <em>W′<sub>M</sub></em> is the
          Morton anaerobic capacity (larger than the Skiba <em>W′</em> by
          a factor (t<sub>2K</sub> + k) / t<sub>2K</sub>). The peak
          attainable power is then <em>P<sub>peak</sub> = CP + W′<sub>M</sub>/k</em>,
          reached only instantaneously. We fix <em>k</em> by requiring
          two anchors to hold simultaneously: P(t<sub>2K</sub>) = P<sub>2K</sub>
          and P(0) = r<sub>p</sub> · P<sub>2K</sub>, giving
        </p>
        <p className="eq">
          k = t<sub>2K</sub> · (1 − r) / (r<sub>p</sub> − 1).
        </p>
        <p>
          Here <em>r<sub>p</sub> = P<sub>peak</sub>/P<sub>2K</sub></em> is the
          tier’s <strong>peak ratio</strong>. The model uses <em>P<sub>Morton</sub>(t)</em>
          only as a <em>ceiling</em>: no constant interval can be solved
          to a power above it.
        </p>
      </section>

      <section>
        <h2 id="nerd-4">4. Tier calibration</h2>
        <p>
          Two scalars per tier — <em>r = CP/P<sub>2K</sub></em> (long-end
          aerobic fraction) and <em>r<sub>p</sub> = P<sub>peak</sub>/P<sub>2K</sub></em>
          (short-end sprint reserve) — fully determine the curve.
        </p>
        <table className="nerd-table">
          <thead>
            <tr><th>Tier</th><th>r</th><th>r<sub>p</sub></th><th>Anchor</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>World-class</td><td>0.75</td><td>1.7</td>
              <td>Jensen 6K/60′ benchmarks</td>
            </tr>
            <tr>
              <td>Competitive</td><td>0.70</td><td>1.8</td>
              <td>Univ-program 2K/6K pairs (n=24, fleet median)</td>
            </tr>
            <tr>
              <td>Recreational</td><td>0.62</td><td>1.5</td>
              <td>Fleet slowest third + beginner guides</td>
            </tr>
          </tbody>
        </table>
        <p>
          Less-aerobic athletes have <em>both</em> lower <em>r</em>
          (more pace fade past 2K) and lower <em>r<sub>p</sub></em>
          (less sprint reserve above 2K) — that pairing is empirical,
          not a modelling axiom, and it’s why a recreational rower’s
          500m time-trial isn’t much faster than their 2K pace.
        </p>
        <p>
          A small <em>log-decay</em> term on CP is applied for pieces
          beyond ~30 minutes to capture the slow drift that the pure
          hyperbola underestimates:
        </p>
        <p className="eq">
          CP<sub>eff</sub>(t) = CP · (1 − k<sub>d</sub>·log<sub>10</sub>(t/t<sub>2K</sub>)),&nbsp;
          k<sub>d</sub> = 0.16·(1 − r).
        </p>
        <p>
          The 0.16 coefficient is anchored to match Jensen’s world-class
          60′ split; scaling by <em>(1 − r)</em> hands less-aerobic athletes
          steeper long-end fade, again matching field data.
        </p>
      </section>

      <section>
        <h2 id="nerd-5">5. W′ balance during a workout</h2>
        <p>
          The instantaneous anaerobic reserve W′<sub>bal</sub>(t)
          drains linearly when <em>P&nbsp;&gt;&nbsp;CP</em> and refills
          exponentially toward W′ when <em>P&nbsp;≤&nbsp;CP</em>. The
          discrete update over a small step Δt is
        </p>
        <p className="eq">
          P &gt; CP:&nbsp; ΔW′<sub>bal</sub> = −(P − CP) · Δt.
        </p>
        <p className="eq">
          P ≤ CP:&nbsp; ΔW′<sub>bal</sub> = (W′ − W′<sub>bal</sub>) · (1 − e<sup>−Δt/τ</sup>).
        </p>
        <p>
          The recovery time-constant <em>τ</em> (s) is a linear blend of
          two published fits, controlled by a single scalar
          <em>&nbsp;α</em>&nbsp;∈&nbsp;[0,&nbsp;1] carried on the
          fitted profile:
        </p>
        <p className="eq">
          τ(P)&nbsp;=&nbsp;(1&minus;α)&nbsp;·&nbsp;τ<sub>Skiba</sub>(P)
          &nbsp;+&nbsp;α&nbsp;·&nbsp;τ<sub>Bartram</sub>(P).
        </p>
        <p>
          The two endpoint formulas:
        </p>
        <p className="eq">
          τ<sub>Skiba</sub>(P) = 546 · exp(−0.01 · (CP − P)) + 316
          &nbsp;&nbsp;(Skiba 2012, cycling/running mixed cohort)
        </p>
        <p className="eq">
          τ<sub>Bartram</sub>(P) = 2287.2 · (CP − P)<sup>−0.688</sup>
          &nbsp;&nbsp;(Bartram 2017, elite track cyclists)
        </p>
        <p>
          Tier-derived α values: <strong>Recreational</strong> and{' '}
          <strong>Competitive</strong> use α = 0 (pure Skiba —
          conservative, matches a mixed-fitness cohort);{' '}
          <strong>World-class</strong> uses α = 0.5, halfway
          between the two. Pure Bartram (α = 1) refills W′ so fast
          in short rests that 20 × 40″/20″ came out about 9 s per
          500 m faster than 2K pace; at 0.5 it lands within a
          second of 2K pace, the coaching rule of thumb for that
          session.
          <strong> From my tests</strong> exposes α as a slider, but only
          the endpoints are anchored to published data — any
          intermediate α is a linear interpolation between two
          cohort-level fits, not a measured mid-cohort. Treat the
          slider as a tunable knob to match observed performance
          (e.g., does this athlete's 40/20×20 actually land at 2K
          pace?), not a dial with a "correct" value for a given
          athlete category.
        </p>
        <p>
          One physical limit sits on top of the simulation. Resting
          cannot return more than was spent, so a session cannot
          average more power, rests included, than the best
          continuous effort of the same total length T:
        </p>
        <p className="eq">
          P̄<sub>session</sub> ≤ CP + W′ / T
        </p>
        <p>
          Neither recovery formula respects this by construction.
          When a prediction would break it, the Best effort
          intervals are eased until the session average fits. Paces
          set by zone or split are left as set.
        </p>
        <p>
          Practical readings at full rest (P&nbsp;≈&nbsp;0): under
          Skiba (α=0) τ ≈ 600&nbsp;s, so a minute refills ~10% of
          the gap; under Bartram (α=1) τ ≈ 80&nbsp;s, refilling ~55%
          in the same minute. The Bartram component's power-law
          diverges as P&nbsp;→&nbsp;CP, so we floor the effective
          D<sub>CP</sub> at 20&nbsp;W (matching the minimum
          observation in Bartram's calibration set); the Skiba
          component is bounded and untouched. α only affects
          intermittent sets with sub-CP recovery — long continuous
          pieces (2K, 6K, 60′) are governed entirely by CP and W′,
          so the tier validation against Jensen and our collegiate
          data is invariant under any α.
        </p>
      </section>

      <section>
        <h2 id="nerd-6">6. Training bands and the anaerobic continuum</h2>
        <p>
          Three <em>bands</em> are pinned directly from CP by default,
          after the conventional rowing zones. The fractions are a
          coaching convention, not a measurement. A coach can change the
          UT2 and UT1 percentages, and a lactate test can replace the
          estimated threshold for the zones (Profile → Training zones);
          the W′ model keeps using CP fitted from performance:
        </p>
        <table className="nerd-table">
          <thead>
            <tr><th>Band</th><th>P</th><th>Physiological label</th></tr>
          </thead>
          <tbody>
            <tr><td>UT2</td><td>0.75 · CP</td><td>Deep aerobic / utilisation-2</td></tr>
            <tr><td>UT1</td><td>0.90 · CP</td><td>Top aerobic / utilisation-1</td></tr>
            <tr><td>AT</td><td>1.00 · CP</td><td>At critical power (W′-neutral)</td></tr>
          </tbody>
        </table>
        <p>
          Above CP the model abandons named zones in favour of a
          continuum, tracked as <strong>Redline</strong> = 1 −
          W′<sub>bal</sub>/W′: 0% is an untouched reserve, 100% is
          the end of an all-out race. Each workout carries a max Redline
          (default 100%). <strong>Auto</strong> requests the solver pick
          the hardest shared effort level for which the workout’s peak
          Redline does not exceed that max — what a holistic,
          set-balanced coach would prescribe. The{' '}
          <strong>Anaerobic</strong> control instead fixes the Redline at
          the end of an interval, as a percentage of the workout max, and
          lets the solver back-solve the power. A typed{' '}
          <strong>Split</strong> pins the pace and is stored relative to
          the profile: as a percentage of CP at or below threshold, and
          above it as a share of the span from CP to the interval’s
          solo-max power <em>p<sub>i</sub><sup>solo</sup></em> (§7). Pinned
          and banded intervals are held fixed while the solver paces the
          rest around them.
        </p>
      </section>

      <section>
        <h2 id="nerd-7">7. The interval solver</h2>
        <p>
          For a workout with <em>N</em> intervals, we partition into
          sub-problems at lock boundaries: each maximal contiguous run
          of unlocked intervals is solved to a shared scalar α, while a
          run that ends in an Anaerobic target is solved to hit the
          prescribed end-of-work W′<sub>bal</sub> target.
        </p>
        <p>
          Within a sub-problem we first compute each unbanded interval’s
          <em> solo-max</em> power <em>p<sub>i</sub><sup>solo</sup></em> (the
          power at which that interval alone, starting full, would exhaust
          W′ exactly). We then parameterise the powers by a single
          scalar α and bisect:
        </p>
        <p className="eq">
          0 ≤ α ≤ 1:&nbsp; recovery branch, P<sub>i</sub> ∈ [P<sub>min-rec</sub>, CP<sup>−</sup>] (linear interp).
        </p>
        <p className="eq">
          1 &lt; α ≤ 2:&nbsp; drain branch, P<sub>i</sub>(α) = CP + (α − 1)·(p<sub>i</sub><sup>solo</sup> − CP).
        </p>
        <p>
          α is monotone in <em>min&nbsp;W′<sub>bal</sub></em> across the
          sub-problem on the drain branch and monotone in
          <em> final&nbsp;W′<sub>bal</sub></em> on each branch, so bisection
          converges in ≤ 80 steps. Banded intervals are pinned to their
          band power and don’t participate in the α scaling — they
          consume or restore a fixed amount of W′ at every α.
        </p>
        <p>
          Because solo-max powers are computed against the Morton ceiling
          rather than the pure CP+W′/t curve, the sprint regime is bounded
          even for hard 250m reps: a recreational athlete’s 250m solo-max
          is capped at ≈ 1.5 · P<sub>2K</sub>, not the runaway value the
          2-parameter form would produce.
        </p>
      </section>

      <section>
        <h2 id="nerd-8">8. Stroke mechanics: split, rate, length, force and drag</h2>
        <p>
          The pacing model above works in watts and takes no account of how
          the watts are made. The stroke sliders, opened from Help, are a separate
          teaching model of one stroke. Nothing in it feeds a target split.
        </p>
        <p>
          The monitor only sees work: how hard you pull, how far, and how
          often. Work per stroke is average handle force <em>F</em> over the
          drive times drive length <em>L</em>, and power is that times the
          stroke rate <em>SR</em>:
        </p>
        <p className="eq">
          P = F (N) · L (cm) · SR (spm) / 6000.
        </p>
        <p>
          Drag factor is not in that sum, so the damper cannot change the
          split. What it sets is the flywheel speed ω at a given power, and
          through the sprocket (radius <em>r</em> = 14 mm) the handle speed{' '}
          <em>v</em>, and so how long the drive takes. With{' '}
          <em>k</em> = drag factor × 10<sup>−6</sup>:
        </p>
        <p className="eq">
          P = k · ω<sup>3</sup>, &nbsp;&nbsp; v = r · (P / k)<sup>1/3</sup>,
          &nbsp;&nbsp; t<sub>drive</sub> = L / v, &nbsp;&nbsp;
          60 / SR = t<sub>drive</sub> · (1 + ratio),
        </p>
        <p>
          where ratio is recovery time over drive time. The flywheel speeds
          up through the drive and slows through the recovery, so using its
          average speed for the drive is an approximation, good to a few
          percent. Six quantities and two relations leave four free: the
          split and any three of the rest.
        </p>
        <p>Three limits fence in the choices:</p>
        <ul>
          <li>
            <strong>Reach.</strong> The drive is no longer than the top of
            the length slider, 160 cm. That is a round figure for a tall
            rower, not a measurement of the user.
          </li>
          <li>
            <strong>Rushing.</strong> The recovery takes at least as long as
            the drive (ratio ≥ 1).
          </li>
          <li>
            <strong>Peak pull force.</strong> Muscle makes less force the
            faster it shortens. Average pull force is taken to fall linearly
            with handle speed, F ≤ F<sub>0</sub> · (1 − v / v<sub>0</sub>),
            as measured for single maximal strokes on a Concept2 (Sprague et
            al. 2007: pull power peaks at 3.25 m/s, so v<sub>0</sub> = 6.5
            m/s). F<sub>0</sub> is scaled to the rower by setting the most a
            stroke can average, F<sub>0</sub> · v<sub>0</sub> / 8 with the
            recovery as long as the drive, equal to the profile’s peak power.
            This is the limit for one all-out stroke; what can be held for
            minutes is far lower, and is the pacing model’s business.
          </li>
        </ul>
        <p>
          When a slider moves, the unlocked ones take the smallest changes
          (least squares in log coordinates) that keep both relations true,
          sliding along a limit where one is met. Drag factor takes no share
          of another slider’s change, since the damper does not move itself.
        </p>
        <p>
          The same arithmetic checks a stroke rate prescribed in a workout.
          Split and rate fix the work per stroke, P · 60 / SR. An interval is
          marked as a heavy stroke when that is more than 120% of the work
          per stroke of the rower’s 2K (2K power at their 2K race rate, 32
          spm unless entered), a threshold chosen by judgement. It is marked
          as more than one stroke can give when the force needed at full
          reach exceeds the peak pull force on the heaviest drag.
        </p>
        <p>
          The model says what is mechanically possible, not what it costs.
          At the same split a different rate or drag can shift heart rate
          by a few beats, but the effect is small and varies between rowers,
          so the app does not estimate it or suggest a rate.
        </p>
      </section>

      <section>
        <h2 id="nerd-9">9. Limitations</h2>
        <ul>
          <li>
            <strong>Constant power per interval.</strong> The solver assumes
            a single power throughout each work phase; variable pacing
            (negative splits, fly-and-die) isn’t modelled.
          </li>
          <li>
            <strong>Both τ formulas were fit on cyclists, not rowers.</strong>{' '}
            Bartram is the closer match in population (elite repeated
            intermittent work) but rowing-specific recovery may still
            differ at the margins; Bartram's own data also show high
            inter-individual variance (R² ≈ 0.43 in the original fit).
          </li>
          <li>
            <strong>Single-day fatigue only.</strong> No multi-session
            accumulation, no thermoregulatory or hydration penalties.
          </li>
          <li>
            <strong>Tier ratios are population-average.</strong> Individual
            (r, r<sub>p</sub>) can deviate by ±0.05 from the tier;
            providing a 6K shrinks the long-end uncertainty but not the
            short-end one.
          </li>
        </ul>
      </section>

      <section className="nerd-refs">
        <h2 id="nerd-refs">References</h2>
        <ol>
          <li>
            Monod H, Scherrer J. <em>The work capacity of a synergic muscular
            group.</em> Ergonomics 1965; 8: 329–338.
          </li>
          <li>
            Morton RH. <em>A 3-parameter critical power model.</em> Ergonomics
            1996; 39: 611–619.
          </li>
          <li>
            Skiba PF, Chidnok W, Vanhatalo A, Jones AM. <em>Modeling the
            expenditure and reconstitution of work capacity above critical
            power.</em> Med Sci Sports Exerc 2012; 44: 1526–1532.
          </li>
          <li>
            Bartram JC, Thewlis D, Martin DT, Norton KI. <em>Accuracy of W′
            recovery kinetics in high performance cyclists — modelling
            intermittent work capacity.</em> Int J Sports Physiol Perform
            2018; 13: 724–728. — τ = 2287.2·D<sub>CP</sub><sup>−0.688</sup>{' '}
            for elite-cyclist repeated supra-CP work.
          </li>
          <li>
            Caen K, Bourgois G, Stassijns E, Boone J. <em>Validating an
            adjustment to the intermittent critical-power model for elite
            cyclists.</em> Int J Sports Physiol Perform 2022; 17: 170–176.
            — independent confirmation that Bartram beats Skiba on
            intermittent team-pursuit data.
          </li>
          <li>
            Jensen K. <em>Test procedures for rowing.</em> FISA Coaches
            Conference, 2002 — long-piece pace anchors.
          </li>
          <li>
            Concept2. <em>Calculating Power.</em>{' '}
            <a href="https://www.concept2.com/indoor-rowers/training/calculators/watts-calculator"
               target="_blank" rel="noreferrer">
              concept2.com/indoor-rowers/training/calculators
            </a>
            &nbsp;— the K = 2.80 power–pace relation.
          </li>
          <li>
            Sprague RC, Martin JC, Davidson CJ, Farrar RP. <em>Force-velocity
            and power-velocity relationships during maximal short-term rowing
            ergometry.</em> Med Sci Sports Exerc 2007; 39: 358–364. — the
            linear fall of pull force with handle speed.
          </li>
        </ol>
      </section>

      {onBack && (
        <footer className="nerd-footer">
          <button className="nerd-back" type="button" onClick={onBack}>
            ← Back to Help
          </button>
        </footer>
      )}
    </article>
  )
}
