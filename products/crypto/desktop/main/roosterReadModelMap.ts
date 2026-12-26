/**
 * 酉鸡 · 产品读模型：把读口数据映射成页面形状（定调 / 读数 / 图表 / 盘中异动）。
 */
import { conditionSentenceOf, intradayAnomalyLinesOf, verdictStatusOf, type ConditionLevelsForSentence, type ConditionSentenceLanguage } from '@capabilities/market-open/browser'
import type { RecordRevision } from '@capabilities/market-open/browser'

import type {
  RoosterCallView,
  RoosterChartPoint,
  RoosterChartsView,
  RoosterDomainChartView,
  RoosterIntradayReviewView,
  RoosterIntradayView,
  RoosterReadingsView,
  RoosterTapeTileView,
  RoosterTapeView
} from '../shared/rooster/roosterAnalysis'
import { resolveProductTextKey } from '../shared/i18n/productTextTable'
import {
  formatNumber,
  levelsOf,
  mapState,
  modelNoCallText,
  noCallCodeOf,
  TAPE_LABEL,
  toPoints,
  type AnomalyShape,
  type ChartBlockShape,
  type ChartSeriesShape,
  type InvalidationCheckShape,
  type InvalidationEventShape,
  type IntradayReviewViewShape,
  type ReadingsBlockShape
} from './roosterReadModelShapes'

export function textOf(language: ConditionSentenceLanguage, key: string, fallback: string): string {
  const text = resolveProductTextKey(language, key)
  return text === '' ? fallback : text
}

function chartDomainLabel(domain: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.chartLabels.domains.${domain}`, textOf(language, 'pages.roosterAnalysis.chartLabels.other', domain))
}

function chartWindowLabel(window: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.chartLabels.windows.${window}`, window)
}

function chartSeriesLabel(key: string, domain: string, language: ConditionSentenceLanguage): string {
  const direct = resolveProductTextKey(language, `pages.roosterAnalysis.chartLabels.series.${key}`)
  if (direct !== '') return direct
  const window = key.split('-').at(-1) ?? ''
  return `${chartDomainLabel(domain, language)} · ${chartWindowLabel(window, language)}`
}

export function readableSources(refs: readonly string[], language: ConditionSentenceLanguage): readonly string[] {
  if (refs.length === 0) return []
  const frozen = textOf(language, 'pages.roosterAnalysis.common.frozenSource', '')
  if (refs.every((ref) => /^f\d+$/u.test(ref))) return frozen === '' ? [] : [frozen]
  return refs.filter((ref) => !/^f\d+$/u.test(ref))
}

function directionLabel(direction: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.roosterAnalysis.dir.${direction}`, direction)
}

function fallbackChangeText(kind: 'hold' | 'flip', previousDirection: string | undefined, currentDirection: string, language: ConditionSentenceLanguage): string {
  if (kind === 'hold') return textOf(language, 'pages.roosterAnalysis.more.compare.holdFallback', '')
  if (previousDirection === undefined) return ''
  return textOf(language, 'pages.roosterAnalysis.more.compare.flipFallback', '')
    .replace('{previous}', directionLabel(previousDirection, language))
    .replace('{current}', directionLabel(currentDirection, language))
}

function readingsDomainLabel(domain: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.domain.${domain}`, domain)
}

function readingsMetricLabel(metric: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.metric.${metric}`, metric)
}

function readingsSubjectLabel(subject: string, language: ConditionSentenceLanguage): string {
  return textOf(language, `pages.intelligence.portal.analysisWorkspace.readableNames.subject.${subject}`, subject)
}

export function mapCalls(
  revision: RecordRevision,
  previous: RecordRevision | null,
  previousUnreadable: boolean,
  invalidations: readonly InvalidationEventShape[],
  checks: readonly InvalidationCheckShape[],
  language: ConditionSentenceLanguage,
  now: string
): readonly RoosterCallView[] {
  return revision.instruments.map((instrument): RoosterCallView => {
    const main = instrument.horizons.find((horizon) => horizon.horizon === '24h')
    const h7 = instrument.horizons.find((horizon) => horizon.horizon === '7d')
    const h30 = instrument.horizons.find((horizon) => horizon.horizon === '30d')
    if (main === undefined) throw new Error('market-open revision missing 24h horizon')
    const event = invalidations.find((entry) => entry.instrument === instrument.instrument && entry.horizon === '24h')
    const status = verdictStatusOf({
      expiresAt: main.expiresAt,
      invalidated: event !== undefined,
      now
    })
    const levels = levelsOf(instrument)
    const invalidation = main.invalidation.map((entry, index) => {
      const check = checks.find((candidate) => candidate.instrument === instrument.instrument && candidate.conditionIndex === index)
      const notYet = check?.reasonCode === 'close-not-yet' || check?.reasonCode === 'reading-not-yet'
      return {
        sentence: conditionSentenceOf(entry as never, levels, language),
        ...(check === undefined || notYet ? {} : {
          checkState: check.state === 'undetermined' ? 'undetermined' as const : 'pending' as const,
          ...(check.reasonCode === undefined ? {} : { checkReasonCode: check.reasonCode })
        })
      }
    })
    const triggeredCondition = event === undefined ? undefined : main.invalidation[event.conditionIndex]
    const triggered = event === undefined ? null : {
      triggeredAt: event.triggeredAt,
      sentence: triggeredCondition === undefined
        ? ''
        : conditionSentenceOf(triggeredCondition as never, levels, language),
      observedValue: event.observedValue,
      observedAt: event.observedAt,
      observedKind: triggeredCondition?.condition.kind === 'price' ? 'price' as const : 'reading' as const
    }
    const previousInstrument = previous?.instruments.find((entry) => entry.instrument === instrument.instrument)
    const previousMain = previousInstrument?.horizons.find((horizon) => horizon.horizon === '24h')
    const change = instrument.changeSinceLast
    let changeSinceLast: RoosterCallView['changeSinceLast']
    if (change?.state === 'present') {
      const previousDirection = previousMain?.direction
      const flipped = previousDirection !== undefined && previousDirection !== main.direction
      if (flipped && previousDirection !== undefined) {
        changeSinceLast = {
          kind: 'flip',
          text: change.why !== '' ? change.why : fallbackChangeText('flip', previousDirection, main.direction, language),
          previousDirection,
          currentDirection: main.direction
        }
      } else {
        changeSinceLast = {
          kind: 'hold',
          text: change.why !== '' ? change.why : fallbackChangeText('hold', previousDirection, main.direction, language),
          allocationChanged: change.changed.includes('allocation')
        }
      }
    } else if (change?.state === 'unreadable') {
      changeSinceLast = { kind: 'unread' }
    } else if (previousUnreadable) {
      changeSinceLast = { kind: 'unread' }
    } else if (previous === null) {
      changeSinceLast = { kind: 'first' }
    } else if (previousMain !== undefined) {
      changeSinceLast = previousMain.direction === main.direction
        ? { kind: 'hold', text: fallbackChangeText('hold', previousMain.direction, main.direction, language), allocationChanged: false }
        : {
          kind: 'flip',
          text: fallbackChangeText('flip', previousMain.direction, main.direction, language),
          previousDirection: previousMain.direction,
          currentDirection: main.direction
        }
    } else {
      changeSinceLast = { kind: 'unread' }
    }
    const missingDomains = instrument.confidenceReasons.find((reason) => reason.code === 'missing-domains')?.missingDomains
    const supportDomains = instrument.confidenceReasons.find((reason) => typeof reason.supportDomains === 'number')?.supportDomains
    const opposeDomains = instrument.confidenceReasons.find((reason) => typeof reason.opposeDomains === 'number')?.opposeDomains
    return {
      instrument: instrument.instrument,
      symbol: instrument.priceBasis.symbol,
      priceBasis: { kind: instrument.priceBasis.kind, quoteCurrency: instrument.priceBasis.quoteCurrency },
      startPrice: instrument.startPrice ?? null,
      direction24h: main.direction,
      allocation24h: main.allocation,
      noCallReason24h: modelNoCallText(main.noCallReason),
      noCallReason24hCode: noCallCodeOf(main.noCallReason),
      direction7d: h7?.direction ?? 'no-call',
      direction30d: h30?.direction ?? 'no-call',
      confidence: instrument.confidence,
      confidenceReasonCodes: instrument.confidenceReasons.map((reason) => reason.code),
      ...(missingDomains === undefined ? {} : { confidenceMissingDomains: missingDomains }),
      ...(supportDomains === undefined ? {} : { confidenceSupportDomains: supportDomains }),
      ...(opposeDomains === undefined ? {} : { confidenceOpposeDomains: opposeDomains }),
      keyLevels: {
        above: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price, basis: instrument.keyLevels.above.basis, observedAt: instrument.keyLevels.above.observedAt },
        below: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price, basis: instrument.keyLevels.below.basis, observedAt: instrument.keyLevels.below.observedAt }
      },
      invalidation,
      status,
      statusDetail: triggered,
      why: instrument.why.text,
      watchpoints: instrument.horizons.flatMap((horizon) =>
        horizon.watchpoints.map((point) => ({ horizon: horizon.horizon, text: point.text, windowEnd: point.windowEnd }))
      ),
      counterEvidence: instrument.counterEvidence === undefined
        ? null
        : { text: instrument.counterEvidence.text, sources: readableSources(instrument.counterEvidence.readingRefs, language) },
      weighBack: instrument.weighBack ?? null,
      flipConditions: (instrument.flipConditions ?? []).map((condition) => ({
        text: condition.text,
        toDirection: condition.toDirection,
        sources: readableSources(condition.readingRefs, language)
      })),
      changeSinceLast,
      comparison: previousMain === undefined || previousInstrument === undefined
        ? null
        : {
          previous: {
            direction24h: previousMain.direction,
            allocation24h: previousMain.allocation,
            upper: previousInstrument.keyLevels.above?.price ?? null,
            lower: previousInstrument.keyLevels.below?.price ?? null,
            why: previousInstrument.why.text
          },
          current: {
            direction24h: main.direction,
            allocation24h: main.allocation,
            upper: instrument.keyLevels.above?.price ?? null,
            lower: instrument.keyLevels.below?.price ?? null,
            why: instrument.why.text
          }
        },
      expiresAt: {
        '24h': main.expiresAt,
        '7d': h7?.expiresAt ?? main.expiresAt,
        '30d': h30?.expiresAt ?? main.expiresAt
      }
    }
  })
}

export function mapReadings(readings: ReadingsBlockShape | null, reasonCode: string, language: ConditionSentenceLanguage): RoosterReadingsView {
  if (readings === null) return { state: 'unavailable', reasonCode }
  return {
    state: 'available',
    asOf: readings.asOf,
    domains: readings.domains.map((domain) => ({
      domain: domain.domain,
      label: readingsDomainLabel(domain.domain, language),
      state: mapState(domain.state),
      ...(mapState(domain.state) === 'available' ? {} : { reasonText: textOf(language, `pages.roosterAnalysis.more.evidence.states.${mapState(domain.state)}`, '') }),
      items: domain.items.map((item) => ({
        key: `${item.metric}:${item.subject}`,
        label: item.labelKey !== undefined && resolveProductTextKey(language, item.labelKey) !== ''
          ? resolveProductTextKey(language, item.labelKey)
          : `${readingsMetricLabel(item.metric, language)} · ${readingsSubjectLabel(item.subject, language)}`,
        value: item.value === null ? '—' : typeof item.value === 'number' ? `${formatNumber(item.value, language)}${item.unit ?? ''}` : `${item.value}${item.unit ?? ''}`,
        observedAt: item.observedAt ?? null,
        sourceLabel: item.sourceLabel ?? item.sourceId ?? null,
        state: 'available'
      }))
    }))
  }
}

export function mapCharts(
  revision: RecordRevision,
  charts: ChartBlockShape | null,
  reasonCode: string,
  language: ConditionSentenceLanguage
): { charts: RoosterChartsView; tape: RoosterTapeView } {
  if (charts === null) {
    return {
      charts: { state: 'unavailable', reasonCode },
      tape: { state: 'unavailable', reasonCode }
    }
  }
  const priceCharts = revision.instruments.map((instrument) => {
    const find = (window: '24h' | '7d') => charts.series.find((series) => series.key === `${instrument.instrument}-${window}`)
    const mapRange = (series: ChartSeriesShape | undefined) => series === undefined
      ? { state: 'missing' as const, points: [], reasonCode: 'no-series' }
      : { state: mapState(series.state), points: toPoints(series.points), ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode }) }
    return {
      instrument: instrument.instrument,
      symbol: instrument.priceBasis.symbol,
      upper: instrument.keyLevels.above === null ? null : { price: instrument.keyLevels.above.price, basis: instrument.keyLevels.above.basis, observedAt: instrument.keyLevels.above.observedAt },
      lower: instrument.keyLevels.below === null ? null : { price: instrument.keyLevels.below.price, basis: instrument.keyLevels.below.basis, observedAt: instrument.keyLevels.below.observedAt },
      startPrice: instrument.startPrice ?? null,
      ranges: { '24h': mapRange(find('24h')), '7d': mapRange(find('7d')) }
    }
  })
  const domainMap = new Map<string, RoosterDomainChartView['series'][number][]>()
  const domainReason = new Map<string, string | undefined>()
  for (const series of charts.series) {
    if (/^(btc|eth)-(24h|7d)$/u.test(series.key)) continue
    const domain = series.key.split('-')[0] ?? series.key
    const list = domainMap.get(domain) ?? []
    const last = series.points[series.points.length - 1]
    list.push({
      key: series.key,
      label: chartSeriesLabel(series.key, domain, language),
      state: mapState(series.state),
      points: toPoints(series.points),
      valueText: last === undefined ? null : formatNumber(last.value, language),
      windowLabel: chartWindowLabel(series.key.split('-').at(-1) ?? '', language),
      ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode }),
      ...(mapState(series.state) === 'available' ? {} : { reasonText: textOf(language, 'pages.roosterAnalysis.domains.noReason', '') })
    })
    domainMap.set(domain, list)
    if (series.reasonCode !== undefined) domainReason.set(domain, series.reasonCode)
  }
  const domains: readonly RoosterDomainChartView[] = [...domainMap.entries()].map(([domain, series]) => ({
    domain,
    label: chartDomainLabel(domain, language),
    state: series.every((entry) => entry.state === 'available') ? 'available' : 'missing',
    series,
    sourceLabel: null,
    ...(domainReason.get(domain) === undefined ? {} : { reasonCode: domainReason.get(domain) }),
    ...(series.every((entry) => entry.state === 'available') ? {} : { reasonText: textOf(language, 'pages.roosterAnalysis.domains.noReason', '') })
  }))
  const tiles: RoosterTapeTileView[] = []
  const pushTile = (key: string, series: ChartSeriesShape | undefined): void => {
    const points = series === undefined ? [] : toPoints(series.points)
    const last = points[points.length - 1]
    const first = points[0]
    const change = last === undefined || first === undefined || first.value === 0 ? null : (last.value / first.value - 1) * 100
    tiles.push({
      key,
      label: TAPE_LABEL[key]?.[language] ?? textOf(language, 'pages.roosterAnalysis.chartLabels.other', key),
      valueText: last === undefined ? '—' : formatNumber(last.value, language),
      changeText: change === null ? null : `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatNumber(Math.abs(change), language)}%`,
      tone: change === null ? 'neutral' : change > 0 ? 'up' : change < 0 ? 'down' : 'neutral',
      state: series === undefined ? 'missing' : mapState(series.state),
      points,
      ...(series?.reasonCode === undefined ? {} : { reasonCode: series.reasonCode })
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
    tape: { state: 'available', asOf: charts.asOf, sourceLabel: null, tiles }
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
  const uncheckedCategories = (options.uncheckedCategories ?? []).map((category) =>
    textOf(language, `pages.roosterAnalysis.intraday.categories.${category}`, category)
  )
  return { state: 'available', checked, lastCheckedAt, uncheckedCategories, reviews }
}

