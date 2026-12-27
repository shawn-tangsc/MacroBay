/**
 * 酉鸡 · 产品读模型：读数卡 / 图表 / 盘中异动映射。
 */
import { intradayAnomalyLinesOf, type ConditionSentenceLanguage } from '@capabilities/market-open'
import type { RecordRevision } from '@capabilities/market-open'

import type {
  RoosterChartsView,
  RoosterDomainChartView,
  RoosterEvidenceCardView,
  RoosterIntradayReviewView,
  RoosterIntradayView,
  RoosterReadingsView,
  RoosterReadingItemView,
  RoosterTapeTileView,
  RoosterTapeView
} from '../shared/rooster/roosterAnalysis'
import { resolveProductTextKey } from '../shared/i18n/productTextTable'
import {
  formatNumber,
  mapState,
  TAPE_LABEL,
  toPoints,
  type AnomalyShape,
  type ChartBlockShape,
  type ChartSeriesShape,
  type IntradayReviewViewShape,
  type ReadingsBlockShape
} from './roosterReadModelShapes'
import {
  CARD_DOMAIN,
  cardKeyOf,
  chartSourceLabelOf,
  chartDomainLabel,
  chartSeriesLabel,
  chartWindowLabel,
  readingValueTextOf,
  reasonTextOf,
  reasonTextOfState,
  readingsDomainLabel,
  readingsMetricLabel,
  readingsSubjectLabel,
  textOf,
  type EvidenceCardKey
} from './roosterReadModelLabels'
import {
  differenceLastTwo,
  fearGreedBandLabelOf,
  flagTagOf,
  flagTagTitleOf,
  formatBp,
  formatChange24h,
  formatFearGreed,
  formatFundingRate,
  formatIndexValue,
  formatPercent,
  formatPp,
  formatUsdCompact,
  formatUsdFlow,
  formatUsdSigned,
  formatTotal24h,
  formatVolPoints,
  latestReadingNumber,
  latestReadingString,
  percentChange24h,
  type ReadingItemLike
} from './roosterReadModelFormat'
import { difference24hOverDay, percentChange24hOverDay } from './roosterTapeChange'

export function mapReadings(
  readings: ReadingsBlockShape | null,
  reasonCode: string,
  language: ConditionSentenceLanguage,
  sourceByRef: ReadonlyMap<string, string>
): RoosterReadingsView {
  if (readings === null) return { state: 'unavailable', reasonCode }
  const sourceMissing = textOf(language, 'pages.roosterAnalysis.common.sourceMissing', '')
  const itemViewOf = (item: ReadingsBlockShape['domains'][number]['items'][number]): RoosterReadingItemView => {
    const labelKeyText = item.labelKey === undefined ? '' : resolveProductTextKey(language, item.labelKey)
    const metricLabel = readingsMetricLabel(item.metric, language)
    const subjectLabel = readingsSubjectLabel(item.subject, language)
    const label = labelKeyText !== ''
      ? labelKeyText
      : subjectLabel === '' ? metricLabel : `${metricLabel} · ${subjectLabel}`
    const resolvedSource = item.factRef === undefined ? undefined : sourceByRef.get(item.factRef)
    return {
      key: `${item.metric}:${item.subject}`,
      label,
      value: readingValueTextOf(item, language),
      observedAt: item.observedAt ?? null,
      sourceLabel: resolvedSource ?? sourceMissing,
      state: 'available' as const
    }
  }
  const domains = readings.domains.map((domain) => ({
    domain: domain.domain,
    label: readingsDomainLabel(domain.domain, language),
    state: mapState(domain.state),
    ...(mapState(domain.state) === 'available' ? {} : { reasonText: reasonTextOfState(mapState(domain.state), language) }),
    items: domain.items.map(itemViewOf)
  }))
  const NEW_CARD_DOMAIN: Readonly<Record<EvidenceCardKey, string>> = {
    rates: 'rates', usd: 'usd', gold: 'gold', ndx: 'nasdaq', derivatives: 'funding', funds: 'capital', sentiment: 'sentiment', other: ''
  }
  const hasNewCards = readings.domains.some((domain) => ['rates', 'usd', 'gold', 'nasdaq'].includes(domain.domain))
  const cardOrder: readonly EvidenceCardKey[] = ['rates', 'usd', 'gold', 'ndx', 'derivatives', 'funds', 'sentiment', 'other']
  const cardLabel = (key: EvidenceCardKey): string => textOf(language, `pages.roosterAnalysis.more.evidence.cards.${key}`, key)
  let cards: readonly RoosterEvidenceCardView[]
  if (hasNewCards) {
    cards = cardOrder.filter((key) => key !== 'other').map((key) => {
      const source = domains.find((domain) => domain.domain === NEW_CARD_DOMAIN[key])
      const items = source === undefined ? [] : source.items
      const state = items.length > 0 ? 'available' : source === undefined ? 'missing' : source.state === 'available' ? 'empty' : source.state
      return {
        key,
        label: cardLabel(key),
        state,
        ...(state === 'available' ? {} : { reasonText: source?.reasonText ?? reasonTextOfState(state, language) }),
        items
      }
    })
  } else {
    const cardItems = new Map<EvidenceCardKey, RoosterReadingItemView[]>()
    for (const domain of readings.domains) {
      for (const item of domain.items) {
        const key = cardKeyOf(domain.domain, item)
        if (key === null) continue
        const list = cardItems.get(key) ?? []
        list.push(itemViewOf(item))
        cardItems.set(key, list)
      }
    }
    cards = cardOrder.flatMap((key): RoosterEvidenceCardView[] => {
      const items = cardItems.get(key) ?? []
      if (key === 'other' && items.length === 0) return []
      const domain = readings.domains.find((entry) => entry.domain === CARD_DOMAIN[key])
      const domainState = domain === undefined ? 'missing' : mapState(domain.state)
      const state = items.length > 0 ? 'available' : domainState === 'available' ? 'empty' : domainState
      return [{
        key,
        label: cardLabel(key),
        state,
        ...(state === 'available' ? {} : { reasonText: reasonTextOfState(state, language) }),
        items
      }]
    })
  }
  return { state: 'available', asOf: readings.asOf, domains, cards }
}

export function mapCharts(
  revision: RecordRevision,
  charts: ChartBlockShape | null,
  reasonCode: string,
  language: ConditionSentenceLanguage,
  timeZone: string,
  readingItems: readonly ReadingItemLike[] = []
): { charts: RoosterChartsView; tape: RoosterTapeView } {
  if (charts === null) {
    return {
      charts: { state: 'unavailable', reasonCode },
      tape: { state: 'unavailable', reasonCode }
    }
  }
  const sourceMissing = textOf(language, 'pages.roosterAnalysis.common.sourceMissing', '')
  const separator = textOf(language, 'pages.roosterAnalysis.common.separator', '; ')
  const joinSources = (labels: readonly (string | null)[]): string => {
    const resolved = [...new Set(labels.filter((label): label is string => label !== null && label !== ''))]
    return resolved.length === 0 ? sourceMissing : resolved.join(separator)
  }
  const priceCharts = revision.instruments.map((instrument) => {
    const find = (window: '24h' | '7d') => charts.series.find((series) => series.key === `${instrument.instrument}-${window}`)
    const mapRange = (series: ChartSeriesShape | undefined) => series === undefined
      ? { state: 'missing' as const, points: [], sourceLabel: sourceMissing, reasonCode: 'no-series' }
      : {
        state: mapState(series.state),
        points: toPoints(series.points),
        sourceLabel: chartSourceLabelOf(series, language, timeZone) ?? sourceMissing,
        ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode })
      }
    const levelsOf = (chartSeries: ChartSeriesShape | undefined): Readonly<{
      upper: { price: number; basis: string; observedAt: string } | null
      lower: { price: number; basis: string; observedAt: string } | null
    }> => {
      if (chartSeries === undefined || chartSeries.state !== 'available') return { upper: null, lower: null }
      const points = toPoints(chartSeries.points)
      if (points.length === 0) return { upper: null, lower: null }
      const range = chartSeries.key.endsWith('-7d') ? '7d' : '24h'
      let high = points[0]!
      let low = points[0]!
      for (const point of points) {
        if (point.value > high.value) high = point
        if (point.value < low.value) low = point
      }
      return {
        upper: { price: high.value, basis: range === '7d' ? '7d-high' : '24h-high', observedAt: high.at },
        lower: { price: low.value, basis: range === '7d' ? '7d-low' : '24h-low', observedAt: low.at }
      }
    }
    const series24 = find('24h')
    const series7 = find('7d')
    return {
      instrument: instrument.instrument,
      symbol: instrument.priceBasis.symbol,
      levels: { '24h': levelsOf(series24), '7d': levelsOf(series7) },
      startPrice: instrument.startPrice ?? null,
      ranges: { '24h': mapRange(series24), '7d': mapRange(series7) }
    }
  })
  const rawNumber = (metric: string, subject?: string): number | null => latestReadingNumber(readingItems, metric, subject)
  const rawString = (metric: string, subject?: string): string | null => latestReadingString(readingItems, metric, subject)
  const semanticValueOf = (key: string, state: RoosterDomainChartView['series'][number]['state'], points: readonly { at: string; value: number }[]): string | null => {
    const active = state === 'available' ? points : []
    const last = active[active.length - 1]
    switch (true) {
      case key === 'ust10-30d': {
        const value = rawNumber('us-10y-yield') ?? last?.value ?? null
        return value === null ? null : formatPercent(value, language, { digits: 2 })
      }
      case key === 'ust10-real-30d': {
        const value = rawNumber('us-10y-real-yield') ?? last?.value ?? null
        return value === null ? null : formatPercent(value, language, { digits: 2 })
      }
      case key === 'ust10-spread-30d': {
        const value = rawNumber('us-10y-2y-term-spread') ?? last?.value ?? null
        return value === null ? null : formatBp(value, language)
      }
      case key === 'dxy-7d': {
        const value = rawNumber('dollar-index-level') ?? last?.value ?? null
        return value === null ? null : formatIndexValue(value, language, 2)
      }
      case key === 'gold-7d': {
        const value = rawNumber('gold-price-usd-oz') ?? last?.value ?? null
        return value === null ? null : formatIndexValue(value, language, 2)
      }
      case key === 'ndx-7d':
        return last === undefined ? null : formatIndexValue(last.value, language, 2)
      case key.startsWith('funding-'): {
        const subject = key.includes('-btc-') ? 'BTC' : 'ETH'
        const value = last?.value ?? rawNumber('funding-rate-percent', subject)
        return value === null || value === undefined ? null : formatFundingRate(value, language)
      }
      case key.startsWith('oi-'): {
        const subject = key.includes('-btc-') ? 'BTC' : 'ETH'
        const value = rawNumber('open-interest-change-24h-pct', subject) ?? percentChange24h(active)
        return value === null ? null : formatChange24h(formatPercent(value, language, { digits: 2, signed: true }), language)
      }
      case key.startsWith('liquidation-'): {
        if (active.length > 0) return formatTotal24h(formatUsdCompact(active.reduce((sum, point) => sum + point.value, 0), language), language)
        const subject = key.includes('-btc-') ? 'BTC' : 'ETH'
        const long = rawNumber('liquidation-long-usd-24h', subject)
        const short = rawNumber('liquidation-short-usd-24h', subject)
        if (long === null && short === null) return null
        return formatTotal24h(formatUsdCompact((long ?? 0) + (short ?? 0), language), language)
      }
      case key.startsWith('etf-'): {
        const subject = key.includes('-btc-') ? 'BTC' : 'ETH'
        const value = last?.value ?? rawNumber('etf-net-flow-usd', subject)
        return value === null || value === undefined ? null : formatUsdFlow(value, language)
      }
      case key.startsWith('stablecoin-'): {
        const value = differenceLastTwo(active) ?? rawNumber('change-1d-usd', 'stablecoins')
        return value === null ? null : formatChange24h(formatUsdSigned(value, language), language)
      }
      case key.startsWith('feargreed-'): {
        const value = last?.value ?? rawNumber('fear-greed-index', 'market')
        if (value === null || value === undefined) return null
        return formatFearGreed(value, fearGreedBandLabelOf(rawString('fear-greed-band', 'market'), language), language)
      }
      case key.startsWith('skew-'): {
        const value = last?.value ?? rawNumber('option-skew-risk-reversal-points', 'market')
        return value === null || value === undefined ? null : formatVolPoints(value, language)
      }
      case key.startsWith('dvol-'): {
        const subject = key.includes('-btc-') ? 'BTC' : 'ETH'
        const value = last?.value ?? rawNumber('dvol-index', subject)
        return value === null || value === undefined ? null : formatIndexValue(value, language, 1)
      }
      default:
        return null
    }
  }
  const domainMap = new Map<string, RoosterDomainChartView['series'][number][]>()
  const domainReason = new Map<string, string | undefined>()
  const domainSources = new Map<string, (string | null)[]>()
  for (const series of charts.series) {
    if (/^(btc|eth|sol|total|dom)-(24h|7d)$/u.test(series.key)) continue
    const domain = series.key.split('-')[0] ?? series.key
    const list = domainMap.get(domain) ?? []
    const sourceList = domainSources.get(domain) ?? []
    const state = mapState(series.state)
    const points = toPoints(series.points)
    const tag = flagTagOf(series.flags, language)
    const tagTitle = flagTagTitleOf(series.flags, language)
    list.push({
      key: series.key,
      label: chartSeriesLabel(series.key, domain, language),
      state,
      points,
      valueText: semanticValueOf(series.key, state, points),
      windowLabel: chartWindowLabel(series.key.split('-').at(-1) ?? '', language),
      ...(series.flags === undefined ? {} : { flags: series.flags }),
      ...(tag === null ? {} : { tag }),
      ...(tagTitle === null ? {} : { tagTitle }),
      ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode }),
      ...(state === 'available' ? {} : { reasonText: reasonTextOf(series.reasonCode, language) })
    })
    domainMap.set(domain, list)
    sourceList.push(chartSourceLabelOf(series, language, timeZone))
    domainSources.set(domain, sourceList)
    if (series.reasonCode !== undefined) domainReason.set(domain, series.reasonCode)
  }
  const domains: readonly RoosterDomainChartView[] = [...domainMap.entries()].map(([domain, series]) => ({
    domain,
    label: chartDomainLabel(domain, language),
    state: series.every((entry) => entry.state === 'available') ? 'available' : 'missing',
    series,
    sourceLabel: joinSources(domainSources.get(domain) ?? []),
    ...(domainReason.get(domain) === undefined ? {} : { reasonCode: domainReason.get(domain) }),
    ...(series.every((entry) => entry.state === 'available') ? {} : { reasonText: reasonTextOf(domainReason.get(domain), language) })
  }))
  const tiles: RoosterTapeTileView[] = []
  const tapeSources: (string | null)[] = []
  const pushTile = (key: string, series: ChartSeriesShape | undefined): void => {
    const points = series === undefined ? [] : toPoints(series.points)
    const state = series === undefined ? 'missing' : mapState(series.state)
    const last = points[points.length - 1]
    const first = points[0]
    const numericChange = (): number | null => {
      if (state !== 'available') return null
      switch (key) {
        case 'btc':
        case 'eth':
        case 'sol': {
          if (last === undefined || first === undefined || first.value === 0) return null
          return (last.value / first.value - 1) * 100
        }
        case 'ust10':
          return rawNumber('us-10y-yield-change-1d')
        case 'total':
          return percentChange24hOverDay(points, series?.changeBaseline)
        case 'dom':
          return difference24hOverDay(points, series?.changeBaseline)
        case 'dxy':
          return rawNumber('dollar-index-return-24h')
        case 'gold':
          return rawNumber('gold-return-24h')
        case 'ndx':
          return rawNumber('price-return-24h', 'QQQUSDT')
        default:
          return null
      }
    }
    const change = numericChange()
    const valueText = ((): string => {
      if (state !== 'available') return '—'
      const level = (metric: string, fallback?: number): number | null => rawNumber(metric) ?? fallback ?? null
      switch (key) {
        case 'ust10': {
          const value = level('us-10y-yield', last?.value)
          return value === null ? '—' : formatPercent(value, language, { digits: 2 })
        }
        case 'dxy': {
          const value = level('dollar-index-level', last?.value)
          return value === null ? '—' : formatIndexValue(value, language, 2)
        }
        case 'gold': {
          const value = level('gold-price-usd-oz', last?.value)
          return value === null ? '—' : formatIndexValue(value, language, 2)
        }
        case 'ndx':
          return last === undefined ? '—' : formatIndexValue(last.value, language, 2)
        case 'total':
          return last === undefined ? '—' : formatUsdCompact(last.value, language)
        case 'dom':
          return last === undefined ? '—' : formatPercent(last.value, language, { digits: 2 })
        default:
          return last === undefined ? '—' : formatNumber(last.value, language, 2)
      }
    })()
    const tag = flagTagOf(series?.flags, language)
    const tagTitle = flagTagTitleOf(series?.flags, language)
    if (series !== undefined) tapeSources.push(chartSourceLabelOf(series, language, timeZone))
    tiles.push({
      key,
      label: TAPE_LABEL[key]?.[language] ?? textOf(language, 'pages.roosterAnalysis.chartLabels.other', key),
      valueText,
      changeText: state !== 'available'
        ? null
        : change === null
          ? textOf(language, 'pages.roosterAnalysis.common.dash', '—')
          : key === 'ust10'
            ? formatBp(change, language, true)
            : key === 'dom'
              ? formatPp(change, language, true)
              : formatPercent(change, language, { digits: 2, signed: true }),
      tone: change === null ? 'neutral' : change > 0 ? 'up' : change < 0 ? 'down' : 'neutral',
      state,
      points,
      ...(series?.flags === undefined ? {} : { flags: series.flags }),
      ...(tag === null ? {} : { tag }),
      ...(tagTitle === null ? {} : { tagTitle }),
      ...(series?.reasonCode === undefined ? {} : { reasonCode: series.reasonCode }),
      ...(series === undefined || state !== 'available'
        ? { reasonText: reasonTextOf(series?.reasonCode ?? 'not-wired', language) }
        : {})
    })
  }
  for (const key of ['btc', 'eth', 'sol', 'total', 'dom', 'ndx', 'dxy', 'ust10', 'gold'] as const) {
    const series = key === 'btc' || key === 'eth'
      ? charts.series.find((entry) => entry.key === `${key}-24h`)
      : charts.series.find((entry) => entry.key.startsWith(`${key}-`))
    pushTile(key, series)
  }
  return {
    charts: { state: 'available', asOf: charts.asOf, price: priceCharts, domains },
    tape: { state: 'available', asOf: charts.asOf, sourceLabel: joinSources(tapeSources), tiles }
  }
}

export function mapIntraday(
  views: readonly IntradayReviewViewShape[] | null,
  count: number,
  reasonCode: string,
  language: ConditionSentenceLanguage,
  timeZone: string,
  options: Readonly<{
    fallbackChecked: boolean
    fallbackLastCheckedAt: string | null
    portChecked?: boolean
    portLastCheckedAt?: string | null
    uncheckedCategories?: readonly string[]
  }> = { fallbackChecked: false, fallbackLastCheckedAt: null }
): RoosterIntradayView {
  if (views === null) return { state: 'unavailable', reasonCode }
  const reviews: RoosterIntradayReviewView[] = []
  for (const review of views) {
    if (review.status !== 'succeeded' && review.status !== 'failed') continue
    if (review.status === 'failed') {
      reviews.push({
        reviewId: review.reviewId,
        triggeredAt: review.triggeredAt,
        anomalies: intradayAnomalyLinesOf(review.anomalies, language, timeZone),
        happened: '',
        implication: '',
        standing: [],
        watchNext: '',
        dataCutoff: review.dataCutoff ?? review.triggeredAt,
        status: 'failed',
        ...(review.failureCode === undefined ? {} : { failureCode: review.failureCode })
      })
      continue
    }
    const output = review.output
    if (output === undefined) continue
    reviews.push({
      reviewId: review.reviewId,
      triggeredAt: review.triggeredAt,
      anomalies: intradayAnomalyLinesOf(review.anomalies, language, timeZone),
      happened: output.happened.text,
      implication: output.implication.text,
      standing: output.standing.map((entry) => ({ instrument: entry.instrument, verdict: entry.value })),
      watchNext: output.watchNext.text,
      dataCutoff: review.dataCutoff ?? review.triggeredAt,
      status: 'succeeded'
    })
  }
  reviews.sort((left, right) => Date.parse(right.triggeredAt) - Date.parse(left.triggeredAt))
  const checked = options.portChecked ?? (reviews.length > 0 || count > 0 || options.fallbackChecked)
  const lastCheckedAt = options.portLastCheckedAt ?? reviews[0]?.triggeredAt ?? options.fallbackLastCheckedAt
  const uncheckedCategories = (options.uncheckedCategories ?? []).map((category) => {
    const key = category === 'macro' ? 'data' : category
    return textOf(language, `pages.roosterAnalysis.intraday.categories.${key}`, category)
  })
  return { state: 'available', checked, lastCheckedAt, uncheckedCategories, reviews }
}
