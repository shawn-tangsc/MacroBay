import type {
  AnalysisPredictionStatus,
  SnapshotTrigger,
  AnalysisRun,
  AnalysisSummary,
  EvidenceSnapshot,
  EventGroup,
  PredictionLedgerEntry,
  TimelineEntry
} from '@capabilities/briefing/browser'
import {
  mostSevereSkippedEvidence, parseSignalEvidence, signalEvidenceJson
} from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import {
  ANALYSIS_MODULE_ID_MISMATCH_ERROR, signalModuleIdOfTriggerKey, type ModuleSignalModuleId
} from '@capabilities/briefing/browser'
import {
  ANALYSIS_KIND_INVALID_ERROR, ANALYSIS_KIND_MISSING_ERROR, analysisKindOf, isAnalysisKind, type AnalysisKind
} from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash, snapshotHashInput } from '@platform/ai/analysis-run/freeze/hash'

/**
 * 一行存储记录与一条领域记录之间的换算，以及「这个记录根本说不出口」的拒绝。
 *
 * 单独成文件的原因只有一个：**这是唯一一处把存储字节解释成应用会显示的东西**。放在仓储实现里时，
 * 它和 SQL、游标、迁移混在同一个 500 多行的文件里，改一个字段名要在四处翻；挪出来之后，「表里读到的
 * 是什么」和「怎么读」是两个可以分别读的段落。
 *
 * 这里的函数都是纯的：不碰连接、不写盘、不吞异常。校验失败一律抛出，因为一条缺了依据的摘要
 * 被当成正常读完，比拒绝读更糟——那会让界面显示一段引用不到证据的结论。
 */
export type StoredRow = Record<string, unknown>

const ARCHIVE_REF_PATTERN = /^[a-f0-9]{64}\.json\.gz$/
const ARCHIVE_STATUS = Object.freeze({ readable: 'readable', unavailable: 'unavailable' } as const)

export type MarketAnalysisArchiveMetadata = Readonly<{
  archiveRef: string
  archiveHash: string
  archiveBytes: number
  archiveSchemaVersion: number
  archiveStatus: keyof typeof ARCHIVE_STATUS
}>

/**
 * One rewrite rule for a row that stops being a queued run.
 *
 * The decision picks the shape, so the batch is converted here and never left for the reader to
 * discard. Corrupt bytes become `null` on purpose: keeping them would keep a row that claims a
 * reading it cannot state.
 */
export function restateAsSkipped(stored: string | null): string | null {
  const queued = parseSignalEvidence('queued', stored)
  // `parseSignalEvidence` returns whichever shape its decision validates; the key check narrows it
  // back for the conversion, because the parser's return type names both shapes.
  if (queued && 'signalCount' in queued) return signalEvidenceJson('skipped', mostSevereSkippedEvidence(queued))
  const skipped = parseSignalEvidence('skipped', stored)
  return skipped && !('signalCount' in skipped) ? signalEvidenceJson('skipped', skipped) : null
}

export function validateEventGroup(value: EventGroup): void { if (!value.id.startsWith('mi-eg-') || value.schemaVersion !== 1) throw new Error('analysis-event-group-invalid') }

export function validateSnapshot(value: EvidenceSnapshot): void {
  if (!value.id.startsWith('mi-es-') || (value.schemaVersion !== 1 && value.schemaVersion !== 2 && value.schemaVersion !== 3) || value.snapshotHash !== buildAnalysisSnapshotHash(snapshotHashInput(value))) throw new Error('analysis-snapshot-invalid')
}

export function validateRun(value: AnalysisRun): void {
  if (!value.id.startsWith('mi-ar-') || value.schemaVersion !== 1) throw new Error('analysis-run-invalid')
  // 写路径必填（R39）：缺类别不许静默落成 market，那会让一次遗忘变成今天的市场结论。
  // 缺失与非法分开报：前者是「没传」，后者是「传错了」。
  if (value.analysisKind === undefined || value.analysisKind === null) throw new Error(ANALYSIS_KIND_MISSING_ERROR)
  if (!isAnalysisKind(value.analysisKind)) throw new Error(ANALYSIS_KIND_INVALID_ERROR)
  // 防分叉（R44）：键里写着 `signal.<模块>.<规则>`，行上却写着另一个模块（或一个都没有）——
  // 同一件事的两份归属互相矛盾，徽记只能按错的那一份画。写入当场拒绝，不做「以键为准」的修补：
  // 那会把一次拼错变成一条看不出错的行。
  const keyedModule = signalModuleIdOfTriggerKey(value.triggerKey)
  if (keyedModule !== undefined && value.moduleId !== keyedModule) throw new Error(ANALYSIS_MODULE_ID_MISMATCH_ERROR)
}

/**
 * 摘要写入前的类别关口（R39）。
 *
 * 与 `validateRun` 同一条规矩：**写必填、不 coalesce**。可空只是类型上给 R39 之前的记录留的，
 * 读侧由 `analysisKindOf` 把旧行归成 market。
 */
export function requireSummaryAnalysisKind(value: AnalysisSummary): AnalysisKind {
  if (value.analysisKind === undefined || value.analysisKind === null) throw new Error(ANALYSIS_KIND_MISSING_ERROR)
  if (!isAnalysisKind(value.analysisKind)) throw new Error(ANALYSIS_KIND_INVALID_ERROR)
  return value.analysisKind
}

export function validateArchiveMetadata(value: MarketAnalysisArchiveMetadata | undefined): void {
  if (!value) return
  if (!ARCHIVE_REF_PATTERN.test(value.archiveRef) || !/^[a-f0-9]{64}$/.test(value.archiveHash) || !Number.isSafeInteger(value.archiveBytes) || value.archiveBytes <= 0 || !Number.isSafeInteger(value.archiveSchemaVersion) || value.archiveSchemaVersion < 1 || !Object.values(ARCHIVE_STATUS).includes(value.archiveStatus)) throw new Error('analysis-archive-metadata-invalid')
  if (value.archiveRef.slice(0, 64) !== value.archiveHash) throw new Error('analysis-archive-metadata-invalid')
}

export function validateSummaryReferences(summary: AnalysisSummary, snapshot: EvidenceSnapshot): void {
  const facts = new Set(snapshot.facts.map(value => value.factId))
  const evidence = new Set(snapshot.evidenceRefs.map(value => value.evidenceRefId))
  const factRefs = [...summary.knownFacts.map(value => value.factId), ...summary.marketReaction.flatMap(value => value.factIds)]
  const evidenceRefs = [
    ...summary.knownFacts.flatMap(value => value.evidenceRefIds),
    ...summary.transmissionHypotheses.flatMap(value => value.evidenceRefIds),
    ...summary.marketReaction.flatMap(value => value.evidenceRefIds),
    ...summary.supportingEvidence.map(value => value.evidenceRefId),
    ...summary.counterEvidence.map(value => value.evidenceRefId),
    ...summary.nextCatalysts.flatMap(value => value.evidenceRefIds),
    ...(summary.directions ?? []).flatMap(value => value.evidenceRefIds),
    ...summary.evidenceRefs
  ]
  if (factRefs.some(value => !facts.has(value)) || evidenceRefs.some(value => !evidence.has(value))) throw new Error('analysis-missing-evidence')
}

export function fromEventGroup(row: StoredRow): EventGroup { return { id: String(row.id), schemaVersion: Number(row.schema_version) as 1, status: row.status as EventGroup['status'], groupType: row.group_type as EventGroup['groupType'], mergeKey: String(row.merge_key), firstObservedAt: String(row.first_observed_at), lastObservedAt: String(row.last_observed_at), reviewDeadlineAt: String(row.review_deadline_at), eventRefs: JSON.parse(String(row.event_refs_json)), triggerCount: Number(row.trigger_count), reviewCount: Number(row.review_count), currentSummaryId: row.current_summary_id as string | null, supersededByGroupId: row.superseded_by_group_id as string | null, revision: Number(row.revision), createdAt: String(row.created_at), updatedAt: String(row.updated_at) } }
export function fromSnapshot(row: StoredRow): EvidenceSnapshot { return { id: String(row.id), schemaVersion: Number(row.schema_version) as 1 | 2 | 3, eventGroupId: String(row.event_group_id), asOf: String(row.as_of), dataCutoff: String(row.data_cutoff), snapshotHash: String(row.snapshot_hash), profileId: 'crypto-market-analysis-v1', facts: JSON.parse(String(row.facts_json)), missingDomains: JSON.parse(String(row.missing_domains_json)), caveats: JSON.parse(String(row.caveats_json)), evidenceRefs: JSON.parse(String(row.evidence_refs_json)), sourceHealth: JSON.parse(String(row.source_health_json)), createdAt: String(row.created_at), policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1', ...(row.trigger_json ? { trigger: JSON.parse(String(row.trigger_json)) as SnapshotTrigger } : {}) } }
export function fromRun(row: StoredRow): AnalysisRun {
  // 读侧唯一的 `null → market` 兜底：旧行、旧归档、回退后旧版写入的行都在这里归口。
  // `moduleId` 的三态也在这里成形：列不存在＝absent（字段不出现，旧行确实不知道）；列在而值是
  // null＝新行没有模块归属。两者不能互换，回填会把「不知道」伪装成「确认没有」。
  const moduleId = Object.prototype.hasOwnProperty.call(row, 'module_id')
    ? { moduleId: row.module_id as ModuleSignalModuleId | null }
    : {}
  // `trigger_event_key` 同一套三态：列不存在＝上一版写的行确实不知道；null＝新行没有发布身份。
  // `author_bot_id` 同一套三态：列不存在＝旧行确实不知道是谁写的；null＝产品侧作者；有值＝那只 bot。
  const authorBotId = Object.prototype.hasOwnProperty.call(row, 'author_bot_id')
    ? { authorBotId: row.author_bot_id as string | null }
    : {}
  const triggerEventKey = Object.prototype.hasOwnProperty.call(row, 'trigger_event_key')
    ? { triggerEventKey: row.trigger_event_key as string | null }
    : {}
  return { id: String(row.id), schemaVersion: Number(row.schema_version) as 1, analysisKind: analysisKindOf(row), ...moduleId, ...authorBotId, ...triggerEventKey, eventGroupId: String(row.event_group_id), snapshotId: String(row.snapshot_id), snapshotHash: String(row.snapshot_hash), analysisPhase: row.analysis_phase as AnalysisRun['analysisPhase'], triggerKey: String(row.trigger_key), idempotencyKey: String(row.idempotency_key), status: row.status as AnalysisRun['status'], attempt: Number(row.attempt), retryOfRunId: row.retry_of_run_id as string | null, modelProviderId: row.model_provider_id as string | null, modelId: row.model_id as string | null, policyVersion: String(row.policy_version), promptVersion: String(row.prompt_version), skillVersion: String(row.skill_version), outputSchemaVersion: Number(row.output_schema_version) as 1 | 2, jobRunId: row.job_run_id as string | null, traceId: row.trace_id as string | null, failureCode: row.failure_code as string | null, failureDetailCode: row.failure_detail_code as string | null, validationMode: (row.validation_mode as AnalysisRun['validationMode']) ?? null, ...(row.notification_episode_run_id ? { notificationEpisodeRunId: row.notification_episode_run_id as string } : {}), ...(row.retry_used_at ? { retryUsedAt: String(row.retry_used_at) } : {}), ...(row.retry_result ? { retryResult: row.retry_result as AnalysisRun['retryResult'] } : {}), queuedAt: String(row.queued_at), startedAt: row.started_at as string | null, completedAt: row.completed_at as string | null }
}
export function fromTimeline(row: StoredRow): TimelineEntry { return { id: String(row.id), schemaVersion: Number(row.schema_version) as 1, eventGroupId: String(row.event_group_id), analysisRunId: row.analysis_run_id as string | null, kind: row.kind as TimelineEntry['kind'], status: row.status as TimelineEntry['status'], occurredAt: String(row.occurred_at), summaryRef: row.summary_ref as string | null, safeTitle: String(row.safe_title), safeExcerpt: row.safe_excerpt as string | null, direction: (row.direction as TimelineEntry['direction']) ?? null, version: Number(row.version) } }
export function fromLedger(row: StoredRow): PredictionLedgerEntry { return { predictionId: String(row.prediction_id), schemaVersion: 1, asset: row.asset as PredictionLedgerEntry['asset'], horizonStart: String(row.horizon_start), horizonEnd: String(row.horizon_end), predicate: row.predicate === null ? null : String(row.predicate), conditionCount: Number(row.condition_count), status: row.status as AnalysisPredictionStatus, reasonCode: String(row.reason_code), ruleVersion: row.rule_version as PredictionLedgerEntry['ruleVersion'], evidenceRefs: JSON.parse(String(row.evidence_refs_json)) as string[], evidenceRefCount: Number(row.evidence_ref_count), predictionCreatedAt: String(row.prediction_created_at), evaluatedAt: String(row.evaluated_at), ...(typeof row.legs_json === 'string' && row.legs_json !== '' ? { legs: JSON.parse(String(row.legs_json)) as string[] } : {}), ...(typeof row.error_class === 'string' && row.error_class !== '' ? { errorClass: row.error_class as PredictionLedgerEntry['errorClass'] } : {}) } }
/**
 * 比较用的稳定键：**只有最后一段是「日期」或「序号」时**才砍掉它，其余键按原样比较。
 *
 * 砍最后一段的本意是「信号按 UTC 日成组 → 跨天仍是同一组」。2026-12-02 的事故是无条件砍：
 * 舆情按故事成组后的 `signal|news-sentiment|story:<日>:<itemId>` 被砍成 `signal|news-sentiment`，
 * 于是**每条新闻都命中 11-27 那个旧日组**，组里第一件事跑过、其余全按 duplicate 丢掉
 * （一拍 107 条只排上 1 条）。判据改成分形状：日期尾才折叠，别的尾巴精确比较。
 */
export function stableMergeKey(value: string): string {
  const parts = value.split('|')
  const tail = parts.at(-1)
  return parts.length > 1 && tail !== undefined && /^(\d{4}-\d{2}-\d{2}|\d+)$/u.test(tail)
    ? parts.slice(0, -1).join('|')
    : value
}
