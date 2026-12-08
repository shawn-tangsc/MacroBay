import { createHash, randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { marketAnalysisTimelineLimits } from '../../../contracts/marketAnalysisTimelineLimits'
import type {
  AnalysisRun,
  AnalysisSummary,
  EvidenceSnapshot,
  EventGroup,
  Prediction,
  PredictionLedgerCondition,
  PredictionLedgerEntry,
  PredictionVerification,
  TimelineEntry
} from '../../../contracts/marketAnalysisContracts'
import { PREDICTION_LEDGER_SHAPE_POLICY } from '../../../contracts/marketAnalysisContracts'
import { recordRunAuthor as recordRunAuthorIn } from './marketAnalysisRunAuthor'
import {
  parseSignalEvidence, signalEvidenceJson, type SignalEvidence
} from '../../../contracts/moduleSignalEvidence'
import { SignalLedgerError, signalLedgerErrorCodes } from '../../../contracts/signalLedgerErrors'
import { ledgerClaimPreviousOf } from './signalLedgerPreviousValues'
import { canonicalizeMarketAnalysisJson } from '../analysis/analysisHash'
import { createMarketAnalysisSqlite, type MarketAnalysisSqlite } from './marketAnalysisSqlite'
import { assembleMarketAnalysisStores, type MarketAnalysisRepositoryStores } from './marketAnalysisStoreAssembly'
import {
  retainMarketAnalysis, writeAnalysisMetaNote,
  type MarketAnalysisRetentionInput, type MarketAnalysisRetentionResult
} from './marketAnalysisRetention'
import { linkRunJobRun as attachRunJobRun, linkTriggerLedgerRun as attachTriggerLedgerRun, triggerEntryOf } from './marketAnalysisRunLinks'
import { latestQueuedReadingScenarioIndex, listLatestSignalLedgerStates } from './marketAnalysisSignalLedger'
import { runsByIds } from './marketAnalysisRunsByIds'
import { migrateAnalysisSchema } from './marketAnalysisMigration'
import { createRequestRefusalStore } from './marketAnalysisRequestRefusalStore'
import type { AnalysisFailedRunPage } from './marketAnalysisFailedRunRepository'
import { failureEpisodeFor } from './marketAnalysisFailureEpisode'
import {
  fromEventGroup, fromLedger, fromRun, fromSnapshot, fromTimeline, requireSummaryAnalysisKind,
  restateAsSkipped, stableMergeKey, validateArchiveMetadata, validateEventGroup, validateRun,
  validateSnapshot, validateSummaryReferences, type MarketAnalysisArchiveMetadata, type StoredRow
} from './marketAnalysisRepositoryRows'

/** 归档元数据的形状与「怎么校验它」在同一处：行换算模块拥有它，这里只转出去。 */
export type { MarketAnalysisArchiveMetadata } from './marketAnalysisRepositoryRows'

const MARKET_ANALYSIS_SCHEMA_VERSION = 7
const DEFAULT_TIMELINE_PAGE_SIZE = marketAnalysisTimelineLimits.pageItems
const MAX_TIMELINE_PAGE_SIZE = marketAnalysisTimelineLimits.pageItems
const CURSOR_TTL_MS = 15 * 60 * 1000

// 两个冻结失败原因码搬到 `analysisFreezeReasonCodes`（体积门禁：本文件已到 500 行上限）。
// 这里保留同名再导出，调用方一个都不用改。
import { signalTriggerRetryPolicy } from '../analysis/analysisFreezeReasonCodes'
export { classifyFreezeFailure, signalFreezeFailureCodes, signalFreezeJobFailedReasonCode, signalTriggerRetryPolicy } from '../analysis/analysisFreezeReasonCodes'

export const marketAnalysisStoragePolicy = Object.freeze({
  owner: 'products/market-intelligence/service/intelligence/store',
  schemaVersion: MARKET_ANALYSIS_SCHEMA_VERSION,
  defaultTimelinePageSize: DEFAULT_TIMELINE_PAGE_SIZE,
  maximumTimelinePageSize: MAX_TIMELINE_PAGE_SIZE,
  cursorTtlMs: CURSOR_TTL_MS
})

export type MarketAnalysisTimelinePage = Readonly<{ items: TimelineEntry[]; nextCursor: string | null }>
export type MarketAnalysisRepository = Readonly<ReturnType<typeof createRepository>>
type Row = StoredRow
type RepositoryInput = ({ filePath: string; storage?: never } | { storage: MarketAnalysisSqlite; filePath?: never })

export function createMarketAnalysisRepository(input: RepositoryInput): MarketAnalysisRepository {
  const owned = !input.storage
  const sqlite = input.storage ?? createMarketAnalysisSqlite(input.filePath!)
  try {
    // 装配（迁移 + 三个存储）也在这层 try 里：迁移失败时，自开的库要和其它失败一样被关掉，
    // 否则一次坏库会留下一个句柄，下次重开就成了「文件被占用」。
    const stores = assembleMarketAnalysisStores(sqlite, MARKET_ANALYSIS_SCHEMA_VERSION)
    return createRepository(sqlite, owned, stores)
  } catch (error) {
    if (owned) sqlite.close()
    throw error
  }
}

function createRepository(sqlite: MarketAnalysisSqlite, owned: boolean, stores: MarketAnalysisRepositoryStores) {
  const { analysisIo, records, retry } = stores
  const cursors = new Map<string, Readonly<{ eventGroupId?: string; occurredAt: string; id: string; expiresAt: number }>>()

  return {
    migrate() { migrateAnalysisSchema(sqlite.database, MARKET_ANALYSIS_SCHEMA_VERSION) },
    analysisIo,
    records,
    retry,
    inspectSchema() {
      const tables = (sqlite.database.prepare("select name from sqlite_schema where type = 'table' and name like 'mi_analysis_%' order by name").all() as Row[]).map(row => String(row.name))
      const migrationRows = Number((sqlite.database.prepare('select count(*) as count from mi_analysis_migrations').get() as Row).count)
      return { tables, migrationRows }
    },
    appendEventGroup(value: EventGroup) {
      validateEventGroup(value)
      if (value.currentSummaryId && !exists(sqlite, 'mi_analysis_summaries', value.currentSummaryId)) throw new Error('analysis-summary-not-found')
      if (value.supersededByGroupId && !exists(sqlite, 'mi_analysis_event_groups', value.supersededByGroupId)) throw new Error('analysis-event-group-not-found')
      sqlite.database.prepare(`insert into mi_analysis_event_groups (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,current_summary_id,superseded_by_group_id,revision,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) on conflict(id) do update set status=excluded.status, last_observed_at=excluded.last_observed_at, review_deadline_at=excluded.review_deadline_at, event_refs_json=excluded.event_refs_json, trigger_count=excluded.trigger_count, review_count=excluded.review_count, current_summary_id=excluded.current_summary_id, superseded_by_group_id=excluded.superseded_by_group_id, revision=excluded.revision, updated_at=excluded.updated_at`).run(
        value.id, value.schemaVersion, value.status, value.groupType, value.mergeKey, value.firstObservedAt, value.lastObservedAt, value.reviewDeadlineAt, json(value.eventRefs), value.triggerCount, value.reviewCount, value.currentSummaryId, value.supersededByGroupId, value.revision, value.createdAt, value.updatedAt)
    },
    getEventGroup(id: string) { const row = sqlite.database.prepare('select * from mi_analysis_event_groups where id = ?').get(id) as Row | undefined; return row ? fromEventGroup(row) : undefined },
    listEventGroups() { return (sqlite.database.prepare('select * from mi_analysis_event_groups order by updated_at desc, id desc').all() as Row[]).map(fromEventGroup) },
    findEventGroupByMergeKey(mergeKey: string) {
      const stableKey = stableMergeKey(mergeKey)
      const rows = sqlite.database.prepare("select * from mi_analysis_event_groups where status in ('open','monitoring') order by updated_at desc, revision desc").all() as Row[]
      const row = rows.find(candidate => stableMergeKey(String(candidate.merge_key)) === stableKey)
      return row ? fromEventGroup(row) : undefined
    },
    appendSnapshot(value: EvidenceSnapshot, archive?: MarketAnalysisArchiveMetadata) {
      validateSnapshot(value)
      validateArchiveMetadata(archive)
      if (!exists(sqlite, 'mi_analysis_event_groups', value.eventGroupId)) throw new Error('analysis-event-group-not-found')
      sqlite.database.prepare(`insert into mi_analysis_snapshots (id,schema_version,event_group_id,as_of,data_cutoff,snapshot_hash,profile_id,facts_json,missing_domains_json,caveats_json,evidence_refs_json,source_health_json,trigger_json,created_at,policy_version,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(value.id, value.schemaVersion, value.eventGroupId, value.asOf, value.dataCutoff, value.snapshotHash, value.profileId, json(value.facts), json(value.missingDomains), json(value.caveats), json(value.evidenceRefs), json(value.sourceHealth), value.trigger ? json(value.trigger) : null, value.createdAt, value.policyVersion, archive?.archiveRef ?? null, archive?.archiveHash ?? null, archive?.archiveBytes ?? null, archive?.archiveSchemaVersion ?? null, archive?.archiveStatus ?? null)
    },
    listSnapshots(eventGroupId: string) {
      return (sqlite.database.prepare('select * from mi_analysis_snapshots where event_group_id = ? order by rowid asc').all(eventGroupId) as Row[]).map(fromSnapshot)
    },
    getSnapshot(id: string) {
      const row = sqlite.database.prepare('select * from mi_analysis_snapshots where id = ?').get(id) as Row | undefined
      return row ? fromSnapshot(row) : undefined
    },
    enqueueRun(value: AnalysisRun) {
      validateRun(value)
      const existing = sqlite.database.prepare('select * from mi_analysis_runs where idempotency_key = ?').get(value.idempotencyKey) as Row | undefined
      if (existing) return { created: false, run: fromRun(existing) }
      const snapshot = sqlite.database.prepare('select event_group_id, snapshot_hash from mi_analysis_snapshots where id=?').get(value.snapshotId) as Row | undefined
      if (!exists(sqlite, 'mi_analysis_event_groups', value.eventGroupId) || !snapshot || snapshot.event_group_id !== value.eventGroupId || snapshot.snapshot_hash !== value.snapshotHash) throw new Error('analysis-reference-not-found')
      sqlite.database.prepare(`insert into mi_analysis_runs (id,schema_version,analysis_kind,module_id,trigger_event_key,event_group_id,snapshot_id,snapshot_hash,analysis_phase,trigger_key,idempotency_key,status,attempt,retry_of_run_id,model_provider_id,model_id,policy_version,prompt_version,skill_version,output_schema_version,job_run_id,trace_id,failure_code,failure_detail_code,validation_mode,queued_at,started_at,completed_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(value.id, value.schemaVersion, value.analysisKind, value.moduleId ?? null, value.triggerEventKey ?? null, value.eventGroupId, value.snapshotId, value.snapshotHash, value.analysisPhase, value.triggerKey, value.idempotencyKey, value.status, value.attempt, value.retryOfRunId, value.modelProviderId, value.modelId, value.policyVersion, value.promptVersion, value.skillVersion, value.outputSchemaVersion, value.jobRunId, value.traceId, value.failureCode, value.failureDetailCode, value.validationMode ?? null, value.queuedAt, value.startedAt, value.completedAt)
      // 返回的就是落库的那一行：写侧把缺席归一成 null，回给调用方的对象不能还是缺席——
      // 否则同一个入队方第一次拿到缺席、重复入队拿到 null，两种「没有模块」在下游成了两个东西。
      return { created: true, run: { ...value, moduleId: value.moduleId ?? null, authorBotId: value.authorBotId ?? null, triggerEventKey: value.triggerEventKey ?? null } }
    },
    getRun(id: string) { const row = sqlite.database.prepare('select * from mi_analysis_runs where id = ?').get(id) as Row | undefined; return row ? fromRun(row) : undefined },
    listRuns() { return (sqlite.database.prepare('select * from mi_analysis_runs order by queued_at desc, id desc').all() as Row[]).map(fromRun) },
    /**
     * 失败运行分页。类别过滤仍在唯一的 reader 里（`records.listFailedRuns`），这里只暴露给
     * 服务层与 IPC；市场失败页只认市场线，新闻解读的失败留在新闻抽屉。
     */
    listFailedRuns(input: Readonly<{ cursor?: string | null; limit?: number }>): AnalysisFailedRunPage {
      return records.listFailedRuns({ analysisKind: 'market', ...input })
    },
    ...createRequestRefusalStore(sqlite.database, MARKET_ANALYSIS_SCHEMA_VERSION),
    getSnapshotArchive(id: string) {
      const row = sqlite.database.prepare('select archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status from mi_analysis_snapshots where id=?').get(id) as Row | undefined
      return row?.archive_ref ? { archiveRef: String(row.archive_ref), archiveHash: String(row.archive_hash), archiveBytes: Number(row.archive_bytes), archiveSchemaVersion: Number(row.archive_schema_version), archiveStatus: row.archive_status as MarketAnalysisArchiveMetadata['archiveStatus'] } : undefined
    },
    getSummaryArchive(id: string) {
      const row = sqlite.database.prepare('select archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status from mi_analysis_summaries where id=?').get(id) as Row | undefined
      return row?.archive_ref ? { archiveRef: String(row.archive_ref), archiveHash: String(row.archive_hash), archiveBytes: Number(row.archive_bytes), archiveSchemaVersion: Number(row.archive_schema_version), archiveStatus: row.archive_status as MarketAnalysisArchiveMetadata['archiveStatus'] } : undefined
    },
    updateRunStatus(value: Readonly<{ id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }>) {
      if (value.status === 'queued' || value.status === 'running' || value.status === 'succeeded') throw new Error('analysis-run-status-transition-invalid')
      const result = sqlite.database.prepare('update mi_analysis_runs set status=?, completed_at=coalesce(?,completed_at), failure_code=coalesce(?,failure_code), failure_detail_code=coalesce(?,failure_detail_code), notification_episode_run_id=coalesce(notification_episode_run_id,?) where id=? and status not in (\'succeeded\',\'failed\',\'cancelled\',\'invalid-output\',\'stale\',\'superseded\')').run(value.status, value.completedAt ?? null, value.failureCode ?? null, value.failureDetailCode ?? null, failureEpisodeFor(sqlite.database, value.id, value.status), value.id)
      return Number(result.changes) === 1
    },
    claimRun(id: string, startedAt: string) {
      return Number(sqlite.database.prepare("update mi_analysis_runs set status='running', started_at=? where id=? and status='queued'").run(startedAt, id).changes) === 1
    },
    /** 调用前把「这次要用哪个模型」写回运行行（只填空缺：运行行上的模型是入队那一刻的事实）。 */
    recordRunModel(id: string, model: Readonly<{ providerId: string; modelId: string }>) {
      return Number(sqlite.database.prepare('update mi_analysis_runs set model_provider_id=coalesce(model_provider_id,?), model_id=coalesce(model_id,?) where id=?').run(model.providerId, model.modelId, id).changes) === 1
    },
    recordRunAuthor: (id: string, botId: string) => recordRunAuthorIn(sqlite.database, id, botId), // 谁写的（实现见 marketAnalysisRunAuthor）
    /**
     * 写入一条成功记录。
     *
     * `timeline` 与 `recordGroupPointer` 是两条线的差别：市场线写时间轴并把摘要挂成组的当前结论；
     * 新闻线两样都不写（组上没有市场摘要，新闻解读只活在抽屉里）。预测行由调用方给，新闻线传空。
     */
    commitSuccessfulAnalysis(value: Readonly<{ runId: string; summary: AnalysisSummary; predictions: readonly Prediction[]; timeline?: TimelineEntry; recordGroupPointer?: boolean; archive?: MarketAnalysisArchiveMetadata }>) {
      const database = sqlite.database
      database.exec('begin immediate')
      try {
        const runRow = database.prepare('select * from mi_analysis_runs where id = ?').get(value.runId) as Row | undefined
        if (!runRow || runRow.status !== 'running') throw new Error('analysis-run-not-running')
        const run = fromRun(runRow)
        const snapshotRow = database.prepare('select * from mi_analysis_snapshots where id = ?').get(run.snapshotId) as Row | undefined
        if (!snapshotRow || snapshotRow.snapshot_hash !== run.snapshotHash) throw new Error('analysis-snapshot-changed')
        if (value.summary.analysisRunId !== run.id || value.summary.eventGroupId !== run.eventGroupId) throw new Error('analysis-summary-reference-invalid')
        // R39 写侧第二道关口：摘要缺类别即失败，且不许一条 news 运行写成 market 记录。
        if (requireSummaryAnalysisKind(value.summary) !== run.analysisKind) throw new Error('analysis-summary-reference-invalid')
        const snapshot = fromSnapshot(snapshotRow)
        validateSummaryReferences(value.summary, snapshot)
        validateArchiveMetadata(value.archive)
        database.prepare(`insert into mi_analysis_summaries (id,schema_version,analysis_kind,analysis_run_id,event_group_id,version,payload_json,evidence_refs_json,created_at,archive_ref,archive_hash,archive_bytes,archive_schema_version,archive_status) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(value.summary.id, value.summary.schemaVersion, run.analysisKind, value.summary.analysisRunId, value.summary.eventGroupId, value.summary.version, json(value.summary), json(value.summary.evidenceRefs), value.summary.createdAt, value.archive?.archiveRef ?? null, value.archive?.archiveHash ?? null, value.archive?.archiveBytes ?? null, value.archive?.archiveSchemaVersion ?? null, value.archive?.archiveStatus ?? null)
        for (const predictionValue of value.predictions) {
          if (predictionValue.summaryId !== value.summary.id || Date.parse(predictionValue.horizonEnd) <= Date.parse(predictionValue.horizonStart)) throw new Error('analysis-prediction-invalid')
          database.prepare(`insert into mi_analysis_predictions (id,schema_version,summary_id,asset,horizon_start,horizon_end,payload_json,status,verification_due_at,created_at) values (?,?,?,?,?,?,?,?,?,?)`).run(predictionValue.id, predictionValue.schemaVersion, predictionValue.summaryId, predictionValue.asset, predictionValue.horizonStart, predictionValue.horizonEnd, json(predictionValue), predictionValue.status, predictionValue.verificationDueAt, predictionValue.createdAt)
        }
        if (value.timeline) {
          if (value.timeline.eventGroupId !== run.eventGroupId || value.timeline.analysisRunId !== run.id || value.timeline.summaryRef !== value.summary.id) throw new Error('analysis-timeline-reference-invalid')
          insertTimeline(database, value.timeline)
        }
        // 组指针（首屏读它）只由**首次分析**推进：复盘与修正的摘要写进库里、
        // 时间轴单独一行，但**不许成为 current**——否则读者打开看到的是「跟首份比变了什么」，
        // 而事件结论被悄悄换掉了（2026-11-27 定，见 0.4.6 日历发布分析口径 §3.5）。
        if (value.recordGroupPointer !== false && run.analysisPhase === 'initial') {
          const current = database.prepare('select current_summary_id from mi_analysis_event_groups where id = ?').get(run.eventGroupId) as Row | undefined
          const currentSummaryId = typeof current?.current_summary_id === 'string' ? current.current_summary_id : null
          const currentSummary = currentSummaryId ? database.prepare('select version,created_at from mi_analysis_summaries where id = ?').get(currentSummaryId) as Row | undefined : undefined
          const currentVersion = Number(currentSummary?.version ?? 0)
          const currentCreatedAt = typeof currentSummary?.created_at === 'string' ? currentSummary.created_at : ''
          if (value.summary.version > currentVersion && value.summary.createdAt > currentCreatedAt) database.prepare('update mi_analysis_event_groups set current_summary_id=?, updated_at=?, revision=revision+1 where id=?').run(value.summary.id, value.summary.createdAt, run.eventGroupId)
        }
        database.prepare("update mi_analysis_runs set status='succeeded', completed_at=? where id=?").run(value.summary.createdAt, run.id)
        database.exec('commit')
      } catch (error) {
        try { database.exec('rollback') } catch { /* preserve original failure */ }
        throw error
      }
    },
    appendTimeline(value: TimelineEntry) {
      if (!exists(sqlite, 'mi_analysis_event_groups', value.eventGroupId)) throw new Error('analysis-event-group-not-found')
      if (value.analysisRunId) {
        const run = sqlite.database.prepare('select event_group_id from mi_analysis_runs where id=?').get(value.analysisRunId) as Row | undefined
        if (!run || run.event_group_id !== value.eventGroupId) throw new Error('analysis-run-not-found')
      }
      if (value.summaryRef) {
        const summary = sqlite.database.prepare('select event_group_id from mi_analysis_summaries where id=?').get(value.summaryRef) as Row | undefined
        if (!summary || summary.event_group_id !== value.eventGroupId) throw new Error('analysis-summary-not-found')
      }
      insertTimeline(sqlite.database, value)
    },
    listTimeline(input: Readonly<{ eventGroupId?: string; cursor?: string | null; limit?: number }>): MarketAnalysisTimelinePage {
      const limit = Number.isSafeInteger(input.limit) ? Math.max(1, Math.min(marketAnalysisStoragePolicy.maximumTimelinePageSize, input.limit!)) : marketAnalysisStoragePolicy.defaultTimelinePageSize
      let position: Readonly<{ occurredAt: string; id: string }> | undefined
      if (input.cursor) {
        const context = cursors.get(input.cursor)
        if (!context || context.expiresAt < Date.now() || context.eventGroupId !== input.eventGroupId) throw new Error('analysis-invalid-cursor')
        position = context
        cursors.delete(input.cursor)
      }
      const filters = [input.eventGroupId ? 'event_group_id = ?' : '', position ? '(occurred_at < ? or (occurred_at = ? and id < ?))' : ''].filter(Boolean)
      const where = filters.length ? `where ${filters.join(' and ')}` : ''
      const parameters = [
        ...(input.eventGroupId ? [input.eventGroupId] : []),
        ...(position ? [position.occurredAt, position.occurredAt, position.id] : []),
        limit + 1
      ]
      const rows = sqlite.database.prepare(`select * from mi_analysis_timeline ${where} order by occurred_at desc, id desc limit ?`).all(...parameters) as Row[]
      const items = rows.slice(0, limit).map(fromTimeline)
      const hasMore = rows.length > limit
      const nextCursor = hasMore ? randomUUID() : null
      const last = items.at(-1)
      if (nextCursor && last) cursors.set(nextCursor, { eventGroupId: input.eventGroupId, occurredAt: last.occurredAt, id: last.id, expiresAt: Date.now() + marketAnalysisStoragePolicy.cursorTtlMs })
      return { items, nextCursor }
    },
    getSummary(id: string) { const row = sqlite.database.prepare('select payload_json from mi_analysis_summaries where id=?').get(id) as Row | undefined; return row ? JSON.parse(String(row.payload_json)) as AnalysisSummary : undefined },
    getSummaryForRun(analysisRunId: string) { const row = sqlite.database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id=?').get(analysisRunId) as Row | undefined; return row ? JSON.parse(String(row.payload_json)) as AnalysisSummary : undefined },
    /**
     * 组里已写过的最大版本。
     *
     * 新闻线不挂组指针，没法从 `current_summary_id` 读版本；而 `(event_group_id, version)` 是唯一键，
     * 第二次解读同一条新闻必须能接着往上编，否则那条记录写不进去。
     */
    latestSummaryVersion(eventGroupId: string) { const row = sqlite.database.prepare('select max(version) as version from mi_analysis_summaries where event_group_id=?').get(eventGroupId) as Row | undefined; return Number(row?.version ?? 0) },
    listPredictions(summaryId: string) { return (sqlite.database.prepare('select payload_json from mi_analysis_predictions where summary_id=? order by rowid asc').all(summaryId) as Row[]).map(row => JSON.parse(String(row.payload_json)) as Prediction) },
    /**
     * The verdicts, oldest first, optionally inside a window.
     *
     * No page limit: the retention window is what bounds this read (six rows a day for a hundred and
     * eighty days), so a caller reading the whole ledger is reading a table that cannot be large. A
     * cursor here would be a second bound on the same thing, and the two would drift.
     */
    listPredictionLedger(input: Readonly<{ sinceIso?: string; untilIso?: string }> = {}): readonly PredictionLedgerEntry[] {
      const filters = [input.sinceIso ? 'evaluated_at >= ?' : '', input.untilIso ? 'evaluated_at <= ?' : ''].filter(Boolean)
      const parameters = [input.sinceIso, input.untilIso].filter((value): value is string => typeof value === 'string')
      const rows = sqlite.database.prepare(`select * from mi_analysis_prediction_ledger ${filters.length ? `where ${filters.join(' and ')}` : ''} order by evaluated_at asc, prediction_id asc`).all(...parameters) as Row[]
      return rows.map(fromLedger)
    },
    listDuePredictions(asOf: string) { return (sqlite.database.prepare("select payload_json from mi_analysis_predictions where status='pending' and verification_due_at <= ? order by verification_due_at asc, id asc").all(asOf) as Row[]).map(row => JSON.parse(String(row.payload_json)) as Prediction) },
    hasPredictionVerificationAt(predictionId: string, evaluatedAt: string) { return Boolean(sqlite.database.prepare('select 1 from mi_analysis_prediction_verifications where prediction_id=? and evaluated_at=?').get(predictionId, evaluatedAt)) },
    updatePredictionStatus(value: Readonly<{ id: string; status: Prediction['status'] }>) { return Number(sqlite.database.prepare('update mi_analysis_predictions set status=?, payload_json=json_set(payload_json, \'$.status\', ?) where id=?').run(value.status, value.status, value.id).changes) === 1 },
    appendPredictionVerificationAndUpdateStatus(value: PredictionVerification, condition: PredictionLedgerCondition) {
      const database = sqlite.database
      database.exec('begin immediate')
      try {
        if (!exists(sqlite, 'mi_analysis_predictions', value.predictionId)) throw new Error('analysis-prediction-not-found')
        database.prepare(`insert into mi_analysis_prediction_verifications (id,prediction_id,status,evaluated_at,rule_version,evidence_refs_json,reason_code,reason,schema_version) values (?,?,?,?,?,?,?,?,?)`).run(value.id, value.predictionId, value.status, value.evaluatedAt, value.ruleVersion, json(value.evidenceRefs), value.reasonCode, value.reason, 1)
        const updated = Number(database.prepare('update mi_analysis_predictions set status=?, payload_json=json_set(payload_json, \'$.status\', ?) where id=? and status=\'pending\'').run(value.status, value.status, value.predictionId).changes) === 1
        if (!updated) throw new Error('analysis-prediction-status-not-pending')
        insertLedgerEntry(database, value, condition)
        database.exec('commit')
      } catch (error) {
        try { database.exec('rollback') } catch { /* preserve original failure */ }
        throw error
      }
    },
    getTimelineEntry(id: string) { const row = sqlite.database.prepare('select * from mi_analysis_timeline where id=?').get(id) as Row | undefined; return row ? fromTimeline(row) : undefined },
    appendPredictionVerification(value: PredictionVerification) {
      if (!exists(sqlite, 'mi_analysis_predictions', value.predictionId)) throw new Error('analysis-prediction-not-found')
      sqlite.database.prepare(`insert into mi_analysis_prediction_verifications (id,prediction_id,status,evaluated_at,rule_version,evidence_refs_json,reason_code,reason,schema_version) values (?,?,?,?,?,?,?,?,?)`).run(value.id, value.predictionId, value.status, value.evaluatedAt, value.ruleVersion, json(value.evidenceRefs), value.reasonCode, value.reason, 1)
    },
    appendTriggerLedger(value: Readonly<{ id: string; eventGroupId: string; triggerKey: string; changeHash: string; decision: string; reasonCode: string; snapshotHash: string | null; analysisRunId: string | null; createdAt: string; evidence?: SignalEvidence | null }>) {
      if (!exists(sqlite, 'mi_analysis_event_groups', value.eventGroupId)) throw new Error('analysis-event-group-not-found')
      if (value.analysisRunId && !exists(sqlite, 'mi_analysis_runs', value.analysisRunId)) throw new Error('analysis-run-not-found')
      // The stored shape follows the decision, and a mismatch is refused here rather than written:
      // a batch stored under `skipped` reads back as null, so the run would show a reason with no
      // reading while claiming nothing was wrong. The contract owns that check, this is the one write
      // path that calls it.
      const evidenceJson = signalEvidenceJson(value.decision, value.evidence ?? null)
      // `coalesce` on update: the trigger line writes the reading first, then the significance gate
      // may rewrite the same row's decision. That rewrite carries no evidence, and it must not erase
      // the reading the reader is going to be shown.
      sqlite.database.prepare(`insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json) values (?,?,?,?,?,?,?,?,?,?,?,?) on conflict(event_group_id,trigger_key,change_hash) do update set
        decision = excluded.decision, reason_code = excluded.reason_code, snapshot_hash = excluded.snapshot_hash, analysis_run_id = excluded.analysis_run_id,
        evidence_json = coalesce(excluded.evidence_json, mi_analysis_trigger_ledger.evidence_json)`).run(value.id, 1, value.eventGroupId, value.triggerKey, value.changeHash, value.decision, value.reasonCode, value.snapshotHash, value.analysisRunId, value.createdAt, value.createdAt, evidenceJson)
      // The conflict target keeps the first row's id, so a repeated (group, key, change) attempt
      // must answer with the id that is actually stored — the caller flips that row later.
      const stored = sqlite.database.prepare('select id from mi_analysis_trigger_ledger where event_group_id=? and trigger_key=? and change_hash=?').get(value.eventGroupId, value.triggerKey, value.changeHash) as Row | undefined
      return String(stored?.id ?? value.id)
    },
    /**
     * Rewrites one attempt's decision in place. A row the trigger line recorded as allowed can be
     * refused later; that attempt never spent a model call, so its own row must stop saying it did.
     * Deliberately by row id: a group and a trigger key repeat, so locating by that pair would
     * rewrite an older attempt that really did run.
     */
    /**
     * Records one signal attempt, or reports that this exact attempt already has a row.
     *
     * The ledger's unique key stops a second *row*, never a second *enqueue*: deciding "may I run
     * this?" after the write is what let two calls queue two runs against one row. This writes with
     * `on conflict do nothing`, so a duplicate leaves every column exactly as it was — including
     * `evidence_json` — and answers with the decision that is already there. The caller's only job
     * then is to return `duplicate` without touching the queue.
     *
     * The calendar line's legitimate re-decision (same content after its coalescing window) does not
     * come through here: that is `appendTriggerLedger`, whose conflict path rewrites the decision.
     */
    appendSignalTrigger(value: Readonly<{
      id: string; eventGroupId: string; triggerKey: string; changeHash: string
      reasonCode: string; evidence: SignalEvidence | null; createdAt: string
    }>): Readonly<{ id: string; created: boolean; previous: Readonly<{ decision: string; reasonCode: string; analysisRunId?: string | null; values?: Readonly<Record<string, number>> }> | null }> {
      const evidenceJson = signalEvidenceJson('queued', value.evidence)
      const inserted = sqlite.database.prepare(`insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json) values (?,?,?,?,?,?,?,?,?,?,?,?) on conflict(event_group_id,trigger_key,change_hash) do nothing`)
        .run(value.id, 1, value.eventGroupId, value.triggerKey, value.changeHash, 'queued', value.reasonCode, null, null, value.createdAt, value.createdAt, evidenceJson)
      if (Number(inserted.changes) === 1) return { id: value.id, created: true, previous: null }
      const row = sqlite.database.prepare('select id,decision,reason_code,evidence_json,analysis_run_id from mi_analysis_trigger_ledger where event_group_id=? and trigger_key=? and change_hash=?')
        .get(value.eventGroupId, value.triggerKey, value.changeHash) as Row | undefined
      // Deleted between the insert and this read: a duplicate cannot be reported for a row that is
      // gone, so fail closed with no `previous` and let the caller treat it as not claimed.
      if (!row) return { id: value.id, created: false, previous: null }
      // 上一行的读数一起带回去：「这次是不是数据修订」只在这里比得上（`decideSignalRevision`）。
      return { id: String(row.id), created: false, previous: ledgerClaimPreviousOf(row as never) }
    },
    /**
     * Re-opens the one attempt whose enqueue failed, and nothing else.
     *
     * The guard lives here, not at the call site: this row may only change when it says the previous
     * attempt never spent anything (`skipped` + `signal-freeze-unavailable`). A queued row, a refused
     * row, or a second retry is refused with an error instead of being silently rewritten — which
     * would be a run that happened in the queue but not in the books.
     *
     * The update is a compare-and-swap on that same pair, so two callers racing the retry cannot both
     * win it, and the evidence must be the queued batch shape: a refused row carries the four-key
     * reading, and leaving it there under `queued` would read back as null.
     */
    rewriteSignalTrigger(rowId: string, value: Readonly<{ decision: 'queued'; reasonCode: string; evidence: SignalEvidence; deliveredAt: string }>, retryableReasons: readonly string[] = signalTriggerRetryPolicy.reasonCodes): void {
      if (value.decision !== 'queued') throw new SignalLedgerError(signalLedgerErrorCodes.rewriteRefused)
      const evidenceJson = signalEvidenceJson('queued', value.evidence)
      // CAS 也要认**整个**可重试集合：只认一个值时，额度用完／作业失败的行永远抢不到重试
      // （2026-12-02 积压卡死就是这一处与调用方两处判据一起造成的）。集合由调用方给（默认全局策略）。
      const retryable = retryableReasons as readonly string[]
      const placeholders = retryable.map(() => '?').join(', ')
      const rewritten = sqlite.database.prepare(
        `update mi_analysis_trigger_ledger set decision=?, reason_code=?, evidence_json=?, delivered_at=? where id=? and decision=? and reason_code in (${placeholders})`
      ).run('queued', value.reasonCode, evidenceJson, value.deliveredAt, rowId, signalTriggerRetryPolicy.decision, ...retryable)
      if (Number(rewritten.changes) !== 1) throw new SignalLedgerError(signalLedgerErrorCodes.rewriteRefused)
    },
    /**
     * Rewrites one attempt as skipped, restating its reading in the shape that decision reads.
     *
     * Both places that rewrite a decision are refusals — the significance gate's budget check and the
     * freeze request's enqueue failure — and the row they rewrite is the one the trigger line wrote
     * first, which carries the batch shape `{signalCount, signals}`. Left alone under a `skipped`
     * decision that reading parses to null, so the reader would see the reason for the commonest
     * refusal (out of budget) and no reading at all. The batch's most severe signal becomes the
     * four-key reading; a row that never had one keeps none rather than inventing a number.
     */
    updateTriggerLedgerDecision(rowId: string, decision: string, reasonCode: string) {
      const row = sqlite.database.prepare('select evidence_json from mi_analysis_trigger_ledger where id=?').get(rowId) as Row | undefined
      if (!row) return
      const stored = row.evidence_json as string | null
      const evidenceJson = decision === 'skipped' ? restateAsSkipped(stored) : stored
      sqlite.database.prepare('update mi_analysis_trigger_ledger set decision=?, reason_code=?, evidence_json=? where id=?').run(decision, reasonCode, evidenceJson, rowId)
    },
    // The two write-backs live in `marketAnalysisRunLinks`: each is one statement, and this file's
    // business is the run row, not the two other rows that must point at it.
    listLatestSignalLedgerStates: (changeHashes: readonly string[]) => listLatestSignalLedgerStates(sqlite, changeHashes),
    latestQueuedReadingScenarioIndex: (triggerKeys: readonly string[]) => latestQueuedReadingScenarioIndex(sqlite, triggerKeys),
    getRunsByIds: (ids: readonly string[]) => runsByIds(sqlite.database, ids),
    triggerOf: (runId: string) => triggerEntryOf(sqlite, runId),
    linkTriggerLedgerRun(value: Readonly<{ id: string; analysisRunId: string; snapshotHash: string }>) {
      return attachTriggerLedgerRun(sqlite, value)
    },
    linkRunJobRun(value: Readonly<{ id: string; jobRunId: string }>) {
      return attachRunJobRun(sqlite, value)
    },
    /**
     * 这次运行为什么跑：判定行上写着原因码（`severity-confirmed` 等）。没有判定行就返回
     * undefined——信号触发那条不走意义闸门，调用方按信号键回落。
     */
    triggerReasonOf(runId: string): string | undefined {
      const row = sqlite.database.prepare('select reason_code from mi_analysis_trigger_ledger where analysis_run_id=? order by created_at desc, id desc limit 1').get(runId) as Row | undefined
      return row && typeof row.reason_code === 'string' ? row.reason_code : undefined
    },
    /**
     * 按行 id 取一行账本。
     *
     * 闸门手里只有 `attemptLedgerId`（信号线先写行、后入队，id 随载荷带过去），要拿到
     * `changeHash`（= 归并键）才能读出这条新闻的最新判定。按 id 查是主键，一次索引查找。
     */
    getTriggerLedgerRow(id: string) {
      const row = sqlite.database.prepare('select id,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,evidence_json from mi_analysis_trigger_ledger where id = ?').get(id) as Row | undefined
      if (!row) return undefined
      return { id: String(row.id), eventGroupId: String(row.event_group_id), triggerKey: String(row.trigger_key), changeHash: String(row.change_hash), decision: String(row.decision), reasonCode: String(row.reason_code), snapshotHash: row.snapshot_hash as string | null, analysisRunId: row.analysis_run_id as string | null, createdAt: String(row.created_at), evidenceJson: row.evidence_json as string | null }
    },
    listTriggerLedger(eventGroupId: string) {
      // Evidence stays serialized here on purpose: the caller has the decision, and the contract's
      // `parseSignalEvidence` is the one place that turns it into a shape. Parsing in this projection
      // would mean guessing the shape from the keys, which is the defect the column is shaped to avoid.
      return (sqlite.database.prepare('select id,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,delivered_at,evidence_json from mi_analysis_trigger_ledger where event_group_id=? order by created_at asc,id asc').all(eventGroupId) as Row[]).map(row => ({ id: String(row.id), eventGroupId: String(row.event_group_id), triggerKey: String(row.trigger_key), changeHash: String(row.change_hash), decision: String(row.decision), reasonCode: String(row.reason_code), snapshotHash: row.snapshot_hash as string | null, analysisRunId: row.analysis_run_id as string | null, createdAt: String(row.created_at),
        // 交付时刻：三态（列不存在／null＝不知道；有值＝那一刻交付）。额度与合并窗都读它。
        deliveredAt: row.delivered_at === null || row.delivered_at === undefined ? null : String(row.delivered_at),
        evidenceJson: row.evidence_json as string | null }))
    },
    inspectStorage() { return { rowCount: Number((sqlite.database.prepare('select count(*) as count from mi_analysis_event_groups').get() as Row).count), databaseBytes: sqlite.filePath === ':memory:' ? 0 : statSync(sqlite.filePath).size } },
    /**
     * Drop everything that has outlived its window. The pass itself lives in
     * `marketAnalysisRetention.ts` — four clocks, four segments, one transaction boundary each — so
     * this file keeps only the database handle and delegates.
     */
    retention(value: MarketAnalysisRetentionInput): MarketAnalysisRetentionResult {
      return retainMarketAnalysis(sqlite.database, value)
    },
    /** The retention pass's ledger, in this file's own meta table: additive, so no migration is needed. */
    note(key: string, value: string) { writeAnalysisMetaNote(sqlite.database, key, value) },
    /**
     * 连续「读不到」的计数，按 UTC 日与侧存。
     *
     * 为什么不写进 trigger ledger：那是 append-only 的事实，计数器是会被清零的状态；对账本做
     * 原地 UPDATE 是最坏的选项，而且闸门每次都要扫它。
     */
    readCalendarReadStreak(utcDay: string) {
      const rows = sqlite.database.prepare('select side, count from mi_analysis_calendar_read_streak where utc_day=?').all(utcDay) as Row[]
      const streak = { official: 0, provider: 0 }
      for (const row of rows) {
        if (row.side === 'official') streak.official = Number(row.count)
        if (row.side === 'provider') streak.provider = Number(row.count)
      }
      return streak
    },
    writeCalendarReadStreak(input: Readonly<{ utcDay: string; side: 'official' | 'provider'; count: number; updatedAt: string }>) {
      sqlite.database.prepare(`insert into mi_analysis_calendar_read_streak(utc_day,side,count,updated_at) values (?,?,?,?)
        on conflict(utc_day,side) do update set count=excluded.count, updated_at=excluded.updated_at`)
        .run(input.utcDay, input.side, input.count, input.updatedAt)
    },
    readNote(key: string): string | undefined {
      const db = sqlite.database
      db.exec('create table if not exists mi_analysis_meta(key text primary key, value text not null)')
      const row = db.prepare('select value from mi_analysis_meta where key=?').get(key) as Row | undefined
      return row?.value === undefined ? undefined : String(row.value)
    },
    close() { if (owned) sqlite.close() }
  }
}



function insertTimeline(database: MarketAnalysisSqlite['database'], value: TimelineEntry): void {
  database.prepare('insert into mi_analysis_timeline (id,schema_version,event_group_id,analysis_run_id,kind,status,occurred_at,summary_ref,safe_title,safe_excerpt,direction,version) values (?,?,?,?,?,?,?,?,?,?,?,?)').run(value.id, value.schemaVersion, value.eventGroupId, value.analysisRunId, value.kind, value.status, value.occurredAt, value.summaryRef, value.safeTitle, value.safeExcerpt, value.direction ?? null, value.version)
}
/**
 * Write the verdict's ledger line from the prediction row it judges, not from a copy the caller passed.
 *
 * `asset`, the horizon and the creation instant are the prediction's own; taking them from the row means
 * a ledger line cannot claim a shape the prediction never had. Only the predicate and the condition count
 * are supplied, because only the verifier parsed them. Evidence refs are capped by the shape policy and
 * their full count is kept, so a capped line says how much it left out; the uncapped list stays in
 * `mi_analysis_prediction_verifications` until that row's own fourteen days are up.
 */
function insertLedgerEntry(database: MarketAnalysisSqlite['database'], value: PredictionVerification, condition: PredictionLedgerCondition): void {
  const row = database.prepare('select asset,horizon_start,horizon_end,created_at from mi_analysis_predictions where id=?').get(value.predictionId) as Row | undefined
  if (!row) throw new Error('analysis-prediction-not-found')
  database.prepare(`insert into mi_analysis_prediction_ledger (prediction_id,schema_version,asset,horizon_start,horizon_end,predicate,condition_count,status,reason_code,rule_version,evidence_refs_json,evidence_ref_count,prediction_created_at,evaluated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    on conflict(prediction_id) do update set predicate=excluded.predicate, condition_count=excluded.condition_count, status=excluded.status, reason_code=excluded.reason_code, rule_version=excluded.rule_version, evidence_refs_json=excluded.evidence_refs_json, evidence_ref_count=excluded.evidence_ref_count, evaluated_at=excluded.evaluated_at`).run(
    value.predictionId, 1, String(row.asset), String(row.horizon_start), String(row.horizon_end),
    condition.predicate, condition.conditionCount, value.status, value.reasonCode, value.ruleVersion,
    json(value.evidenceRefs.slice(0, PREDICTION_LEDGER_SHAPE_POLICY.maximumStoredEvidenceRefs)),
    value.evidenceRefs.length, String(row.created_at), value.evaluatedAt
  )
}
function exists(sqlite: MarketAnalysisSqlite, table: string, id: string): boolean { return Boolean(sqlite.database.prepare(`select 1 from ${table} where id=?`).get(id)) }
function json(value: unknown): string { return canonicalizeMarketAnalysisJson(value) }
