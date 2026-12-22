import type { JobRunRecord } from '@platform/jobs'

import type { AnalysisRun } from '@platform/ai/analysis-run'
import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'
import { currentSourceRegistry } from '../application/sourceRegistry'
import { SYNC_RUN_LOAD_CAP, SYNC_RUN_LIMITS, type SyncAuditEntry, type SyncRunAction, type SyncRunAnalysis, type SyncRunAnalysisResult, type SyncRunOutcome, type SyncRunQuery, type SyncRunCounts, type SyncRunRow, type SyncRunWindow } from '../contracts/syncRunRecords'
import { LEGACY_JOB_DEFINITION_NAMESPACE } from '@capabilities/shared-contracts'
export { syncRunsCsv } from '../contracts/syncRunRecords'

type CatalogEntry = Readonly<{
  /** What ran, in the reader's language. */
  taskLabel: string
  action: SyncRunAction
  /** Used only when the run's payload names no source. */
  sourceId?: string
  sourceLabel?: string
  /**
   * Only the handler that actually executes an analysis produces one. Enqueuing, freezing and
   * recovery all touch analysis runs without being the run that owns one, so "action is analysis"
   * is not the same question.
   */
  producesAnalysis?: true
}>

/**
 * The analysis runs a page of task rows may refer to.
 *
 * `byJobRunId` is the durable direction (`mi_analysis_runs.job_run_id`, written back after the run
 * finishes); `byRunId` resolves the id a job carried in its own enqueue payload, which exists even
 * before that write-back lands. Reading both is what makes the column truthful today instead of
 * after another line ships.
 */
export type SyncRunAnalysisLookup = Readonly<{
  byJobRunId: ReadonlyMap<string, AnalysisRun>
  byRunId: ReadonlyMap<string, AnalysisRun>
}>

/**
 * Handler → task and source.
 *
 * The two are different questions: "AI 分析" is a task with no source, while "官方日历排期" is a task
 * whose source is the Fed calendar. Collapsing them into one column was what made the table read as
 * a list of mystery job ids.
 */
export const syncRunHandlerCatalog: Readonly<Record<string, CatalogEntry>> = {
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collectSource')]: { taskLabel: '情报源采集', action: 'collect' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMacroCalendar')]: { taskLabel: '官方日历排期', action: 'collect', sourceId: 'macro-calendar-fed', sourceLabel: '美联储官方日历' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMacroCalendar')}.manual.macro-calendar-fed`]: { taskLabel: '官方日历排期（手动）', action: 'refresh', sourceId: 'macro-calendar-fed', sourceLabel: '美联储官方日历' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMacroCalendar')}.manual.macro-calendar-bea`]: { taskLabel: '官方日历排期（手动）', action: 'refresh', sourceId: 'macro-calendar-bea', sourceLabel: 'BEA 官方发布' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshBeaOfficialReleases')]: { taskLabel: 'BEA 官方发布值', action: 'collect', sourceId: 'macro-calendar-bea', sourceLabel: 'BEA 官方发布' },
  /* 日历高档事件的 AI 解读补生成（R36 #34）：模型写字，不是分析、也不是采集；
     不登记的话运行日志这一格会直接显示裸 handler id。 */
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'calendar-event-interpretation')]: { taskLabel: '日历高档事件解读补生成', action: 'other' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'syncBlsScheduleAndValues')]: { taskLabel: 'BLS 日程与数值', action: 'collect', sourceId: 'macro-calendar-bls', sourceLabel: 'BLS 官方日历' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.economic-data`]: { taskLabel: '市场日历 · 经济数据', action: 'collect', sourceId: 'macro-calendar-0xrouter-economic-data', sourceLabel: '市场日历 · 经济数据' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.financial-events`]: { taskLabel: '市场日历 · 金融事件', action: 'collect', sourceId: 'macro-calendar-0xrouter-financial-events', sourceLabel: '市场日历 · 金融事件' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshMarketCalendar')}.central-bank-activities`]: { taskLabel: '市场日历 · 央行活动', action: 'collect', sourceId: 'macro-calendar-0xrouter-central-bank-activities', sourceLabel: '市场日历 · 央行活动' },
  /* Narwhal：一个端点、两条作业（当日 tick 与 30 天日扫），归属都落在「拥有作业的那一条事件身份」上。
     三条 0xRouter 条目等它们退役时同笔删除，现在保留 —— 否则仍在跑的旧作业会变成没有标签的裸 id。 */
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalCalendarTick')}.automatic`]: { taskLabel: '市场日历 · Narwhal 当日刷新', action: 'collect', sourceId: 'macro-calendar-narwhal-economic-data', sourceLabel: '市场日历（Narwhal）' },
  /* 休市与法定假日（R47）：一年两次请求的年表，同样按源归属，否则运行日志只剩裸 handler id。 */
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalHolidays')]: { taskLabel: '市场日历 · 休市与假日（Narwhal）', action: 'collect', sourceId: 'macro-calendar-narwhal-holidays', sourceLabel: 'Narwhal 休市日历' },
  [`${jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshNarwhalCalendarSweep')}.automatic`]: { taskLabel: '市场日历 · Narwhal 日扫（30 天）', action: 'collect', sourceId: 'macro-calendar-narwhal-economic-data', sourceLabel: '市场日历（Narwhal）' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-macro-market')]: { taskLabel: '宏观行情', action: 'collect', sourceId: 'realmarketapi-market', sourceLabel: 'RealMarketAPI 宏观行情' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-cross-asset-index')]: { taskLabel: '纳指指数', action: 'collect', sourceId: 'realmarketapi-market', sourceLabel: 'RealMarketAPI 宏观行情' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-realmarketapi-dxy')]: { taskLabel: '美元指数', action: 'collect', sourceId: 'realmarketapi-market', sourceLabel: 'RealMarketAPI 宏观行情' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-binance-xau')]: { taskLabel: 'Binance 黄金合约', action: 'collect', sourceId: 'binance-xau-futures', sourceLabel: 'Binance XAU 永续' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-binance-xau-spot')]: { taskLabel: 'Binance 黄金现货', action: 'collect', sourceId: 'binance-xau-spot', sourceLabel: 'Binance XAU 现货' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'collect-policy-path')]: { taskLabel: 'Fed 决议盘口', action: 'collect', sourceId: 'policy-path-market', sourceLabel: 'Fed 决议盘口' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'runMarketAnalysis')]: { taskLabel: 'AI 分析', action: 'analysis', producesAnalysis: true },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'freezeMarketAnalysisSnapshot')]: { taskLabel: '分析快照', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'dailyBriefing')]: { taskLabel: '每日简报', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'translateItems')]: { taskLabel: '翻译任务', action: 'other' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'scoreNewsSentiment')]: { taskLabel: '舆情评分', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'enrichNewsDocuments')]: { taskLabel: '舆情正文', action: 'collect' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'normalizeRawRecords')]: { taskLabel: '原始记录归一', action: 'other' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'recoverPendingRawRecords')]: { taskLabel: '原始记录回捞', action: 'other' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'assessChangedItems')]: { taskLabel: '变更判定', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'groupMarketAnalysisChange')]: { taskLabel: '变更分组', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'recoverMarketAnalysisRuns')]: { taskLabel: '分析恢复', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'sweepStalledAnalysisRuns')]: { taskLabel: '分析收尸', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'analysisSessionSlots')]: { taskLabel: '分析盘口', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'verifyMarketAnalysisPredictions')]: { taskLabel: '预测校验', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'refreshSentimentAggregates')]: { taskLabel: '舆情汇总', action: 'analysis' },
  [jobDefinitionIdOf(LEGACY_JOB_DEFINITION_NAMESPACE, 'retain-market-history')]: { taskLabel: '历史保留', action: 'other' }
}

const auditActionLabels: Readonly<Record<string, string>> = {
  configure: '配置变更', test: '测试连接', refresh: '手动运行', import: '导入文件', collect: '手动采集'
}

const FAILURE_CODE = /\b([a-z]+(?:-[a-z]+){1,4})\b/

export function projectSyncRun(row: JobRunRecord, analysis?: SyncRunAnalysisLookup): SyncRunRow {
  const entry = syncRunHandlerCatalog[row.handlerId]
  const at = row.completedAt ?? row.startedAt ?? row.createdAt
  const detail = row.lastError ? row.lastError.slice(0, SYNC_RUN_LIMITS.detailMaxLength) : undefined
  const durationMs = durationOf(row)
  const failureCode = failureCodeOf(row.lastError)
  return {
    at,
    runId: row.id,
    correlationId: row.id,
    taskLabel: entry?.taskLabel ?? row.handlerId,
    sources: sourcesOf(row, entry),
    handlerId: row.handlerId,
    action: entry?.action ?? 'other',
    outcome: outcomeOf(row.status),
    analysis: analysisOf(row, entry, analysis),
    ...(countsOf(row) === undefined ? {} : { counts: countsOf(row) }),
    ...(row.result?.reasonCode ? { resultReasonCode: row.result.reasonCode } : {}),
    ...(row.result?.reasons === undefined ? {} : { reasons: row.result.reasons }),
    ...(languagesOf(row) === undefined ? {} : { languages: languagesOf(row) }),
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(failureCode === undefined ? {} : { failureCode }),
    ...(detail ? { detail } : {})
  }
}

/** A product-side action, dressed as the same row so one table can show both. */
export function projectSyncAudit(entry: SyncAuditEntry): SyncRunRow {
  const described = Object.values(syncRunHandlerCatalog).find((candidate) => candidate.sourceId === entry.target)
  return {
    at: entry.at,
    runId: entry.id,
    correlationId: entry.id,
    taskLabel: auditActionLabels[entry.action] ?? entry.action,
    // The target is always a source or provider id, even when no job describes it yet.
    sources: [{ sourceId: entry.target, label: described?.sourceLabel ?? sourceLabel(entry.target) ?? entry.target }],
    handlerId: entry.action,
    action: entry.action,
    outcome: entry.outcome,
    // A configuration action never runs an analysis, so it has no analysis side at all.
    analysis: { state: 'not-applicable' },
    ...(entry.durationMs === undefined ? {} : { durationMs: entry.durationMs }),
    ...(entry.failureCode === undefined ? {} : { failureCode: entry.failureCode }),
    ...(entry.detail === undefined ? {} : { detail: entry.detail })
  }
}

/** Newest first, filtered by window, task, source and outcome, then capped. */
export function projectSyncRuns(
  runs: readonly JobRunRecord[],
  query: SyncRunQuery,
  nowMs: number,
  analysis?: SyncRunAnalysisLookup
): readonly SyncRunRow[] {
  return runs.map((run) => projectSyncRun(run, analysis))
    .filter((row) => withinWindow(row.at, query.window, nowMs))
    .filter((row) => query.sourceId === undefined || row.sources.some((source) => source.sourceId === query.sourceId))
    .filter((row) => query.outcome === undefined || row.outcome === query.outcome)
    .sort((left, right) => right.at.localeCompare(left.at))
    // 上限是装载量，不是「一页」：存储层已经按游标分页取完整个窗口，这里再按一页截断就等于把它白取。
    .slice(0, Math.min(Math.max(query.limit, 1), SYNC_RUN_LOAD_CAP))
}

/**
 * The analysis side of one task row.
 *
 * The write-back (`job_run_id`) wins because it is written after the run finishes; the id the task
 * carried when it was enqueued is the fallback for the window before that lands. A task that owns
 * an analysis but has neither is reported as `unlinked` — never as a blank cell or a zero.
 */
function analysisOf(
  row: JobRunRecord,
  entry: CatalogEntry | undefined,
  lookup: SyncRunAnalysisLookup | undefined
): SyncRunAnalysis {
  if (entry?.producesAnalysis !== true) return { state: 'not-applicable' }
  const run = lookup?.byJobRunId.get(row.id) ?? analysisRunFromPayload(row, lookup)
  return run ? { state: 'linked', result: toAnalysisResult(run) } : { state: 'unlinked' }
}

function analysisRunFromPayload(row: JobRunRecord, lookup: SyncRunAnalysisLookup | undefined): AnalysisRun | undefined {
  if (!lookup) return undefined
  const payload = row.payload && typeof row.payload === 'object' ? row.payload as Record<string, unknown> : {}
  const id = payload.analysisRunId
  return typeof id === 'string' && id ? lookup.byRunId.get(id) : undefined
}

function toAnalysisResult(run: AnalysisRun): SyncRunAnalysisResult {
  return {
    runId: run.id,
    state: run.status,
    ...(run.failureCode ? { failureCode: run.failureCode } : {}),
    ...(run.failureDetailCode ? { failureDetailCode: run.failureDetailCode } : {}),
    ...(run.startedAt ? { startedAt: run.startedAt } : {}),
    ...(run.completedAt ? { completedAt: run.completedAt } : {}),
    ...(run.modelProviderId ? { modelProviderId: run.modelProviderId } : {}),
    ...(run.modelId ? { modelId: run.modelId } : {})
  }
}

/**
 * Source ids are read from the payload, not guessed from the handler: the batch collector runs once
 * per source and the run itself says which one.
 */
function sourcesOf(row: JobRunRecord, entry: CatalogEntry | undefined): SyncRunRow['sources'] {
  const payload = row.payload && typeof row.payload === 'object' ? row.payload as Record<string, unknown> : {}
  const ids: string[] = []
  for (const key of ['sourceId', 'providerId', 'source'] as const) {
    const value = payload[key]
    if (typeof value === 'string' && value) ids.push(value)
  }
  const many = payload.sourceIds
  if (Array.isArray(many)) for (const value of many) if (typeof value === 'string' && value) ids.push(value)
  const unique = [...new Set(ids)]
  if (unique.length === 0 && entry?.sourceId) unique.push(entry.sourceId)
  // The catalogue's label is curated for this column; the registry name is the fallback for sources
  // it has never heard of.
  return unique.map((sourceId) => ({ sourceId, label: entry?.sourceLabel ?? sourceLabel(sourceId) ?? sourceId }))
}

function sourceLabel(sourceId: string): string | undefined {
  try {
    for (const items of Object.values(currentSourceRegistry().providerSourceItems)) {
      const found = items.find((source) => source.sourceId === sourceId)
      if (found) return found.displayName
    }
  } catch {
    return undefined
  }
  return undefined
}

function withinWindow(at: string, window: SyncRunWindow, nowMs: number): boolean {
  if (window === 'all') return true
  const parsed = Date.parse(at)
  return Number.isFinite(parsed) && nowMs - parsed <= SYNC_RUN_LIMITS.windowMs[window]
}

/**
 * The batch tally, when the run recorded one that adds up.
 *
 * The platform refuses to write a tally whose parts do not sum, but this is a read path: a record
 * from an older build, or a store written before that check existed, must not put four numbers on
 * screen that contradict each other. A tally that does not add up is dropped, exactly like no tally.
 */
function countsOf(row: JobRunRecord): SyncRunCounts | undefined {
  const counts = row.result?.counts
  if (counts === undefined) return undefined
  const { total, succeeded, failed, skipped } = counts
  if (![total, succeeded, failed, skipped].every((value) => Number.isInteger(value) && value >= 0)) return undefined
  if (succeeded + failed + skipped !== total) return undefined
  return { total, succeeded, failed, skipped }
}

/**
 * 这一批瞄准的语言，来自入队时写死的快照（`payload.targetLocale`）。
 *
 * 为什么读 payload 而不另存一份：语言是**任务参数**，平台已明确它不进运行结论
 * （`JobRunOutcome` 里没有它的位置）；再存一份就有两处要同步。
 */
function languagesOf(row: JobRunRecord): readonly string[] | undefined {
  if (!row.payload || typeof row.payload !== 'object') return undefined
  const value = (row.payload as Record<string, unknown>).targetLocale
  if (typeof value === 'string' && value.trim().length > 0) return [value]
  if (Array.isArray(value)) {
    const many = value.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    return many.length > 0 ? many : undefined
  }
  return undefined
}

function outcomeOf(status: JobRunRecord['status']): SyncRunOutcome {
  if (status === 'completed') return 'succeeded'
  if (status === 'failed') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  return 'running'
}

function durationOf(row: JobRunRecord): number | undefined {
  const start = Date.parse(row.startedAt ?? row.createdAt)
  const end = row.completedAt ? Date.parse(row.completedAt) : Number.NaN
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined
}

/** `provider-disabled`, `parser-output-empty`: a hyphenated token is the failure code. */
function failureCodeOf(error: string | undefined): string | undefined {
  return error ? FAILURE_CODE.exec(error)?.[1] : undefined
}
