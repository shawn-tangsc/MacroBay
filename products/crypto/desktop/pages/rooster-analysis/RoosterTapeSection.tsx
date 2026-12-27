import type { ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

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
    : resolveText(`${BASE}.common.notAvailable`)
  const source = tape.state === 'available'
    ? resolveText(`${BASE}.tape.source`, { source: tape.sourceLabel ?? resolveText(`${BASE}.common.sourceMissing`) })
    : null
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.tape.title`)}
          {helpTrigger({ lines: source === null ? [sub] : [sub, source] })}
        </h2>
      </div>
      <div className="panel-b">
        {tape.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.common.notAvailable`)}</div>
        ) : (
          <div className="tape">
            {tape.tiles.map((tile) => (
              <div className="tape-card" key={tile.key}>
                <div className="th">
                  <span className="th-name" title={tile.label}>{tile.label}</span>
                  {tile.tag === undefined || tile.tag === null || tile.tag === '' ? null : (
                    <span className="dom-tag" title={tile.tagTitle ?? undefined}>{tile.tag}</span>
                  )}
                </div>
                <div className="tv">
                  <b>{tile.state === 'available' ? tile.valueText : resolveText(`${BASE}.common.dash`)}</b>
                  {tile.state === 'available' && tile.changeText !== null ? (
                    <span className={`chg ${tile.tone === 'down' ? 'downc' : tile.tone === 'up' ? 'up' : ''}`}>{tile.changeText}</span>
                  ) : null}
                </div>
                {tile.state === 'available' ? (
                  <RoosterSparkline points={tile.points} tone={tile.tone} />
                ) : (
                  <div className="src">{tile.reasonText ?? resolveText(`${BASE}.tape.missing`)}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
