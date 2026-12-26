import type { ReactElement } from 'react'

import type { RoosterChartsView, RoosterDomainChartView, RoosterDomainSeriesView, RoosterReadingsView } from '../../shared/rooster/roosterAnalysis'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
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
      {domain.series.length === 0 ? (
        domain.state !== 'available' ? (
          <div className="rooster-panel__missing">
            {resolveText(`${BASE}.domains.missing`, {
              reason: domain.reasonText ?? resolveText(`${BASE}.domains.noReason`)
            })}
          </div>
        ) : (
          <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.empty`)}</div>
        )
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
                <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.seriesMissing`)}</div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="rooster-panel__source">
        {resolveText(`${BASE}.domains.source`, {
          source: domain.sourceLabel ?? resolveText(`${BASE}.common.sourceMissing`)
        })}
      </div>
    </div>
  )
}

function CalendarCard({ calendar, resolveText }: Readonly<{
  calendar: Extract<RoosterReadingsView, { state: 'available' }>['domains'][number]
  resolveText: ResolveText
}>): ReactElement {
  const time = useRoosterTime()
  const groups = new Map<string, Readonly<{ metric: string; value: string }>[]>()
  for (const item of calendar.items) {
    const at = item.key.indexOf(':')
    const metric = at < 0 ? item.key : item.key.slice(0, at)
    const subject = at < 0 ? '' : item.key.slice(at + 1)
    const list = groups.get(subject) ?? []
    list.push({ metric, value: item.value })
    groups.set(subject, list)
  }
  const rows = [...groups.entries()].map(([subject, items]) => {
    const read = (metric: string): string | undefined => items.find((item) => item.metric === metric)?.value
    const rawTime = read('scheduled-at')
    const parsed = rawTime === undefined ? NaN : Date.parse(rawTime)
    const when = Number.isFinite(parsed) ? time.compact(rawTime as string) : (read('scheduled-date') ?? '')
    const importance = read('importance')
    const tier = importance === 'high' || importance === 'medium' || importance === 'low'
      ? resolveText(`${BASE}.calendar.tier.${importance}`)
      : importance ?? ''
    return {
      key: subject,
      when,
      name: read('event-name') ?? subject,
      tier,
      source: calendar.items.find((item) => item.key.endsWith(`:${subject}`))?.sourceLabel ?? null
    }
  })
  return (
    <div className="rooster-domain-card">
      <div className="rooster-domain-card__title">{calendar.label}</div>
      {/* state-ternary: reviewed — 日程按读数域状态分别画列表或缺失说明，缺失原因来自读模型 */}
      {calendar.state !== 'available' ? (
        <div className="rooster-panel__missing">
          {resolveText(`${BASE}.domains.missing`, { reason: calendar.reasonText ?? resolveText(`${BASE}.domains.noReason`) })}
        </div>
      ) : rows.length === 0 ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.domains.empty`)}</div>
      ) : (
        <ul className="rooster-calendar">
          {rows.map((row) => (
            <li key={row.key} className="rooster-calendar__row">
              <span className="rooster-panel__meta">{row.when}</span>
              <b>{row.name}</b>
              {row.tier === '' ? null : <span className="rooster-panel__meta">{row.tier}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="rooster-panel__source">
        {resolveText(`${BASE}.calendar.source`, { source: rows[0]?.source ?? resolveText(`${BASE}.common.sourceMissing`) })}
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
            <CalendarCard calendar={calendar} resolveText={resolveText} />
          )}
        </div>
      )}
    </section>
  )
}
