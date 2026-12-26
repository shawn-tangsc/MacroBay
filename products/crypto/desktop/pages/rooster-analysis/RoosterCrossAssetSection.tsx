import type { ReactElement } from 'react'

import type { RoosterChartsView, RoosterDomainChartView, RoosterDomainSeriesView, RoosterReadingsView } from '../../shared/rooster/roosterAnalysis'
import { RoosterSparkline, type RoosterTone } from './RoosterChartParts'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function seriesTone(series: RoosterDomainSeriesView): RoosterTone {
  if (series.points.length < 2) return 'neutral'
  const first = series.points[0]?.value ?? 0
  const last = series.points[series.points.length - 1]?.value ?? 0
  return last > first ? 'up' : last < first ? 'down' : 'neutral'
}

function DomainCard({ domain, resolveText }: Readonly<{ domain: RoosterDomainChartView; resolveText: ResolveText }>): ReactElement {
  return (
    <div className="rooster-domain-card">
      <div className="rooster-domain-card__title">{domain.label}</div>
      {domain.state !== 'available' ? (
        <div className="rooster-panel__missing">
          {resolveText(`${BASE}.domains.missing`, {
            reason: domain.reasonText ?? resolveText(`${BASE}.domains.noReason`)
          })}
        </div>
      ) : domain.series.length === 0 ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.empty`)}</div>
      ) : (
        <div className="rooster-domain-card__series">
          {domain.series.map((series) => (
            <div className="rooster-domain-series" key={series.key}>
              <div className="rooster-domain-series__head">
                <b>{series.label}</b>
                {series.valueText === null ? null : <span>{series.valueText}</span>}
              </div>
              {series.windowLabel === null ? null : <div className="rooster-domain-series__window">{series.windowLabel}</div>}
              {series.state === 'available' && series.points.length >= 2 ? (
                <RoosterSparkline points={series.points} tone={seriesTone(series)} />
              ) : (
                <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.missing`, { reason: series.reasonText ?? resolveText(`${BASE}.domains.noReason`) })}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="rooster-panel__source">
        {resolveText(`${BASE}.domains.source`, {
          source: domain.sourceLabel ?? resolveText(`${BASE}.common.frozenSource`)
        })}
      </div>
    </div>
  )
}

export function RoosterCrossAssetSection({ charts, readings, resolveText }: Readonly<{
  charts: RoosterChartsView
  readings?: RoosterReadingsView
  resolveText: ResolveText
}>): ReactElement {
  const calendar = readings?.state === 'available'
    ? readings.domains.find((domain) => /calendar|日程/iu.test(`${domain.domain} ${domain.label}`))
    : undefined
  return (
    <section className="rooster-panel rooster-domains">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.domains.title`)}</h2>
          <span className="rooster-panel__meta">{resolveText(`${BASE}.domains.sub`)}</span>
        </div>
      </div>
      {/* state-ternary: reviewed — 两侧都是同一块跨资产走势的状态分支，读不到时不画序列列表 */}
      {charts.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.common.notAvailable`)}</div>
      ) : (
        <div className="rooster-domain-grid">
          {charts.domains.map((domain) => (
            <DomainCard key={domain.domain} domain={domain} resolveText={resolveText} />
          ))}
          {calendar === undefined ? null : (
            <div className="rooster-domain-card">
              <div className="rooster-domain-card__title">{calendar.label}</div>
              {/* state-ternary: reviewed — 日程按读数域状态分别画列表或缺失说明，缺失原因来自读模型 */}
              {calendar.state !== 'available' ? (
                <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.missing`, { reason: calendar.reasonText ?? resolveText(`${BASE}.domains.noReason`) })}</div>
              ) : calendar.items.length === 0 ? (
                <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.empty`)}</div>
              ) : (
                <div className="rooster-domain-card__series">
                  {calendar.items.map((item) => (
                    <div className="rooster-domain-series" key={item.key}>
                      <div className="rooster-domain-series__head">
                        <b>{item.label}</b>
                        <span>{item.value}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
