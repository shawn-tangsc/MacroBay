import type { ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

import type {
  RoosterChartPoint,
  RoosterChartsView,
  RoosterDomainChartView,
  RoosterDomainSeriesView,
  RoosterReadingsView
} from '../../shared/rooster/roosterAnalysis'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

type DomainItemView = Readonly<{
  key: string
  name: string
  value: string
  window: string | null
  tag: string | null
  tagTitle: string | null
  points: readonly RoosterChartPoint[]
  missing: boolean
  noteOnly: boolean
  reason: string
  bars: boolean
}>

function designWindow(resolveText: ResolveText, code: string, fallback: string | null): string | null {
  const text = resolveText(`${BASE}.domains.windows.${code}`)
  return text === '' ? fallback : text
}

function DomainSpark({ points, bars }: Readonly<{ points: readonly RoosterChartPoint[]; bars: boolean }>): ReactElement | null {
  if (points.length < 2) return null
  const w = 240
  const h = 44
  const values = points.map((point) => point.value)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const range = hi - lo || 1
  const top = 4
  const span = 36
  const zero = lo < 0 && hi > 0 ? top + ((hi - 0) / range) * span : null
  if (bars) {
    const mid = h / 2
    const max = Math.max(...values.map((value) => Math.abs(value))) || 1
    const gap = w / values.length
    const bw = gap * 0.62
    return (
      <svg className="dom-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <line className="dom-zero" vectorEffect="non-scaling-stroke" x1="0" y1={mid} x2={w} y2={mid} />
        {values.map((value, index) => {
          const bh = (Math.abs(value) / max) * (mid - 3)
          return <rect key={index} className={value >= 0 ? 'dom-bar-up' : 'dom-bar-down'} x={index * gap + (gap - bw) / 2} width={bw} y={value >= 0 ? mid - bh : mid} height={bh} opacity="0.85" />
        })}
      </svg>
    )
  }
  const step = w / (points.length - 1)
  const scaled = values
    .map((value, index) => `${(index * step).toFixed(1)},${(top + ((value - lo) / range) * span).toFixed(1)}`)
    .join(' ')
  const first = values[0] ?? 0
  const last = values[values.length - 1] ?? 0
  const tone = last > first ? 'up' : last < first ? 'down' : 'flat'
  return (
    <svg className="dom-svg" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {zero === null ? null : <line className="dom-zero" vectorEffect="non-scaling-stroke" x1="0" y1={zero.toFixed(1)} x2={w} y2={zero.toFixed(1)} />}
      <polyline className={`dom-line-path ${tone}`} fill="none" strokeWidth="1.6" vectorEffect="non-scaling-stroke" points={scaled} />
    </svg>
  )
}

function seriesItemOf(
  series: RoosterDomainSeriesView,
  fallbackName: string,
  resolveText: ResolveText,
  bars: boolean
): DomainItemView {
  const code = series.key.split('-').at(-1) ?? ''
  const window = designWindow(resolveText, code, series.windowLabel)
  const dash = resolveText(`${BASE}.common.dash`)
  const missing = series.state !== 'available' || series.points.length < 2
  const hasReading = series.valueText !== null
  const reason = !hasReading
    ? resolveText(`${BASE}.domains.missing`, { reason: series.reasonText ?? resolveText(`${BASE}.domains.noReason`) })
    : resolveText(`${BASE}.domains.seriesMissing`)
  return {
    key: series.key,
    name: series.label === '' ? fallbackName : series.label,
    value: series.valueText ?? dash,
    window,
    tag: series.tag ?? null,
    tagTitle: series.tagTitle ?? null,
    points: series.points,
    missing,
    noteOnly: missing && hasReading,
    reason,
    bars
  }
}

function missingItemOf(key: string, name: string, window: string | null, resolveText: ResolveText): DomainItemView {
  return {
    key: `missing-${key}`,
    name,
    value: resolveText(`${BASE}.common.dash`),
    window,
    tag: null,
    tagTitle: null,
    points: [],
    missing: true,
    noteOnly: false,
    reason: resolveText(`${BASE}.domains.missing`, { reason: resolveText(`${BASE}.domains.noReason`) }),
    bars: false
  }
}

function readingOnlyItemOf(
  key: string,
  name: string,
  window: string | null,
  value: string | null,
  resolveText: ResolveText
): DomainItemView {
  if (value === null || value === '') return missingItemOf(key, name, window, resolveText)
  return {
    key: `reading-${key}`,
    name,
    value,
    window,
    tag: null,
    tagTitle: null,
    points: [],
    missing: true,
    noteOnly: true,
    reason: resolveText(`${BASE}.domains.seriesMissing`),
    bars: false
  }
}

function seriesOrReadingItemOf(
  domains: ReadonlyMap<string, RoosterDomainChartView>,
  domain: string,
  seriesKey: string,
  nameKey: string,
  windowCode: string,
  readingValue: string | null,
  resolveText: ResolveText
): DomainItemView {
  const fallbackName = resolveText(`${BASE}.domains.items.${nameKey}`)
  const series = domains.get(domain)?.series.find((entry) => entry.key === seriesKey)
  if (series !== undefined) return seriesItemOf(series, fallbackName, resolveText, false)
  return readingOnlyItemOf(nameKey, fallbackName, designWindow(resolveText, windowCode, null), readingValue, resolveText)
}

function domainItems(
  domains: ReadonlyMap<string, RoosterDomainChartView>,
  domain: string,
  nameKey: string,
  windowCode: string,
  resolveText: ResolveText,
  bars = false
): readonly DomainItemView[] {
  const entry = domains.get(domain)
  const fallbackName = resolveText(`${BASE}.domains.items.${nameKey}`)
  if (entry === undefined || entry.series.length === 0) {
    return [missingItemOf(nameKey, fallbackName, designWindow(resolveText, windowCode, null), resolveText)]
  }
  return entry.series.map((series) => seriesItemOf(series, fallbackName, resolveText, bars))
}

function sourceOf(
  domains: ReadonlyMap<string, RoosterDomainChartView>,
  keys: readonly string[],
  resolveText: ResolveText
): string {
  const missing = resolveText(`${BASE}.common.sourceMissing`)
  const labels = keys.flatMap((key) => {
    const label = domains.get(key)?.sourceLabel
    return label === undefined || label === null || label === '' ? [] : [label]
  })
  const unique = [...new Set(labels)]
  return unique.length === 0 ? missing : unique.join(resolveText(`${BASE}.common.separator`))
}

function DomCard({ title, items, source, resolveText }: Readonly<{
  /** 单图卡的图名已经写在 item 行（如「美元指数」），不再重复画组标题；多图卡才有分组标题。 */
  title?: string
  items: readonly DomainItemView[]
  source: string
  resolveText: ResolveText
}>): ReactElement {
  return (
    <div className="dom-card">
      {title === undefined || title === '' ? null : <div className="dom-title">{title}</div>}
      <div className="dom-items" data-n={items.length}>
        {items.map((item) => (
          <div className="dom-item" key={item.key}>
            <div className="dom-h">
              <b title={item.name}>{item.name}</b>
              <span className="dom-v">{item.value}</span>
            </div>
            {item.window === null && item.tag === null ? null : (
              <div className="dom-meta">
                {item.window === null ? null : <span className="dom-window" title={item.window}>{item.window}</span>}
                {item.tag === null ? null : <span className="dom-tag" title={item.tagTitle ?? undefined}>{item.tag}</span>}
              </div>
            )}
            {item.missing
              ? item.noteOnly
                ? <div className="dom-note">{item.reason}</div>
                : <div className="miss">{item.reason}</div>
              : <DomainSpark points={item.points} bars={item.bars} />}
          </div>
        ))}
      </div>
      <div className="src">{resolveText(`${BASE}.domains.source`, { source })}</div>
    </div>
  )
}

function CalendarCard({ calendar, resolveText }: Readonly<{
  calendar: Extract<RoosterReadingsView, { state: 'available' }>['domains'][number] | null
  resolveText: ResolveText
}>): ReactElement {
  const time = useRoosterTime()
  const groups = new Map<string, Readonly<{ metric: string; value: string }>[]>()
  for (const item of calendar?.items ?? []) {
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
      importance: importance ?? '',
      source: calendar?.items.find((item) => item.key.endsWith(`:${subject}`))?.sourceLabel ?? null
    }
  })
  return (
    <div className="dom-card dom-cal">
      <div className="dom-title">{resolveText(`${BASE}.domains.items.calendar`)}</div>
      {/* state-ternary: reviewed — 日程按读数域状态分别画时间轴或缺失说明，缺失原因来自读模型 */}
      {calendar === null ? (
        <div className="miss">{resolveText(`${BASE}.common.notAvailable`)}</div>
      ) : calendar.state !== 'available' ? (
        <div className="miss">{resolveText(`${BASE}.domains.missing`, { reason: calendar.reasonText ?? resolveText(`${BASE}.domains.noReason`) })}</div>
      ) : rows.length === 0 ? (
        <div className="miss">{resolveText(`${BASE}.domains.empty`)}</div>
      ) : (
        <ol className="cal-list">
          {rows.map((row) => (
            <li key={row.key} className="cal-ev" data-tier={row.importance}>
              <span className="cal-time">{row.when}</span>
              <span className="cal-name">{row.name}</span>
              {row.tier === '' ? null : <span className="cal-tier">{row.tier}</span>}
            </li>
          ))}
        </ol>
      )}
      <div className="src">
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
  const domains = new Map<string, RoosterDomainChartView>()
  if (charts.state === 'available') for (const domain of charts.domains) domains.set(domain.domain, domain)
  const calendar = readings?.state === 'available'
    ? readings.domains.find((domain) => /calendar|日程/iu.test(`${domain.domain} ${domain.label}`))
    : undefined
  const readingValueOf = (metric: string, subject: string): string | null => {
    if (readings?.state !== 'available') return null
    for (const domain of readings.domains) {
      const item = domain.items.find((entry) => entry.key === `${metric}:${subject}`)
      if (item !== undefined) return item.value
    }
    return null
  }
  const cardTitle = (key: string): string => resolveText(`${BASE}.more.evidence.cards.${key}`)
  const itemTitle = (key: string): string => resolveText(`${BASE}.domains.items.${key}`)
  const rates = (
    <DomCard
      title={cardTitle('rates')}
      source={sourceOf(domains, ['ust10'], resolveText)}
      resolveText={resolveText}
      items={[
        seriesOrReadingItemOf(domains, 'ust10', 'ust10-real-30d', 'real', '30d', readingValueOf('us-10y-real-yield', 'us-treasury'), resolveText),
        seriesOrReadingItemOf(domains, 'ust10', 'ust10-30d', 'ust10', '30d', readingValueOf('us-10y-yield', 'us-treasury'), resolveText),
        seriesOrReadingItemOf(domains, 'ust10', 'ust10-spread-30d', 'spread', '30d', readingValueOf('us-10y-2y-term-spread', 'us-treasury'), resolveText)
      ]}
    />
  )
  const trio = (
    <div className="dom-trio">
      <DomCard source={sourceOf(domains, ['dxy'], resolveText)} resolveText={resolveText} items={domainItems(domains, 'dxy', 'dxy', '7d', resolveText)} />
      <DomCard source={sourceOf(domains, ['gold'], resolveText)} resolveText={resolveText} items={domainItems(domains, 'gold', 'gold', '7d', resolveText)} />
      <DomCard source={sourceOf(domains, ['ndx'], resolveText)} resolveText={resolveText} items={domainItems(domains, 'ndx', 'ndx', '7d', resolveText)} />
    </div>
  )
  const flow = (
    <DomCard
      title={cardTitle('funds')}
      source={sourceOf(domains, ['etf', 'stablecoin'], resolveText)}
      resolveText={resolveText}
      items={[
        ...domainItems(domains, 'etf', 'etf', '20d', resolveText, true),
        ...domainItems(domains, 'stablecoin', 'stable', '30d', resolveText)
      ]}
    />
  )
  const deriv = (
    <DomCard
      title={cardTitle('derivatives')}
      source={sourceOf(domains, ['funding', 'oi', 'liquidation'], resolveText)}
      resolveText={resolveText}
      items={[
        ...domainItems(domains, 'funding', 'fund', '7d', resolveText),
        ...domainItems(domains, 'oi', 'oi', '7d', resolveText),
        ...domainItems(domains, 'liquidation', 'liq', '24h', resolveText)
      ]}
    />
  )
  const sent = (
    <DomCard
      title={cardTitle('sentiment')}
      source={sourceOf(domains, ['feargreed', 'skew', 'dvol'], resolveText)}
      resolveText={resolveText}
      items={[
        ...domainItems(domains, 'feargreed', 'fg', '30d', resolveText),
        ...domainItems(domains, 'skew', 'skew', '7d', resolveText),
        ...domainItems(domains, 'dvol', 'vol', '7d', resolveText)
      ]}
    />
  )
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.domains.title`)}
          {helpTrigger({ text: resolveText(`${BASE}.domains.sub`) })}
        </h2>
      </div>
      <div className="panel-b">
        {charts.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.common.notAvailable`)}</div>
        ) : (
          <div className="domains">
            {rates}
            {trio}
            <div className="dom-pair">
              {flow}
              <CalendarCard calendar={calendar ?? null} resolveText={resolveText} />
            </div>
            {deriv}
            {sent}
          </div>
        )}
      </div>
    </section>
  )
}
