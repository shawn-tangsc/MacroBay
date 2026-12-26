/**
 * 酉鸡 · 产品读模型（主进程）：把 market-open 读口合并成渲染层要的形状。
 *
 * 唯一实现点：`today` / `revision` / `records` 都从这里出；渲染层只经产品 IPC 取。
 * 只读、不触发采集、不重算原主事实；读不到回 `unavailable`，不当空态、不造数。
 */
import { verdictStatusOf } from '@capabilities/market-open/browser'
import type { RecordRevision } from '@capabilities/market-open/browser'

import type {
  RoosterCallView,
  RoosterChartPoint,
  RoosterChartsView,
  RoosterDirection,
  RoosterDomainChartView,
  RoosterIntradayReviewView,
  RoosterIntradayView,
  RoosterMainlineView,
  RoosterReadingsView,
  RoosterRecordsQuery,
  RoosterRecordsView,
  RoosterRevisionView,
  RoosterTapeTileView,
  RoosterTapeView,
  RoosterTodayView
} from '../shared/rooster/roosterAnalysis'
import { invalidationSentenceOf, type LevelLookup, type RoosterReadLanguage } from './roosterSentences'

type Direction = 'bullish' | 'bearish' | 'range' | 'no-call'
type Allocation = 'less' | 'normal' | 'more'
type Instrument = 'btc' | 'eth'

type InvalidationEventShape = Readonly<{
  recordId: string
  version: number
  instrument: Instrument
  horizon: '24h'
  conditionIndex: number
  triggeredAt: string
  confirmation: string
  closeAt?: string
  observedAt: string
  observedValue: number
  sourceId: string
}>

type InvalidationCheckShape = Readonly<{
  recordId: string
  version: number
  instrument: Instrument
  horizon: '24h'
  conditionIndex: number
  state: 'met' | 'not-met' | 'undetermined'
  reasonCode?: string
  observedAt?: string
  checkedAt: string
}>

type IntradayReviewShape = Readonly<{
  reviewId: string
  recordId: string
  version: number
  triggerKey: string
  assetScope: Instrument | 'market'
  analysisRunId: string | null
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  failureCode?: string
  output?: Readonly<{
    schemaVersion: 1
    happened: Readonly<{ text: string; readingRefs: readonly string[] }>
    implication: Readonly<{ text: string; readingRefs: readonly string[] }>
    standing: readonly Readonly<{ instrument: Instrument; value: 'holds' | 'not-holds' | 'unclear' }>[]
    watchNext: Readonly<{ text: string }>
  }>
  dataCutoff?: string
  createdAt: string
  completedAt?: string
}>

type AnomalyShape = Readonly<{
  anomalyId: string
  ruleId: string
  ruleVersion: string
  asset: Instrument | 'market'
  triggerKey: string
  closeAt?: string
  observedAt?: string
  observedValue?: number
  threshold?: string
}>

type IntradayReviewViewShape = IntradayReviewShape & Readonly<{
  triggeredAt: string
  anomalies: readonly AnomalyShape[]
}>

type ReadingsBlockShape = Readonly<{
  asOf: string
  domains: readonly Readonly<{
    domain: string
    state: 'available' | 'missing' | 'unavailable' | 'empty' | 'closed' | 'disabled'
    items: readonly Readonly<{
      metric: string
      subject: string
      labelKey?: string
      value: number | string | null
      unit?: string
      observedAt?: string
      sourceId?: string
      sourceLabel?: string
      caveat?: string
    }>[]
  }>[]
}>

type ChartSeriesShape = Readonly<{
  key: string
  state: 'available' | 'missing' | 'stale' | 'closed' | 'disabled'
  reasonCode?: string
  sourceId?: string
  observedAt?: string
  resolution?: string
  points: readonly Readonly<{ at: string; value: number }>[]
}>

type ChartBlockShape = Readonly<{ asOf: string; series: readonly ChartSeriesShape[] }>

type RecordRowShape = Readonly<{
  recordId: string
  version: number
  scheduledFor: string
  publishedAt: string
  manualRefresh: boolean
  instrument: Instrument
  direction: Direction
  allocation: Allocation | null
  status: 'pending-review' | 'invalidated' | 'expired'
}>

type SlotShape = Readonly<{
  scheduledFor: string
  state: 'not-due' | 'running' | 'retrying' | 'published' | 'failed' | 'missed'
  recordId?: string
  latestVersion?: number
  failureCode?: string
  retry?: Readonly<{ attempt: number; nextAt?: string }>
}>

export type MarketOpenReadPortShape = Readonly<{
  queryMarketOpenRecord?: (input: Readonly<{ recordId: string }>) => Promise<
    | { state: 'available'; record: Readonly<{ recordId: string; scheduledFor: string; latestPublishedVersion: number; versions: readonly Readonly<{ version: number; publishedAt: string; manualRefresh: boolean }>[] }> }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenRevision?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; revision: RecordRevision; invalidations: readonly InvalidationEventShape[]; invalidationChecks: readonly InvalidationCheckShape[]; intradayReviews: readonly IntradayReviewShape[] }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenPreviousRevision?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; revision: RecordRevision }
    | { state: 'none' }
    | { state: 'unreadable'; reasonCode: string }
  >
  listMarketOpenRecords?: (input: Readonly<{ instrument?: Instrument; direction?: Direction; status?: 'pending-review' | 'invalidated' | 'expired'; cursor?: string; limit?: number }>) => Promise<
    | { state: 'available'; rows: readonly RecordRowShape[]; nextCursor?: string }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenIntradayReviews?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; count: number; anomalies: readonly AnomalyShape[]; reviews: readonly IntradayReviewViewShape[] }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenReadings?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; readings: ReadingsBlockShape }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenChartSeries?: (input: Readonly<{ recordId: string; version: number }>) => Promise<
    | { state: 'available'; charts: ChartBlockShape }
    | { state: 'missing' }
    | { state: 'unreadable'; reasonCode: string }
  >
  queryMarketOpenSlotStatus?: (input: Readonly<{ from: string; to: string }>) => Promise<
    | { state: 'available'; slots: readonly SlotShape[] }
    | { state: 'unreadable'; reasonCode: string }
  >
}>

export type RoosterReadDeps = Readonly<{
  readPorts: Readonly<{ get: <T>(capabilityId: string) => T | undefined }>
  timeZone: string
  getLanguage: () => Promise<RoosterReadLanguage>
  now: () => string
}>

const TAPE_LABEL: Readonly<Record<string, Readonly<Record<RoosterReadLanguage, string>>>> = {
  btc: { 'zh-CN': 'BTC', 'en-US': 'BTC' },
  eth: { 'zh-CN': 'ETH', 'en-US': 'ETH' },
  sol: { 'zh-CN': 'SOL', 'en-US': 'SOL' },
  dxy: { 'zh-CN': '美元指数', 'en-US': 'US dollar index' },
  ust10: { 'zh-CN': '10 年期美债', 'en-US': '10-year UST' },
  gold: { 'zh-CN': '黄金', 'en-US': 'Gold' },
  ndx: { 'zh-CN': '纳指', 'en-US': 'Nasdaq' },
  total: { 'zh-CN': '加密总市值', 'en-US': 'Crypto total cap' },
  dom: { 'zh-CN': 'BTC 市占率', 'en-US': 'BTC dominance' }
}

function localDayKey(instant: string, timeZone: string): string {
  const parsed = Date.parse(instant)
  if (!Number.isFinite(parsed)) return instant
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(parsed))
  } catch {
    return instant.slice(0, 10)
  }
}

function formatNumber(value: number, language: RoosterReadLanguage, digits = 2): string {
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value)
  } catch {
    return String(value)
  }
}

function toPoints(points: readonly Readonly<{ at: string; value: number }>[]): readonly RoosterChartPoint[] {
  return points.filter((point) => typeof point.at === 'string' && Number.isFinite(point.value))
}

function mapState(state: ChartSeriesShape['state'] | ReadingsBlockShape['domains'][number]['state']): 'available' | 'missing' | 'empty' | 'closed' | 'disabled' {
  if (state === 'available') return 'available'
  if (state === 'empty') return 'empty'
  if (state === 'closed') return 'closed'
  if (state === 'disabled') return 'disabled'
  return 'missing'
}

function noCallCodeOf(reason: unknown): 'price-unavailable' | 'price-history-unavailable' | 'sigma-unavailable' | null {
  if (reason === null || typeof reason !== 'object') return null
  const by = (reason as { by?: unknown }).by
  if (by !== 'code') return null
  const codes = (reason as { codes?: unknown }).codes
  if (!Array.isArray(codes)) return null
  const first = codes[0]
  return first === 'price-unavailable' || first === 'price-history-unavailable' || first === 'sigma-unavailable' ? first : null
}

function modelNoCallText(reason: unknown): string | null {
  if (reason === null || typeof reason !== 'object') return null
  const value = reason as { by?: unknown; text?: unknown }
  return value.by === 'model' && typeof value.text === 'string' ? value.text : null
}

function levelsOf(instrument: RecordRevision['instruments'][number]): LevelLookup {
  const above = instrument.keyLevels.above
  const below = instrument.keyLevels.below
  return {
    above: above === null ? null : { price: above.price, basis: above.basis, observedAt: above.observedAt },
    below: below === null ? null : { price: below.price, basis: below.basis, observedAt: below.observedAt },
    startPrice: instrument.startPrice
  }
}

function mapCalls(
  revision: RecordRevision,
  previous: RecordRevision | null,
  previousUnreadable: boolean,
  invalidations: readonly InvalidationEventShape[],
  checks: readonly InvalidationCheckShape[],
  language: RoosterReadLanguage,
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
      return {
        sentence: invalidationSentenceOf(entry as never, levels, language),
        ...(check === undefined ? {} : {
          checkState: check.state === 'undetermined' ? 'undetermined' as const : 'pending' as const,
          ...(check.reasonCode === undefined ? {} : { checkReasonCode: check.reasonCode })
        })
      }
    })
    const triggered = event === undefined ? null : {
      triggeredAt: event.triggeredAt,
      sentence: main.invalidation[event.conditionIndex] === undefined
        ? ''
        : invalidationSentenceOf(main.invalidation[event.conditionIndex] as never, levels, language),
      observedValue: event.observedValue,
      observedAt: event.observedAt
    }
    const previousInstrument = previous?.instruments.find((entry) => entry.instrument === instrument.instrument)
    const previousMain = previousInstrument?.horizons.find((horizon) => horizon.horizon === '24h')
    const change = instrument.changeSinceLast
    let changeSinceLast: RoosterCallView['changeSinceLast']
    if (change?.state === 'present') {
      const previousDirection = previousMain?.direction
      const flipped = previousDirection !== undefined && previousDirection !== main.direction
      if (flipped && previousDirection !== undefined) {
        changeSinceLast = { kind: 'flip', text: change.why, previousDirection, currentDirection: main.direction }
      } else {
        changeSinceLast = { kind: 'hold', text: change.why, allocationChanged: change.changed.includes('allocation') }
      }
    } else if (change?.state === 'unreadable') {
      changeSinceLast = { kind: 'unread' }
    } else if (previousUnreadable) {
      changeSinceLast = { kind: 'unread' }
    } else if (previous === null) {
      changeSinceLast = { kind: 'first' }
    } else if (previousMain !== undefined) {
      changeSinceLast = previousMain.direction === main.direction
        ? { kind: 'hold', text: '', allocationChanged: false }
        : { kind: 'flip', text: '', previousDirection: previousMain.direction, currentDirection: main.direction }
    } else {
      changeSinceLast = { kind: 'unread' }
    }
    return {
      instrument: instrument.instrument,
      symbol: instrument.priceBasis.symbol,
      priceBasis: { kind: instrument.priceBasis.kind, quoteCurrency: instrument.priceBasis.quoteCurrency },
      startPrice: instrument.startPrice,
      direction24h: main.direction,
      allocation24h: main.allocation,
      noCallReason24h: modelNoCallText(main.noCallReason),
      noCallReason24hCode: noCallCodeOf(main.noCallReason),
      direction7d: h7?.direction ?? 'no-call',
      direction30d: h30?.direction ?? 'no-call',
      confidence: instrument.confidence,
      confidenceReasonCodes: instrument.confidenceReasons.map((reason) => reason.code),
      ...(instrument.confidenceReasons.find((reason) => reason.code === 'missing-domains')?.missingDomains === undefined
        ? {}
        : { confidenceMissingDomains: instrument.confidenceReasons.find((reason) => reason.code === 'missing-domains')?.missingDomains }),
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
        : { text: instrument.counterEvidence.text, sources: instrument.counterEvidence.readingRefs },
      weighBack: instrument.weighBack ?? null,
      flipConditions: (instrument.flipConditions ?? []).map((condition) => ({
        text: condition.text,
        toDirection: condition.toDirection,
        sources: condition.readingRefs
      })),
      changeSinceLast,
      expiresAt: {
        '24h': main.expiresAt,
        '7d': h7?.expiresAt ?? main.expiresAt,
        '30d': h30?.expiresAt ?? main.expiresAt
      }
    }
  })
}

function mapReadings(readings: ReadingsBlockShape | null, reasonCode: string, language: RoosterReadLanguage): RoosterReadingsView {
  if (readings === null) return { state: 'unavailable', reasonCode }
  return {
    state: 'available',
    asOf: readings.asOf,
    domains: readings.domains.map((domain) => ({
      domain: domain.domain,
      label: domain.domain,
      state: mapState(domain.state),
      ...(domain.state === 'unavailable' || domain.state === 'missing' ? { reasonCode: domain.state } : {}),
      items: domain.items.map((item) => ({
        key: `${item.metric}:${item.subject}`,
        label: item.labelKey ?? `${item.metric} · ${item.subject}`,
        value: item.value === null ? '—' : typeof item.value === 'number' ? `${formatNumber(item.value, language)}${item.unit ?? ''}` : `${item.value}${item.unit ?? ''}`,
        observedAt: item.observedAt ?? null,
        sourceLabel: item.sourceLabel ?? item.sourceId ?? null,
        state: 'available'
      }))
    }))
  }
}

function mapCharts(
  revision: RecordRevision,
  charts: ChartBlockShape | null,
  reasonCode: string,
  language: RoosterReadLanguage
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
      startPrice: instrument.startPrice,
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
      label: series.key,
      state: mapState(series.state),
      points: toPoints(series.points),
      valueText: last === undefined ? null : formatNumber(last.value, language),
      windowLabel: series.key.slice(domain.length + 1) || null,
      ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode })
    })
    domainMap.set(domain, list)
    if (series.reasonCode !== undefined) domainReason.set(domain, series.reasonCode)
  }
  const domains: readonly RoosterDomainChartView[] = [...domainMap.entries()].map(([domain, series]) => ({
    domain,
    label: TAPE_LABEL[domain]?.[language] ?? domain,
    state: series.every((entry) => entry.state === 'available') ? 'available' : 'missing',
    series,
    sourceLabel: null,
    ...(domainReason.get(domain) === undefined ? {} : { reasonCode: domainReason.get(domain) })
  }))
  const tiles: RoosterTapeTileView[] = []
  const pushTile = (key: string, series: ChartSeriesShape | undefined): void => {
    if (series === undefined) return
    const points = toPoints(series.points)
    const last = points[points.length - 1]
    const first = points[0]
    const change = last === undefined || first === undefined || first.value === 0 ? null : (last.value / first.value - 1) * 100
    tiles.push({
      key,
      label: TAPE_LABEL[key]?.[language] ?? key,
      valueText: last === undefined ? '—' : formatNumber(last.value, language),
      changeText: change === null ? null : `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatNumber(Math.abs(change), language)}%`,
      tone: change === null ? 'neutral' : change > 0 ? 'up' : change < 0 ? 'down' : 'neutral',
      state: mapState(series.state),
      points,
      ...(series.reasonCode === undefined ? {} : { reasonCode: series.reasonCode })
    })
  }
  for (const series of charts.series) {
    if (/^(btc|eth)-(24h|7d)$/u.test(series.key)) continue
    pushTile(series.key.split('-')[0] ?? series.key, series)
  }
  for (const instrument of revision.instruments) {
    pushTile(instrument.instrument, charts.series.find((series) => series.key === `${instrument.instrument}-24h`))
  }
  return {
    charts: { state: 'available', asOf: charts.asOf, price: priceCharts, domains },
    tape: { state: 'available', asOf: charts.asOf, sourceLabel: null, tiles }
  }
}

function mapIntraday(
  views: readonly IntradayReviewViewShape[] | null,
  count: number,
  reasonCode: string
): RoosterIntradayView {
  if (views === null) return { state: 'unavailable', reasonCode }
  const reviews: RoosterIntradayReviewView[] = []
  for (const review of views) {
    if (review.status !== 'succeeded' && review.status !== 'failed') continue
    if (review.status === 'failed') {
      reviews.push({
        reviewId: review.reviewId,
        triggeredAt: review.triggeredAt,
        anomalies: review.anomalies.map((anomaly) => ({ ruleLabel: anomaly.ruleId, text: anomaly.triggerKey })),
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
      anomalies: review.anomalies.map((anomaly) => ({ ruleLabel: anomaly.ruleId, text: anomaly.triggerKey })),
      happened: output.happened.text,
      implication: output.implication.text,
      standing: output.standing.map((entry) => ({ instrument: entry.instrument, verdict: entry.value })),
      watchNext: output.watchNext.text,
      dataCutoff: review.dataCutoff ?? review.triggeredAt,
      status: 'succeeded'
    })
  }
  return { state: 'available', checked: reviews.length > 0 || count > 0, lastCheckedAt: reviews.at(-1)?.triggeredAt ?? null, reviews }
}

async function slotOf(
  port: MarketOpenReadPortShape,
  deps: RoosterReadDeps,
  now: string
): Promise<SlotShape | null> {
  if (port.queryMarketOpenSlotStatus === undefined) return null
  const from = new Date(Date.parse(now) - 24 * 60 * 60 * 1000).toISOString()
  const to = new Date(Date.parse(now) + 24 * 60 * 60 * 1000).toISOString()
  const result = await port.queryMarketOpenSlotStatus({ from, to })
  if (result.state !== 'available') return null
  const today = localDayKey(now, deps.timeZone)
  return result.slots.find((slot) => localDayKey(slot.scheduledFor, deps.timeZone) === today) ?? null
}

export async function readRoosterToday(deps: RoosterReadDeps): Promise<RoosterTodayView> {
  await deps.getLanguage()
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.listMarketOpenRecords === undefined) return { state: 'unavailable', reasonCode: 'read-port-missing' }
  const now = deps.now()
  const today = localDayKey(now, deps.timeZone)
  const listed = await port.listMarketOpenRecords({ limit: 100 })
  if (listed.state !== 'available') return { state: 'unavailable', reasonCode: listed.reasonCode }
  const rows = listed.rows.filter((row) => localDayKey(row.scheduledFor, deps.timeZone) === today)
  const slot = await slotOf(port, deps, now)
  if (rows.length > 0) {
    const recordId = rows[0]!.recordId
    const latestVersion = Math.max(...rows.filter((row) => row.recordId === recordId).map((row) => row.version))
    return { state: 'published', recordId, latestVersion, generating: slot?.state === 'running' || slot?.state === 'retrying' }
  }
  if (slot?.state === 'failed' || slot?.state === 'missed') {
    return { state: 'failed', scheduledFor: slot.scheduledFor, failureCode: slot.failureCode ?? 'unknown' }
  }
  return { state: 'not-yet', scheduledFor: slot?.scheduledFor ?? now }
}

export async function readRoosterRevision(
  deps: RoosterReadDeps,
  request: Readonly<{ recordId: string; version: number }>
): Promise<RoosterRevisionView | null> {
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.queryMarketOpenRevision === undefined || port.queryMarketOpenRecord === undefined) return null
  const [record, revisionOutcome, previousOutcome, readingsOutcome, chartsOutcome, intradayOutcome, slot] = await Promise.all([
    port.queryMarketOpenRecord({ recordId: request.recordId }),
    port.queryMarketOpenRevision({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenPreviousRevision === undefined
      ? Promise.resolve({ state: 'none' as const })
      : port.queryMarketOpenPreviousRevision({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenReadings === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenReadings({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenChartSeries === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenChartSeries({ recordId: request.recordId, version: request.version }),
    port.queryMarketOpenIntradayReviews === undefined
      ? Promise.resolve({ state: 'unreadable' as const, reasonCode: 'read-port-missing' })
      : port.queryMarketOpenIntradayReviews({ recordId: request.recordId, version: request.version }),
    slotOf(port, deps, deps.now())
  ])
  if (revisionOutcome.state !== 'available' || record.state !== 'available') return null
  const language = await deps.getLanguage()
  const revision = revisionOutcome.revision
  const previous = previousOutcome.state === 'available' ? previousOutcome.revision : null
  const now = deps.now()
  const calls = mapCalls(revision, previous, previousOutcome.state === 'unreadable', revisionOutcome.invalidations, revisionOutcome.invalidationChecks, language, now)
  const readings = mapReadings(
    readingsOutcome.state === 'available' ? readingsOutcome.readings : null,
    readingsOutcome.state === 'unreadable' ? readingsOutcome.reasonCode : 'missing-block',
    language
  )
  const { charts, tape } = mapCharts(
    revision,
    chartsOutcome.state === 'available' ? chartsOutcome.charts : null,
    chartsOutcome.state === 'unreadable' ? chartsOutcome.reasonCode : 'missing-block',
    language
  )
  const intraday = mapIntraday(
    intradayOutcome.state === 'available' ? intradayOutcome.reviews : null,
    intradayOutcome.state === 'available' ? intradayOutcome.count : 0,
    intradayOutcome.state === 'unreadable' ? intradayOutcome.reasonCode : 'missing-block'
  )
  const mainline: RoosterMainlineView = revision.transmission === undefined
    ? { state: 'unavailable', links: [], dominantDriver: null, impacts: [], reasonCode: 'no-transmission' }
    : {
      state: 'available',
      links: revision.transmission.links.map((link) => ({ text: link.text, sources: link.readingRefs })),
      dominantDriver: { text: revision.transmission.dominantDriver.text, sources: revision.transmission.dominantDriver.readingRefs },
      impacts: revision.instruments.flatMap((instrument) =>
        instrument.impactOnInstrument === undefined
          ? []
          : [{ instrument: instrument.instrument, text: instrument.impactOnInstrument }]
      )
    }
  const latestVersion = record.record.latestPublishedVersion
  const today = localDayKey(now, deps.timeZone)
  const isToday = localDayKey(revision.scheduledFor, deps.timeZone) === today
  const generating = slot?.state === 'running' || slot?.state === 'retrying'
  const missingData = [
    ...readings.state === 'available'
      ? readings.domains.filter((domain) => domain.state !== 'available').map((domain) => ({ label: domain.label, state: domain.state as never }))
      : [],
    ...charts.state === 'available'
      ? charts.domains.filter((domain) => domain.state !== 'available').map((domain) => ({ label: domain.label, state: 'missing' as const }))
      : []
  ]
  return {
    recordId: revision.recordId,
    version: revision.version,
    latestVersion,
    versions: record.record.versions.map((entry) => ({ version: entry.version, publishedAt: entry.publishedAt, manualRefresh: entry.manualRefresh })),
    scheduledFor: revision.scheduledFor,
    publishedAt: revision.publishedAt,
    dataCutoff: revision.dataCutoff,
    manualRefresh: revision.manualRefresh === true,
    canRefresh: revision.version === latestVersion && isToday && !generating,
    generating,
    snapshot: { id: revision.snapshot.id, sha256: revision.snapshot.sha256 },
    calls,
    mainline,
    tape,
    meeting: { state: 'empty' },
    readings,
    charts,
    intraday,
    reviewSummary: { state: 'illustrative' },
    missingData,
    diff: null
  }
}

export async function readRoosterRecords(
  deps: RoosterReadDeps,
  query: RoosterRecordsQuery
): Promise<RoosterRecordsView> {
  const port = deps.readPorts.get<MarketOpenReadPortShape>('market-open')
  if (port?.listMarketOpenRecords === undefined) return { state: 'unavailable', reasonCode: 'read-port-missing' }
  const listed = await port.listMarketOpenRecords(query)
  if (listed.state !== 'available') return { state: 'unavailable', reasonCode: listed.reasonCode }
  if (listed.rows.length === 0 && query.cursor === undefined) return { state: 'empty' }
  return {
    state: 'available',
    rows: listed.rows.map((row) => ({
      recordId: row.recordId,
      version: row.version,
      latestVersion: row.version,
      scheduledFor: row.scheduledFor,
      publishedAt: row.publishedAt,
      manualRefresh: row.manualRefresh,
      instrument: row.instrument,
      direction24h: row.direction,
      allocation24h: row.allocation,
      status: row.status
    })),
    nextCursor: listed.nextCursor ?? null
  }
}
