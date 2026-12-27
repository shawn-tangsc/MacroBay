import { Fragment, type ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

import type { RoosterMainlineView } from '../../shared/rooster/roosterAnalysis'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export function RoosterMainlineSection({ mainline, resolveText }: Readonly<{
  mainline: RoosterMainlineView
  resolveText: ResolveText
}>): ReactElement {
  const separator = resolveText(`${BASE}.common.separator`)
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.mainline.title`)}
          {helpTrigger({ text: resolveText(`${BASE}.mainline.sub`) })}
        </h2>
      </div>
      <div className="panel-b">
        {mainline.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.mainline.unavailable`)}</div>
        ) : (
          <>
            <ol className="chain">
              {mainline.links.map((link, index) => (
                <Fragment key={index}>
                  {index === 0 ? null : <li className="arr" aria-hidden="true">→</li>}
                  <li className={`node${mainline.dominantDriver !== null && mainline.dominantDriver.text === link.text ? ' dom' : ''}`}>
                    {link.domain === null ? null : (
                      <span className="domn">
                        {link.domain}
                        {mainline.dominantDriver !== null && mainline.dominantDriver.text === link.text
                          ? resolveText(`${BASE}.mainline.dominantTag`)
                          : ''}
                      </span>
                    )}
                    <span className="txt">{link.text}</span>
                    {link.sources.length === 0 ? null : <span className="src">{link.sources.join(separator)}</span>}
                  </li>
                </Fragment>
              ))}
            </ol>
            {mainline.dominantDriver === null ? null : (
              <div className="dom-line">
                <b>{resolveText(`${BASE}.mainline.dominant`)}{resolveText(`${BASE}.common.colon`)}</b>
                {mainline.dominantDriver.text}
              </div>
            )}
            {mainline.impacts.length === 0 ? null : (
              <div className="impact">
                {mainline.impacts.map((impact) => (
                  <div className="row" key={impact.instrument}>
                    {resolveText(`${BASE}.mainline.impact`, { asset: impact.instrument.toUpperCase(), text: impact.text })}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
