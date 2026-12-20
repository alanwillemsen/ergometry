// Every term and piece of shorthand the app uses, in one place. Percentages
// always say what they are a percentage of.
const GROUPS: { title: string; terms: { term: string; zone?: string; text: string }[] }[] = [
  {
    title: 'Pace and thresholds',
    terms: [
      { term: 'Split', text: 'Your pace as time per 500 m, as the erg shows it. A lower split is faster.' },
      { term: '2K', text: 'Your best 2000 m time. Every target in the app is worked out from it.' },
      { term: 'Tier', text: 'How well you hold pace on long pieces compared with your 2K. It sets where your LT2 sits. From my tests works it out from your own 2K and 6K.' },
      { term: 'LT1', text: 'First lactate threshold: the hardest pace at which lactate stays at resting level. You can still talk in full sentences. Estimated at 87% of LT2 power unless you enter a lactate test.' },
      { term: 'LT2', text: 'Second lactate threshold: the hardest pace you can hold in a steady state, for about an hour at most. Estimated from your 2K and tier.' },
    ],
  },
  {
    title: 'Training zones',
    terms: [
      { term: 'UT2', zone: 'ut2', text: 'Easy aerobic rowing, slower than LT1. Most training time goes here.' },
      { term: 'UT1', zone: 'ut1', text: 'Steady aerobic rowing, between LT1 and 95% of LT2 power.' },
      { term: 'AT', zone: 'at', text: 'Threshold rowing, within 5% of LT2 power either side.' },
      { term: 'TR', zone: 'tr', text: 'Transport: harder than threshold, from 105% of LT2 power up to 2K pace.' },
      { term: 'AN', zone: 'an', text: 'Anaerobic: 2K pace and faster.' },
      { term: 'Test', text: 'A single all-out piece with no rest, such as a 2K or 6K.' },
    ],
  },
  {
    title: 'Targets',
    terms: [
      { term: 'Target', text: 'The split to aim for in an interval.' },
      { term: 'Max', text: 'On UT2 and UT1 intervals, the fastest split still inside the zone: LT1 for UT2, LT2 for UT1.' },
      { term: 'Best effort', text: 'No set pace. The app finds the fastest splits you can hold across the whole workout.' },
      { term: 'W′', text: 'Said "W prime". The fixed amount of work you can do above your LT2 pace before you have to slow down. Rowing at or below LT2 refills it.' },
      { term: 'Reserve used', text: 'The share of W′ spent by the end of an interval. 0% is fresh and 100% is exhaustion.' },
    ],
  },
  {
    title: 'Shorthand',
    terms: [
      { term: '3 × 30′', text: 'Three intervals of 30 minutes. ′ means minutes and ″ means seconds.' },
      { term: '@ 2:18.5', text: 'At a split of 2:18.5 per 500 m.' },
      { term: '4:00r', text: 'Four minutes of rest after the interval.' },
      { term: 'r20', text: 'Stroke rate 20 strokes per minute. r18-20 is a range. A rate never changes a target split: every split assumes your own choice of rate, drive length and drag factor.' },
      { term: 'Heavy stroke', text: 'A prescribed rate so low that each stroke must do more than 120% of the work of your 2K race stroke to hold the split. When it would take more force than one all-out stroke has, even at full reach, the note says so instead.' },
    ],
  },
  {
    title: 'While rowing',
    terms: [
      { term: 'Target colour', text: 'White: more than 2 seconds slower than target. Green: on target. Amber: close to the zone max, within 3 seconds at most. Red: faster than the zone max.' },
      { term: 'HR rising', text: 'On long steady rows, your heart rate has climbed more than 5% above where it settled early in the session while your pace stayed the same. Heat and not drinking are the usual causes.' },
      { term: 'Drag factor', text: 'How quickly the flywheel slows down, as measured by the monitor. You set it with the damper lever (1 to 10) on the side of the flywheel, but it is not the same number: the same lever position gives a different drag factor on a dusty machine or at altitude. On the PM5, find it under More Options, Display Drag Factor.' },
      { term: 'PM5', text: 'The Concept2 performance monitor. The app connects to it over Bluetooth.' },
    ],
  },
]

export function Glossary() {
  return (
    <details className="glossary">
      <summary>Glossary: UT2, LT1, W′ and more</summary>
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <dl>
            {g.terms.map((t) => (
              <div key={t.term}>
                <dt className={t.zone ? `zone-text-${t.zone}` : undefined}>{t.term}</dt>
                <dd>{t.text}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </details>
  )
}
