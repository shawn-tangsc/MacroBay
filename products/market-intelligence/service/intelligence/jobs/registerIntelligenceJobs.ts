import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceArchiveService } from '../application/intelligenceArchiveService'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { IntelligenceReplayService } from '../application/intelligenceReplayService'
import type { RawRecordStore } from '../application/rawRecordStore'
import type { IntelligenceTranslationService } from '../application/intelligenceTranslationService'
import type { createNewsSentimentEnrichmentService } from '../news-sentiment/newsSentimentEnrichmentService'
import type { createNewsSentimentScoringService } from '../news-sentiment/newsSentimentScoringService'
import { isDefillamaStablecoinRetiredPath } from '../application/sourceCatalog'
import { isZeroXRouterSource } from '../application/zeroXRouterSourcePolicy'
import { getSource } from '../application/providerRegistry'
import { settledSegmentDriftLogLine, type SettledSegmentDrift } from '../capital-conditions/settledSegmentDrift'
import type { TranslateIntelligenceItemsJobInput } from '../schema/intelligenceTranslation'
import { enqueueIntelligencePipelineJobs } from './enqueueIntelligencePipelineJobs'
import { registerRawRecordRecoveryJob } from './rawRecordRecoveryJob'
import { beginSourceCollectionStreamLine } from './sourceCollectionStreamLine'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_REEVALUATE_CLUSTERS_JOB,
  INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB,
  INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB,
  INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB,
  INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB,
  INTELLIGENCE_REINDEX_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from './intelligenceJobIds'

export function registerIntelligenceJobs(
  jobRuntime: JobRuntime,
  deps: {
    pipeline: IntelligencePipeline
    archiveService?: IntelligenceArchiveService
    replayService?: IntelligenceReplayService
    translationService?: Pick<IntelligenceTranslationService, 'translateItems'>
    newsSentiment?: {
      enrichItems: ReturnType<typeof createNewsSentimentEnrichmentService>['enrichItems']
      scoreItems: ReturnType<typeof createNewsSentimentScoringService>['scoreItems']
    }
    capitalConditions?: { refresh: () => Promise<unknown> }
    etfFlowHistory?: { refresh: () => Promise<Readonly<{ state: string; reason?: string }>> }
    fundingRateHistory?: { refresh: () => Promise<unknown> }
    openInterest?: { refresh: (input?: Readonly<{ log?: (entry: Readonly<{ level: 'warn'; message: string }>) => void | Promise<void> }>) => Promise<unknown> }
    /** 定时回捞用它量队列长度；省略时回捞照常注册（不早退），不会静默关掉。 */
    rawRecordStore?: Pick<RawRecordStore, 'listUnprocessed'>
  }
): void {
  const { pipeline, archiveService, replayService, translationService } = deps

  // 归一化不能只等「启动」或「该源有新记录」：采集全部命中去重时队列会整段停住（0.4.5 #44）。
  registerRawRecordRecoveryJob(jobRuntime, {
    normalizeRawRecords: pipeline.normalizeRawRecords,
    ...(deps.rawRecordStore === undefined
      ? {}
      : { pendingRawRecordCount: () => deps.rawRecordStore!.listUnprocessed().length })
  })

  jobRuntime.registerHandler(INTELLIGENCE_COLLECT_SOURCE_JOB, async (payload, context) => {
    const input = payload as { sourceId: string; runId?: string }
    await context.log({ level: 'info', message: `Collecting source ${input.sourceId}.` })
    const runId = input.runId ?? context.jobRunId
    const collectionLog = beginSourceCollectionStreamLine({ sourceId: input.sourceId })
    try {
    if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
      const refreshed = await deps.capitalConditions?.refresh()
      /**
       * 这一轮读到哪两天的数、写没写库、已结算那段被改了多少——**必须自己说出来**（2026-12-02）。
       *
       * 那天卡片与源端对不上，而这条路径一个字都没记：`refresh()` 之后直接 return，只能事后从
       * state 文件的快照历史倒推「01:11 读到的是旧版整文件」。一行日志、零成本，换的是下次翻到
       * 那一轮就知道它读到了哪一版。不打整段 payload、不带任何凭据。
       */
      await context.log({
        level: readStablecoinRefreshState(refreshed) === 'unavailable' ? 'warn' : 'info',
        message: stablecoinRefreshLogMessage(refreshed)
      })
      collectionLog.finish()
      return
    }
    // 路由按「这个源声明了 etf-net-flow」走，不认具体 id：以后加源只改注册表声明。
    // 旧锚的分支留着只为过渡期——它 collection 落成 none 后不会再有作业。
    if (getSource(input.sourceId)?.provides?.includes('etf-net-flow') === true || isZeroXRouterSource(input.sourceId)) {
      const refreshed = await deps.etfFlowHistory?.refresh()
      // 这一轮到底写没写，运行记录里要自己说出来：`unavailable` 时库里的 `last_attempt_at` 不动，
      // 界面上只剩「采集完成」，读者和我们都只能猜（2026-11-17 查了半天的那次）。
      if (refreshed !== undefined) {
        await context.log({
          level: refreshed.state === 'unavailable' ? 'warn' : 'info',
          message: `ETF window refresh: ${refreshed.state}${refreshed.reason ? ` (${refreshed.reason})` : ''}.`
        })
      }
      collectionLog.finish()
      return
    }
    // One source, two series: the funding rate and the notional open interest it cannot be
    // read without. Both live behind this source's single enable switch, so both are
    // refreshed here rather than in a second job definition.
    if (input.sourceId === 'binance-futures-positioning') {
      await deps.fundingRateHistory?.refresh()
      await deps.openInterest?.refresh({ log: context.log })
      collectionLog.finish()
      return
    }
    // 这个源在这次采集**之前**库里有没有条目：没有就是「建档」那一轮（一次几百条也不该响一遍）。
    // 条目是 normalize 才建的，所以此刻读到的还是上一轮的结果。
    const sourceHadItems = deps.pipeline.listItems().some((item) => item.sourceId === input.sourceId)
    const result = await pipeline.collectSource({
      sourceId: input.sourceId,
      runId
    })
    // 一次采集必须留下可查的数字（用户 2026-11-07）：以前这里什么都不记，于是
    // 「今天真的没有新文章」与「抓到了但一条没写进去」在运行记录里长得一模一样。
    //
    // 平台的运行结论只收四个计数（总数 = 成功 + 失败 + 跳过），所以按语义映射：
    //   总数 = 解析出的条目、成功 = 真正新增、跳过 = 被去重挡住；没采成时`失败 = 1` + 原因码。
    // 这样「成功但 0 条新」是 `{total:25, succeeded:0, skipped:25}`、
    // 「抓不到」是 `{total:0, failed:1, reasonCode:'collect.failed'}`——必然长得不一样。
    const { counts } = result
    await context.log({
      level: result.reasonCode === undefined ? 'info' : 'warn',
      message: `Collected ${input.sourceId}: ${counts.httpCalls} request(s), ${counts.fetchedBytes} byte(s), `
        + `${counts.parsed} parsed, ${counts.appended} new, ${counts.duplicates} duplicate`
        + (result.reasonCode === undefined ? '.' : `; ${result.reasonCode}: ${result.reason ?? ''}`)
        + (result.diagnostic === undefined ? '' : ` [${result.diagnostic}]`)
    })
    // 抓住了正文却一条都没解析出来：对 RSS 这类源来说这不是「今天很安静」，是源坏了。
    const empty = result.reasonCode === undefined && counts.httpCalls > 0 && counts.parsed === 0
    const reasonCode = result.reasonCode ?? (empty ? 'collect.empty' : undefined)
    await context.result?.({
      counts: reasonCode === undefined
        ? { total: counts.parsed, succeeded: counts.appended, failed: 0, skipped: counts.duplicates }
        // 失败那一轮也要算得平（`total = succeeded + failed + skipped`）：写成 `total: 0` 会被平台的
        // `assertJobRunOutcome` 整条拒写，运行记录里只剩 `job-run-outcome-rejected:counts-do-not-add-up`，
        // 于是「这个源今天失败了几轮、为什么」在按运行结果统计时全是空的（2026-11-26 查 CFTC 时发现）。
        : { total: 1, succeeded: 0, failed: 1, skipped: 0 },
      ...(reasonCode === undefined ? {} : { reasonCode })
    })
    await enqueueIntelligencePipelineJobs(jobRuntime, result.queuedJobs, {
      sourceId: input.sourceId,
      ...(sourceHadItems ? {} : { firstCollection: true })
    })
    if (reasonCode === undefined) {
      collectionLog.finish({ counts: result.counts })
    } else {
      collectionLog.fail({ counts: result.counts, reason: result.reason ?? reasonCode, reasonCode })
    }
    } catch (error) {
      collectionLog.fail({ reason: error instanceof Error ? error.message : String(error) })
      throw error
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB, async (payload, context) => {
    const input = payload as { sourceId?: string; limit?: number; newItemIds?: string[]; firstCollection?: boolean }
    const result = await pipeline.normalizeRawRecords(input)
    await enqueueIntelligencePipelineJobs(jobRuntime, result.queuedJobs, {
      sourceId: input.sourceId,
      newItemIds: result.newItemIds,
      ...(result.backfillItemIds.length > 0 ? { backfillItemIds: result.backfillItemIds } : {}),
      ...(input.firstCollection ? { firstCollection: true } : {})
    })
    // 三种情况各说各的（2026-11-21）：跑完了 / 有记录解析失败但没挡住队列 / 有新闻条目超过一天
    // 还没归一化出来。最后一种正是这次被静默盖住的事故——采集全绿、新闻却是两天前的。
    const level = result.failedCount > 0 || result.staleNewsCount > 0 || result.staleReceivedCount > 0
      ? 'warn'
      : 'info'
    await context.log({
      level,
      message: `Normalized pending raw records: ${result.processedCount} processed, ${result.failedCount} failed, `
        + `${result.staleNewsCount} news pending over 24h, ${result.staleReceivedCount} records pending over 24h.`
    })
  })

  jobRuntime.registerHandler(INTELLIGENCE_TRANSLATE_ITEMS_JOB, async (payload, context) => {
    if (!translationService) {
      await context.log({ level: 'warn', message: 'Translation service unavailable.' })
      return
    }
    const result = await translationService.translateItems(payload as TranslateIntelligenceItemsJobInput)
    await context.log({
      level: 'info',
      message: `Translated ${result.processed} item(s); ${result.failed} failed.`
    })
    // 只写真跑出来的结论：抛错或没算出数的批走不到这里，旧行就是「无计数」，
    // 不会被补成 0/0/0/0 混进成功率的分母。
    if (result.counts) {
      await context.result?.({
        counts: result.counts,
        ...(result.reasonCode ? { reasonCode: result.reasonCode } : {}),
        ...(result.reasons ? { reasons: result.reasons } : {})
      })
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_ENRICH_NEWS_DOCUMENTS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; rebuild?: boolean; limit?: number; firstCollection?: boolean }
    if (!deps.newsSentiment) {
      await context.log({ level: 'warn', message: 'News sentiment service unavailable.' })
      return
    }
    // 读者「重建」要重抓全量：服务没有分页，不传 limit 就是一遍全做（用户 2026-12-13 撤按轮次额度）。
    const result = await deps.newsSentiment.enrichItems(input.rebuild ? {} : { itemIds: input.itemIds, limit: input.limit })
    await context.log({
      level: 'info',
      message: `Enriched ${result.processed} news item(s); ${result.available} available, ${result.tooShort} short, ${result.failed} failed.`
    })
    if (input.rebuild) {
      await enqueueIntelligencePipelineJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], { rebuild: true })
    } else if (input.itemIds?.length) {
      await enqueueIntelligencePipelineJobs(jobRuntime, [INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB], {
        newItemIds: input.itemIds,
        ...(input.firstCollection ? { firstCollection: true } : {})
      })
    }
  })

  jobRuntime.registerHandler(INTELLIGENCE_SCORE_NEWS_SENTIMENT_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; rebuild?: boolean; limit?: number; firstCollection?: boolean }
    if (!deps.newsSentiment) {
      await context.log({ level: 'warn', message: 'News sentiment service unavailable.' })
      return
    }
    // **评分前再补一次正文**（用户 2026-12-10：尽量每条都有正文；每条总共两次机会，入库一次、这里一次）。
    // 只补「还没有可用正文」的那几条；不再写死每轮 10 条（用户 2026-12-13 撤按轮次额度），坏了不拖住这一轮。
    if (!input.rebuild) {
      const enriched = await deps.newsSentiment.enrichItems({ ...(input.itemIds === undefined ? {} : { itemIds: input.itemIds }) })
      if (enriched.processed > 0) {
        await context.log({ level: 'info', message: `Pre-score body top-up: ${enriched.available} available, ${enriched.tooShort} short, ${enriched.failed} failed.` })
      }
    }
    const result = await deps.newsSentiment.scoreItems({
      ...(input.rebuild ? { limit: 500 } : { itemIds: input.itemIds, limit: input.limit }),
      ...(input.rebuild ? { rebuild: true } : {}),
      // 建档那一轮整轮不发（`firstCollection` 由采集侧按「这个源之前库内 0 条」给出）。
      ...(input.firstCollection ? { suppressArrivalNotices: true } : {})
    })
    await context.log({
      level: 'info',
      // `unjudged` 必须出现在这里：这一轮「有几条没判出来」是可查的事实，不是一次静默跳过。
      message: `Scored ${result.processed} news item(s); model ${result.model}, rules ${result.rules}, `
        + `unjudged ${result.unjudged}, skipped ${result.skipped}.`
    })
    // 新闻的严重度只能在这一步之后才成立（判定刚写下来）。重建是重算历史，不是新事件，不补触发。
    // R39：新闻判定落地后不再补分析触发——按条解读只有读者手动那一次。
  })

  jobRuntime.registerHandler(INTELLIGENCE_ASSESS_CHANGED_ITEMS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[] }
    await pipeline.assessChangedItems(input)
    await context.log({ level: 'info', message: 'Assessed changed intelligence items.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REFRESH_SENTIMENT_AGGREGATES_JOB, async (payload, context) => {
    const input = payload as { scopeKey?: string; horizon?: '15m' | '1h' | '4h' | '24h'; itemIds?: string[] }
    await pipeline.refreshSentimentAggregates(input)
    await context.log({ level: 'info', message: 'Refreshed sentiment aggregates.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REEVALUATE_CLUSTERS_JOB, async (payload, context) => {
    const input = payload as { itemIds?: string[]; clusterId?: string }
    await pipeline.assessChangedItems({ itemIds: input.itemIds })
    await context.log({ level: 'info', message: `Re-evaluated cluster ${input.clusterId ?? 'scoped items'}.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REEVALUATE_SENTIMENT_SCOPES_JOB, async (payload, context) => {
    const input = payload as { scopeKey?: string; horizon?: '15m' | '1h' | '4h' | '24h' }
    await pipeline.refreshSentimentAggregates({
      scopeKey: input.scopeKey ?? 'global',
      horizon: input.horizon ?? '1h'
    })
    await context.log({ level: 'info', message: 'Re-evaluated sentiment scopes.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_ARCHIVE_COMPACTION_JOB, async (payload, context) => {
    const input = payload as { sourceId: string; retentionMode?: 'compact' | 'balanced' | 'extended' }
    if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
      await context.log({ level: 'info', message: 'Archive skipped for retired source.' })
      return
    }
    if (!archiveService) {
      await context.log({ level: 'warn', message: 'Archive service unavailable.' })
      return
    }
    const result = await archiveService.compactSource({
      sourceId: input.sourceId,
      retentionMode: input.retentionMode ?? 'balanced'
    })
    /* 原文外置已退休（2026-11-20）：这个任务**只做译文压缩**，不再有「归档原始记录」这件事。
       日志照实说，别让读日志的人以为原文还被这个任务搬过。 */
    await context.log({ level: 'info', message: `Compacted ${result.translationRemoved} translation records; raw payload archiving is retired.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_PARQUET_EXPORT_JOB, async (_payload, context) => {
    await context.log({ level: 'info', message: 'Parquet export skipped: not implemented in v1.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_PURGE_JOB, async (_payload, context) => {
    await context.log({ level: 'info', message: 'Purge skipped: explicit purge policy required.' })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REPLAY_WINDOW_JOB, async (payload, context) => {
    const input = payload as {
      sourceId: string
      from?: string
      to?: string
      rawRecordIds?: string[]
    }
    if (isDefillamaStablecoinRetiredPath(input.sourceId)) {
      await context.log({ level: 'info', message: 'Replay skipped for retired source.' })
      return
    }
    if (!replayService) {
      await context.log({ level: 'warn', message: 'Replay service unavailable.' })
      return
    }
    const result = await replayService.replayWindow(input)
    await context.log({ level: 'info', message: `Replayed ${result.replayedCount} raw records.` })
  })

  jobRuntime.registerHandler(INTELLIGENCE_REINDEX_JOB, async (payload, context) => {
    const input = payload as { sourceId?: string; limit?: number }
    await pipeline.normalizeRawRecords({ sourceId: input.sourceId, limit: input.limit ?? 100 })
    await pipeline.assessChangedItems({})
    await context.log({ level: 'info', message: 'Reindexed intelligence records.' })
  })
}

/**
 * 稳定币刷新那一行的正文。**入参是 `unknown`**：调用方只承诺「refresh 会给点什么」，
 * 这里按结构读，读不到就写 `unrecorded`——不猜、不拿上一轮的数顶。
 */
export function stablecoinRefreshLogMessage(refreshed: unknown): string {
  const state = readStablecoinRefreshState(refreshed)
  // `wrote` 由状态推出来，不另设入参：只有 `updated` 才是写库，`unchanged` 就是「成功了但判成没变」——
  // 2026-12-02 那天的关键一句正是这个状态。
  const wrote = state === 'updated' ? 'yes' : state === 'unchanged' ? 'no' : 'unknown'
  const detail = readStablecoinRefreshDetail(refreshed)
  const parts = [`state=${state}`, `wrote=${wrote}`]
  parts.push(detail.verifiedAt === undefined ? 'verifiedAt=unrecorded' : `verifiedAt=${detail.verifiedAt}`)
  parts.push(detail.lastDays === undefined
    ? 'lastDays=unrecorded'
    : `lastDays=${detail.lastDays.map((row) => `${row.tradingDate}:${row.totalUsd}`).join(',')}`)
  if (detail.drift !== undefined) parts.push(settledSegmentDriftLogLine(detail.drift))
  const headers = detail.responseHeaders
  if (headers?.etag !== undefined) parts.push(`etag=${headers.etag}`)
  if (headers?.age !== undefined) parts.push(`age=${headers.age}`)
  if (headers?.cfCacheStatus !== undefined) parts.push(`cfCacheStatus=${headers.cfCacheStatus}`)
  return `Stablecoin refresh: ${parts.join(' ')}.`
}

/** 状态。形状不认识时记 `unknown`——不猜成 `unchanged`，那会把读到的东西说成没变。 */
export function readStablecoinRefreshState(value: unknown): string {
  if (!isPlainRecord(value)) return 'unknown'
  return typeof value.state === 'string' && value.state.length > 0 ? value.state : 'unknown'
}

type StablecoinRefreshLogDetail = Readonly<{
  verifiedAt?: string
  lastDays?: readonly Readonly<{ tradingDate: string; totalUsd: number }>[]
  drift?: SettledSegmentDrift
  responseHeaders?: Readonly<{ etag?: string; age?: string; cfCacheStatus?: string }>
}>

/** 结构化地读那几格：字段缺席就是缺席，坏行丢掉，不补、不换算。 */
function readStablecoinRefreshDetail(value: unknown): StablecoinRefreshLogDetail {
  if (!isPlainRecord(value)) return {}
  const verifiedAt = typeof value.verifiedAt === 'string' && value.verifiedAt.length > 0 ? value.verifiedAt : undefined
  const lastDays = Array.isArray(value.lastDays)
    ? value.lastDays.filter(isStablecoinDayRow).slice(-2)
    : []
  const drift = isSettledSegmentDrift(value.drift) ? value.drift : undefined
  const headers = isPlainRecord(value.responseHeaders) ? readResponseHeaderFields(value.responseHeaders) : undefined
  return Object.freeze({
    ...(verifiedAt === undefined ? {} : { verifiedAt }),
    ...(lastDays.length === 0 ? {} : { lastDays: Object.freeze(lastDays) }),
    ...(drift === undefined ? {} : { drift }),
    ...(headers === undefined ? {} : { responseHeaders: headers })
  })
}

function isStablecoinDayRow(value: unknown): value is Readonly<{ tradingDate: string; totalUsd: number }> {
  return isPlainRecord(value) &&
    typeof value.tradingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.tradingDate) &&
    typeof value.totalUsd === 'number' && Number.isFinite(value.totalUsd)
}

function isSettledSegmentDrift(value: unknown): value is SettledSegmentDrift {
  return isPlainRecord(value) &&
    (value.outcome === 'coherent' || value.outcome === 'restated') &&
    [value.comparedDays, value.changedDays, value.maxDayDeltaRatio, value.changedBeforeDays]
      .every((entry) => typeof entry === 'number' && Number.isFinite(entry))
}

function readResponseHeaderFields(value: Record<string, unknown>): Readonly<{ etag?: string; age?: string; cfCacheStatus?: string }> | undefined {
  const read = (key: string): string | undefined => {
    const entry = value[key]
    return typeof entry === 'string' && entry.length > 0 && entry.length <= 200 ? entry : undefined
  }
  const etag = read('etag')
  const age = read('age')
  const cfCacheStatus = read('cfCacheStatus')
  if (etag === undefined && age === undefined && cfCacheStatus === undefined) return undefined
  return Object.freeze({
    ...(etag === undefined ? {} : { etag }),
    ...(age === undefined ? {} : { age }),
    ...(cfCacheStatus === undefined ? {} : { cfCacheStatus })
  })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
