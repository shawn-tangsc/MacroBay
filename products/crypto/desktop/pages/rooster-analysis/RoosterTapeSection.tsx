import type { ReactElement } from 'react'

import type { RoosterTapeView } from '../../shared/rooster/roosterAnalysis'
import { RoosterSparkline } from './RoosterChartParts'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'

const BASE = 'pages.roosterAnalysis'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export function RoosterTapeSection({ tape, resolveText }: Readonly<{
  tape: RoosterTapeView
  resolveText: ResolveText
}>): ReactElement {
  const time = useRoosterTime()
  const sub = tape.state === 'available'
    ? resolveText(`${BASE}.tape.sub`, {
      count: tape.tiles.length,
      time: tape.asOf === null ? resolveText(`${BASE}.common.dash`) : time.time(tape.asOf)
    })
    : null
  return (
    <section className="rooster-panel rooster-tape">
      <div className="rooster-panel__head">
        <h2>{resolveText(`${BASE}.tape.title`)}</h2>
        {sub === null ? null : <span className="rooster-panel__meta">{sub}</span>}
      </div>
      {tape.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.common.notAvailable`)}</div>
      ) : (
        <div className="rooster-tape__grid">
          {tape.tiles.map((tile) => (
            <div className="rooster-tape__tile" key={tile.key}>
              <div className="rooster-tape__label">{tile.label}</div>
              {tile.state === 'available' ? (
                <>
                  <div className="rooster-tape__value">
                    <b>{tile.valueText}</b>
                    {tile.changeText === null ? null : (
                      <span className={`rooster-change rooster-change--${tile.tone}`}>{tile.changeText}</span>
                    )}
                  </div>
                  <RoosterSparkline points={tile.points} tone={tile.tone} />
                </>
              ) : (
                <div className="rooster-panel__missing">{resolveText(`${BASE}.tape.missing`)}</div>
              )}
            </div>
          ))}
        </div>
      )}
      {tape.state === 'available' ? (
        <div className="rooster-panel__source">
          {resolveText(`${BASE}.tape.source`, { source: tape.sourceLabel ?? resolveText(`${BASE}.common.sourceMissing`) })}
        </div>
      ) : null}
    </section>
  )
}
