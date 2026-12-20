import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import { allIntelligenceAgentCapabilities } from './capabilityToolCatalog'
import { canonicalAsOfOf } from '@platform/ai/product-tools/readAsOfTool'
import { readCrossAssetFailure } from '../public-query/crossAssetFailureReason'
import { getIntelligenceProductDataDir, type IntelligenceModule } from '../intelligenceModule'
import type { CapabilityDomain } from '@platform/ai/product-tools/capabilityTypes'
import { projectTimelineRow } from './projections'
import { buildMarketPulseRows } from '@capabilities/briefing/browser'
import { dailyBriefingEnabledFromProfiles, declaredSourceIdsForFact } from '@capabilities/briefing'
import { allSources } from '../application/providerRegistry'
import { selectLatestPublishedEntry } from '@capabilities/briefing/browser'
import {
  DOMAIN_ORDER,
  type CrossAssetInput,
  type DescribeCapabilitiesInput,
  type ReadHandlerDeps,
  type TimelineInput
} from './readHandlerContracts'

export type { ReadHandlerDeps } from './readHandlerContracts'
export {
  handleGetOperationsHealth,
  handleListIntelligenceSources,
  handleGetSourceDetail
} from './readSourceHandlers'
import {
  handleGetCalendarState as handleCapabilityGetCalendarState,
  handleQueryMacroCalendar as handleCapabilityQueryMacroCalendar
} from '@capabilities/event-watch'
import {
  handleGetNewsMaterialWithDeps,
  handleGetNewsSentimentItemWithDeps,
  handleQueryNewsSentimentWithDeps
} from '@capabilities/intelligence'

function calendarDepsOf(deps: ReadHandlerDeps) {
  return {
    getAppLanguage: deps.getAppLanguage,
    macroCalendarOps: deps.macroCalendarOps,
    intelligenceModule: { publicQueryService: deps.intelligenceModule.publicQueryService }
  }
}

export function handleQueryMacroCalendar(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityQueryMacroCalendar(input, calendarDepsOf(deps))
}

export function handleGetCalendarState(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityGetCalendarState(input, calendarDepsOf(deps))
}

export function handleQueryNewsSentiment(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleQueryNewsSentimentWithDeps(input, deps)
}

export function handleGetNewsSentimentItem(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsSentimentItemWithDeps(input, deps)
}

export function handleGetNewsMaterial(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleGetNewsMaterialWithDeps(input, {
    ...deps,
    newsMaterialsDataDir: getIntelligenceProductDataDir
  })
}

export async function handleGetIntelligenceTimeline(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { view = 'timeline', limit = 50, filters } = (input ?? {}) as TimelineInput
  const service = getIntelligenceService(deps.intelligenceModule)

  if (view === 'workspace') {
    const rows = await service.getWorkspaceTimeline((filters ?? {}) as never)
    return {
      state: rows.length > 0 ? 'available' : 'empty',
      items: rows.map(projectTimelineRow),
      caveats: []
    }
  }

  const scope = filters?.scope
  const page = await service.getTimeline({
    ...(typeof scope === 'string' ? { filter: scope as never } : {}),
    limit
  })
  return {
    state: page.items.length > 0 ? 'available' : 'empty',
    items: page.items.map(projectTimelineItem),
    caveats: []
  }
}

/**
 * One month, two calendars.
 *
 * The month view has always drawn official releases (BLS/Fed/BEA) and the market calendar (0xRouter)
 * side by side. The agent tool must answer from both: a month whose only scheduled events come from
 * the market provider must not read as "nothing planned". Each side keeps its own envelope under
 * `official` / `market`, and `events` is the merged, source-tagged view.
 */

export async function handleGetTranslationStatus(
  _input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const translationService = deps.intelligenceModule.translationService
  const [module, settings, queue] = await Promise.all([
    translationService.getModuleStatus(),
    translationService.getSettings(),
    translationService.getStatus()
  ])
  return {
    state: 'available',
    module,
    settings: {
      autoTranslateEnabled: settings.autoTranslateEnabled,
      targetLocale: settings.targetLocale,
      resolvedTargetLocale: settings.resolvedTargetLocale,
      providerId: settings.providerId,
      modelId: settings.modelId,
      translateTitle: settings.translateTitle,
      translateSummary: settings.translateSummary,
      translateEvidenceExcerpt: settings.translateEvidenceExcerpt
    },
    queue,
    caveats: []
  }
}

/**
 * The calendar provider switches and the reader's own release-time edits.
 *
 * The events themselves are `query_macro_calendar`; this answers "is the provider on,
 * and did the reader move a release?". A provider that never stored a profile is
 * reported as configured=false with enabled=null — not as disabled.
 */

type CrossAssetInterfaceStatus = {
  state: 'configured' | 'default' | 'unknown'
  enabled: boolean | null
  lease: 'none' | 'active' | 'expired' | 'unknown'
}

async function readCrossAssetInterface(deps: ReadHandlerDeps): Promise<CrossAssetInterfaceStatus> {
  let state: CrossAssetInterfaceStatus['state'] = 'unknown'
  let enabled: boolean | null = null
  try {
    const configuration = await deps.crossAssetOps.readConfiguration()
    if (configuration.state !== 'unknown') {
      state = configuration.state
      enabled = configuration.enabled
    }
  } catch {
    // Unknown stays unknown: the reader must not be told the channel is closed.
  }
  let lease: CrossAssetInterfaceStatus['lease'] = 'unknown'
  try {
    lease = await deps.crossAssetOps.readLeaseState()
  } catch {
    // Same rule: an unreadable lease is not "no lease".
  }
  return { state, enabled, lease }
}

export async function handleGetCrossAssetSnapshot(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { range } = (input ?? {}) as CrossAssetInput
  const interfaceStatus = await readCrossAssetInterface(deps)
  /**
   * 工具面收任意 RFC3339（模型常传 `2026-12-14 00:13`、`+08:00`），跨资产查询只认规范 UTC 毫秒形式——
   * 原样往下传会被 `parseCrossAssetInput` 当场拒成 `invalid-query`，于是**三个窗口一起**变成读不到
   * （2026-12-13 真机那次）。规范化只调一处（`canonicalAsOfOf`，能力层已有）。
   */
  const rawAsOf = (input as { asOf?: unknown } | null)?.asOf
  const askedAsOf = rawAsOf === undefined ? new Date().toISOString() : canonicalAsOfOf(input)
  // 给了时刻却解析不出来：具名拒绝。退回「读不到」会让模型自己猜原因，也让下一层分不清是谁的错。
  if (askedAsOf === undefined) throw new Error('cross-asset-invalid-as-of')
  const snapshot = await deps.intelligenceModule.publicQueryService.queryCrossAssetSnapshot({
    range,
    asOf: askedAsOf,
    // This reader has no late-data grace: what the window end knew is what it reports.
    knowledgeAt: askedAsOf
  })
  /**
   * **每个窗口各自一个 state**（用户 2026-12-13）：这一条回答只属于 `range` 指的那一个窗口，
   * 失败也不许把另外两个窗口说成不可用——所以把窗口名一起交出去，读侧不会把一次失败读成三窗全灭。
   *
   * 失败原因按窗口给出：`not-wired`（没接线）/ `threw:<code>`（查询抛错，如 `threw:invalid-query`）/
   * `rejected:<field>`（契约拒绝）。有了它，「当时传的是本地格式」这类根因才拿得到直证。
   */
  if (!snapshot) {
    return {
      state: 'unavailable',
      window: range,
      reason: readCrossAssetFailure() ?? 'unknown',
      interface: interfaceStatus,
      caveats: ['cross-asset-snapshot-unavailable']
    }
  }
  return { state: 'available', window: range, snapshot, interface: interfaceStatus, caveats: [] }
}

/** The newest published judgement at or before `asOf`; no analysis run, no briefing write. */
export async function handleGetLatestConclusion(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const asOf = (input as { asOf?: unknown } | null)?.asOf
  if (typeof asOf !== 'string' || !Number.isFinite(Date.parse(asOf))) throw new Error('latest-conclusion-invalid-as-of')
  const repository = deps.intelligenceModule.marketAnalysisRuntime.repository
  const boundary = Date.parse(asOf)
  const page = repository.listTimeline({ limit: 50 })
  const latest = selectLatestPublishedEntry(page.items.filter((entry) => {
    const at = Date.parse(entry.occurredAt)
    return Number.isFinite(at) && at <= boundary
  }))
  if (!latest?.summaryRef) return Object.freeze({ state: 'empty' as const, asOf, caveats: Object.freeze(['no-published-conclusion']) })
  const summary = repository.getSummary(latest.summaryRef)
  if (!summary) return Object.freeze({ state: 'empty' as const, asOf, caveats: Object.freeze(['summary-not-found']) })
  const predictions = repository.listPredictions(latest.summaryRef)
  const conclusion = summary.conclusion
  return Object.freeze({
    state: 'available' as const,
    asOf,
    summaryId: summary.id,
    publishedAt: summary.createdAt,
    direction: conclusion?.direction ?? latest.direction ?? 'undecided',
    summary: conclusion?.summary ?? summary.eventAssessment ?? '',
    ...(conclusion?.change ? { change: conclusion.change } : {}),
    conditions: Object.freeze([...(conclusion?.conditions ?? [])]),
    invalidations: Object.freeze(predictions.map((prediction) => Object.freeze({
      asset: prediction.asset,
      horizonEnd: prediction.horizonEnd,
      text: prediction.invalidation
    }))),
    counterEvidence: Object.freeze(summary.counterEvidence.map((claim) => Object.freeze({
      statement: claim.statement,
      evidenceRefId: claim.evidenceRefId
    }))),
    directions: Object.freeze(summary.directions.map((entry) => Object.freeze({
      horizon: entry.horizon,
      direction: entry.direction,
      confidence: entry.confidence,
      rationale: entry.rationale
    }))),
    caveats: Object.freeze(conclusion ? [] : ['legacy-conclusion'])
  })
}

/**
 * 一行读数「为什么没有值」→ 读者面能用的**一个**具名码 + 来源（用户 2026-12-13）。
 *
 * 为什么在这一层换：`buildMarketPulseRows` 那三行共用 `query-failed`（`contracts/marketPulse.ts` 的
 * `failed()`），契约是日报与看板共读的，改它要连带六处；而模型念给读者听的是**工具输出**，
 * 所以在这一层把笼统码换成逐行具名码，`query-failed` 就再没有机会从模型嘴里上屏。
 *
 * `capital-gate` 原样保留：它是「前置条件没满足」（资金面那一步没读到），不是「这一行的源没数据」，
 * 两者对读者的动作不同——一个去查资金面，一个去查这一行自己的源。
 */
export type DailyPulseFailure = Readonly<{ code: string; source: string }>

const PULSE_SOURCE_BY_ROW: Readonly<Record<string, Readonly<{ code: string; source: string }>>> = Object.freeze({
  'fear-greed': { code: 'fear-greed-read-failed', source: 'fear-greed-index' },
  'funding-btc': { code: 'funding-rate-read-failed', source: 'funding-rate-history' },
  'funding-eth': { code: 'funding-rate-read-failed', source: 'funding-rate-history' },
  stablecoin: { code: 'stablecoin-read-failed', source: 'stablecoin-supply' },
  'etf-btc': { code: 'etf-read-failed', source: 'etf-flows' },
  'etf-eth': { code: 'etf-read-failed', source: 'etf-flows' }
})

export function dailyPulseFailureOf(row: Readonly<{ id: string; reason?: string }>): DailyPulseFailure | undefined {
  if (row.reason === undefined) return undefined
  if (row.reason === 'capital-gate') return Object.freeze({ code: 'capital-gate', source: 'capital-conditions' })
  if (row.reason === 'not-collected') return Object.freeze({ code: 'not-collected', source: PULSE_SOURCE_BY_ROW[row.id]?.source ?? 'unknown' })
  // `query-failed` 与 `etf-unavailable` 都换成这一行自己的码；表外的行不许退回笼统码。
  const named = PULSE_SOURCE_BY_ROW[row.id]
  return named === undefined ? undefined : Object.freeze({ ...named })
}

/**
 * The agent's view of today's readings. It is deliberately not the document service: this tool
 * never generates, writes or fetches; it reads what the existing queries can answer at `asOf`.
 */
export async function handleGetDailyPulse(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  // 工具面收任意 RFC3339（模型常传 `+08:00`），下面三个读口只认 UTC 毫秒形式：
  // 不在这里换一次，合法的时间写法会一路变成「六行全读不到」。
  const asOf = canonicalAsOfOf(input)
  if (asOf === undefined) throw new Error('daily-pulse-invalid-as-of')
  const module = deps.intelligenceModule
  const [fearGreed, funding, capital, news, profiles] = await Promise.all([
    readOr(() => module.publicQueryService.queryFearGreedSnapshot({ asOf }), {
      state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const
    }),
    readOr(() => module.publicQueryService.queryFundingRateHistory({ asOf }), {
      state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const
    }),
    readOr(() => module.publicQueryService.queryCapitalConditionsSnapshot({ asOf }), {
      state: 'unavailable' as const, failureCode: 'capital-conditions-query-unavailable' as const
    }),
    readDailyPulseNews(module, asOf),
    readDailyPulseProfiles(module)
  ])
  const rows = buildMarketPulseRows({
    asOf,
    enabled: dailyBriefingEnabledFromProfiles(profiles, (factId) => declaredSourceIdsForFact(allSources(), factId)),
    fearGreed,
    funding,
    capital
  })
  const readings = rows.map((row) => {
    // 每一行给自己的失败码与来源：笼统的 `query-failed` 不许出这一层（用户 2026-12-13）。
    const failure = dailyPulseFailureOf(row)
    return Object.freeze({
      id: row.id,
      group: row.id === 'fear-greed' ? 'sentiment' as const : 'funds' as const,
      labelKey: row.labelKey,
      state: row.state,
      value: row.value,
      change: row.change,
      ...(row.changeReason ? { changeReason: row.changeReason } : {}),
      window: row.window,
      observedAt: row.observedAt,
      ...(failure === undefined ? {} : { reason: failure.code, source: failure.source })
    })
  })
  const hasValue = readings.some((row) => row.state === 'available' || row.state === 'stale')
  const hasGap = readings.some((row) => row.state === 'unavailable' || row.state === 'source-disabled')
  return Object.freeze({
    state: hasValue ? (hasGap ? 'partial' : 'available') : 'unavailable',
    asOf,
    readings: Object.freeze(readings),
    news,
    caveats: Object.freeze([
      ...(hasGap ? ['reading-gap'] : []),
      ...(news.state === 'available' || news.state === 'empty' ? [] : ['news-unavailable']),
      ...(profiles ? [] : ['source-switches-unknown'])
    ])
  })
}

async function readDailyPulseProfiles(module: IntelligenceModule) {
  try {
    return await module.sourceProfileStore.listProfiles()
  } catch {
    return undefined
  }
}

async function readDailyPulseNews(
  module: IntelligenceModule,
  asOf: string
): Promise<Readonly<{ state: 'available' | 'empty' | 'unavailable' | 'source-disabled'; counts?: Readonly<{ bearish: number; bullish: number; mixed: number; neutral: number }>; itemCount?: number }>> {
  const query = module.newsSentiment.query
  if (!query) return Object.freeze({ state: 'unavailable' as const })
  try {
    const view = await query.query({ asOf, window: '24h', limit: 100 })
    const counts = { bearish: 0, bullish: 0, mixed: 0, neutral: 0 }
    for (const item of view.items) counts[item.polarity] += 1
    return Object.freeze({ state: view.state, counts: Object.freeze(counts), itemCount: view.items.length })
  } catch {
    return Object.freeze({ state: 'unavailable' as const })
  }
}

async function readOr<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read()
  } catch {
    return fallback
  }
}

export async function handleDescribeIntelligenceCapabilities(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const { domain = 'all' } = (input ?? {}) as DescribeCapabilitiesInput
  const language = await deps.getAppLanguage()
  const domains = DOMAIN_ORDER
    .filter((candidate) => domain === 'all' || domain === candidate)
    .map((candidate) => ({
      domain: candidate,
      capabilities: allIntelligenceAgentCapabilities
        .filter((capability) => capability.domain === candidate)
        .map((capability) => ({
          id: capability.id,
          kind: capability.kind,
          title: capability.title[language],
          description: capability.description,
          requiredFields: requiredFields(capability.inputSchema)
        }))
    }))
    .filter((group) => group.capabilities.length > 0)

  return { state: 'available', domains }
}

function requiredFields(schema: Record<string, unknown>): string[] {
  const required = schema.required
  return Array.isArray(required)
    ? required.filter((field): field is string => typeof field === 'string')
    : []
}

/** Event timeline items: keep the reading, drop the raw matcher output and decision ids. */
function projectTimelineItem(item: {
  event: {
    id: string
    sourceId: string
    sourceType: string
    title: string
    summary?: string
    url?: string
    publishedAt: string
    detectedAt: string
    category: string
    symbols: string[]
    assets: string[]
    sourceTrust: string
    marketWideCritical?: boolean
    impact?: unknown
  }
  alertStatus?: string
}): Record<string, unknown> {
  const { event } = item
  return {
    eventId: event.id,
    sourceId: event.sourceId,
    sourceType: event.sourceType,
    title: event.title,
    ...(event.summary ? { summary: event.summary } : {}),
    ...(event.url ? { url: event.url } : {}),
    publishedAt: event.publishedAt,
    detectedAt: event.detectedAt,
    category: event.category,
    symbols: [...event.symbols],
    assets: [...event.assets],
    sourceTrust: event.sourceTrust,
    ...(event.marketWideCritical === undefined ? {} : { marketWideCritical: event.marketWideCritical }),
    ...(event.impact === undefined ? {} : { impact: event.impact }),
    ...(item.alertStatus ? { alertStatus: item.alertStatus } : {})
  }
}
