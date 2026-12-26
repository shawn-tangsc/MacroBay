import type { ReactElement } from 'react'

import type { RoosterMainlineView } from '../../shared/rooster/roosterAnalysis'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function Sources({ sources, resolveText }: Readonly<{ sources: readonly string[]; resolveText: ResolveText }>): ReactElement | null {
  if (sources.length === 0) return null
  return <div className="rooster-panel__source">{resolveText(`${BASE}.mainline.source`, { source: sources.join(resolveText(`${BASE}.common.separator`)) })}</div>
}

export function RoosterMainlineSection({ mainline, resolveText }: Readonly<{
  mainline: RoosterMainlineView
  resolveText: ResolveText
}>): ReactElement {
  return (
    <section className="rooster-panel rooster-mainline">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.mainline.title`)}</h2>
          <span className="rooster-panel__meta">{resolveText(`${BASE}.mainline.sub`)}</span>
        </div>
      </div>
      {mainline.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.mainline.unavailable`)}</div>
      ) : (
        <>
          <ol className="rooster-chain">
            {mainline.links.map((link, index) => (
              <li key={index} className="rooster-chain__item">
                <span className="rooster-chain__text">{link.text}</span>
                <Sources sources={link.sources} resolveText={resolveText} />
              </li>
            ))}
          </ol>
          {mainline.dominantDriver === null ? null : (
            <div className="rooster-mainline__dominant">
              <b>{resolveText(`${BASE}.mainline.dominant`)}</b>
              <span>{mainline.dominantDriver.text}</span>
              <Sources sources={mainline.dominantDriver.sources} resolveText={resolveText} />
            </div>
          )}
          {mainline.impacts.length === 0 ? null : (
            <div className="rooster-mainline__impacts">
              {mainline.impacts.map((impact) => (
                <div key={impact.instrument} className="rooster-mainline__impact">
                  {resolveText(`${BASE}.mainline.impact`, { asset: impact.instrument.toUpperCase(), text: impact.text })}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
