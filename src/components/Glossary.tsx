import { GLOSSARY } from './glossaryTerms'

/** Every term the app uses, in groups. Shown in full in the help. */
export function Glossary() {
  return (
    <div className="glossary">
      {GLOSSARY.map((g) => (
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
    </div>
  )
}
