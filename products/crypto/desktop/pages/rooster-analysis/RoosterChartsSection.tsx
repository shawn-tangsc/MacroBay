import { useState, type ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'
import { Segmented } from '@platform/ui/components/segmented'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterChartsView } from '../../shared/rooster/roosterAnalysis'
import { RoosterPriceLine } from './RoosterChartParts'
import { formatRoosterPrice, useRoosterTime } from '../../shared/rooster/roosterFormat'

const BASE = 'pages.roosterAnalysis'
type Range = '24h' | '7d'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export function RoosterChartsSection({ charts, resolveText }: Readonly<{
  charts: RoosterChartsView
  resolveText: ResolveText
}>): ReactElement {
  const locale = useShellLanguage()
  const time = useRoosterTime()
  const [range, setRange] = useState<Range>('24h')
  const sourceLabels = charts.state === 'available'
    ? charts.price.map((chart) => chart.ranges[range].sourceLabel).filter((label): label is string => label !== null && label !== '')
    : []
  const sourceLabel = sourceLabels.length === 0
    ? resolveText(`${BASE}.common.sourceMissing`)
    : [...new Set(sourceLabels)].join(resolveText(`${BASE}.common.separator`))
  const sub = resolveText(`${BASE}.chart.subWithSource`, {
    source: sourceLabel,
    time: charts.state === 'available' && charts.asOf !== null
      ? time.time(charts.asOf)
      : resolveText(`${BASE}.common.dash`)
  })
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.chart.title`)}
          {helpTrigger({ lines: [sub, resolveText(`${BASE}.chart.note`), resolveText(`${BASE}.chart.note7`)] })}
        </h2>
        <Segmented
          ariaLabelKey={`${BASE}.chart.title`}
          value={range}
          items={[
            { value: '24h', labelKey: `${BASE}.chart.24h` },
            { value: '7d', labelKey: `${BASE}.chart.7d` }
          ]}
          onChange={(next) => { setRange(next === '7d' ? '7d' : '24h') }}
          resolveText={resolveText}
        />
      </div>
      <div className="panel-b">
        {charts.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.common.notAvailable`)}</div>
        ) : (
          <div className="charts">
            {charts.price.map((chart) => {
              const series = chart.ranges[range]
              const missing = series.state !== 'available' || series.points.length < 2
              const first = series.points[0]
              const last = series.points[series.points.length - 1]
              return (
                <div className="chart-card" key={chart.instrument}>
                  <div className="ch-head">
                    <b>{chart.symbol}</b>
                    {chart.startPrice === null ? null : (
                      <span className="meta">{resolveText(`${BASE}.call.price`)} {formatRoosterPrice(chart.startPrice, locale)}</span>
                    )}
                  </div>
                  {missing ? (
                    <div className="miss">{resolveText(`${BASE}.chart.noSeries`)}</div>
                  ) : (
                    <>
                      <RoosterPriceLine
                        points={series.points}
                        upper={chart.upper?.price ?? null}
                        lower={chart.lower?.price ?? null}
                        instrument={chart.instrument}
                        ariaLabel={resolveText(`${BASE}.chart.aria`, {
                          asset: chart.symbol,
                          range: resolveText(`${BASE}.chart.${range}`)
                        })}
                      />
                      <div className="chart-axis">
                        <span>{first === undefined ? '' : resolveText(`${BASE}.chart.start`, { time: time.compact(first.at) })}</span>
                        <span>{last === undefined ? '' : resolveText(`${BASE}.chart.end`, { time: time.compact(last.at) })}</span>
                      </div>
                      <div className="legend">
                        {chart.upper === null
                          ? <span>{resolveText(`${BASE}.chart.upperMissing`)}</span>
                          : <span className="u"><span className="sw" />{resolveText(`${BASE}.chart.upper`, { value: formatRoosterPrice(chart.upper.price, locale) })}</span>}
                        {chart.lower === null
                          ? <span>{resolveText(`${BASE}.chart.lowerMissing`)}</span>
                          : <span className="d"><span className="sw" />{resolveText(`${BASE}.chart.lower`, { value: formatRoosterPrice(chart.lower.price, locale) })}</span>}
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
