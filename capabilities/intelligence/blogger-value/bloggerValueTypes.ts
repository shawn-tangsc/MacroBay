import type { RawIntelligenceRecord, RawRecordStore } from '@capabilities/data-sources'

import type { MonkeyHandoffStore } from '../store/monkeyHandoffStore'
import type { MonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import type { MonkeyPostValueStore } from '../store/monkeyPostValueStore'
import type { BloggerMetricsStore } from '../store/bloggerMetricsStore'

/**
 * 博主帖「信息价值」闸门的内部类型（r55 §十二 / 技术设计 §3–§5）。
 *
 * data-sources 的按条删除 / 派生清除 API 由数据源线实现（设计 §5）；这里按接口形状留可选端口，
 * 未接时清理保持 pending（不误报完成、不删一半），接口落地后无需改这里。
 */

export type RawPayloadRead = ReturnType<RawRecordStore['readPayloadBody']>

export type BloggerValueLog = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

export type BloggerValueAskPort = (messages: readonly Readonly<{ role: 'system' | 'user'; content: string }>[]) =>
Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>>

export type BloggerValueTaskRunner = <T>(label: string, work: () => Promise<T>) => Promise<T>

export type BloggerValueRawRemovalResult = Readonly<{
  deletedIds: readonly string[]
  deletedPayloadFiles: number
  skippedIds: readonly string[]
}>

export type BloggerValueRawRemovalPort = Readonly<{
  deleteRawRecordsByIds?: (
    ids: readonly string[],
    options: Readonly<{ allowRecordDecrease: 'explicit-delete' }>
  ) => BloggerValueRawRemovalResult
}>

export type BloggerValueDerivedPurgeResult = Readonly<{
  removedItemIds: readonly string[]
  removedRevisions: number
  removedAssessments: number
  removedImpacts: number
  removedSignals: number
}>

export type BloggerValueDerivedPurgePort = Readonly<{
  purgeDerivedForRawRecords?: (
    rawRecordIds: readonly string[]
  ) => BloggerValueDerivedPurgeResult | Promise<BloggerValueDerivedPurgeResult>
}>

export type BloggerValueCleanupDeps = Readonly<{
  now: () => string
  /** 数据目录；备份落 `<dataDir>/backups/blogger-value-purge/<batchId>/<postId>.json`。 */
  dataDir: string
  valueStore: MonkeyPostValueStore
  readRawRecord: (rawRecordId: string) => RawIntelligenceRecord | undefined
  /**
   * 按帖子身份（statusId）现查当前 raw record（`x-bloggers` + dedupe key `x:post:<id>`）。
   * drop 清理会删 raw 并移出去重索引，同帖被下一轮 `/media` 重新采集后会得到新 rawRecordId；
   * 清理/复扫必须按当前 id 删，不能只认判定行里第一次的 rawRecordId。
   */
  findCurrentRawRecord: (postId: string) => RawIntelligenceRecord | undefined
  readPayloadBody: (record: RawIntelligenceRecord) => RawPayloadRead
  rawRemoval: BloggerValueRawRemovalPort
  derivedPurge: BloggerValueDerivedPurgePort
  leadJudgmentStore?: Pick<MonkeyLeadJudgmentStore, 'get' | 'deleteByKey'>
  handoffStore?: Pick<MonkeyHandoffStore, 'getByEventKey' | 'deleteLeadByEventKey'>
  /** 计数时间序列库：drop 清理按 postKey 删样本+latest，读/删失败保持 pending。 */
  metricsStore?: Pick<BloggerMetricsStore, 'latestByPostKeys' | 'samplesForPost' | 'deletePostMetrics'>
  log?: BloggerValueLog
}>

export type BloggerValueCleanupResult =
  | Readonly<{ state: 'done'; removed: boolean }>
  | Readonly<{ state: 'pending'; reason: string }>

export type BloggerValueSweepDeps = BloggerValueCleanupDeps & Readonly<{
  listRawRecords: () => readonly RawIntelligenceRecord[]
  ask: BloggerValueAskPort
  runTask: BloggerValueTaskRunner
  batchId: string
}>

export type BloggerValueSweepSummary = Readonly<{
  judged: number
  keep: number
  drop: number
  cleaned: number
  pending: number
  failed: number
  exhausted: number
  rescanned: number
  rescanRemoved: number
  pruned: Readonly<{ backups: number; verdicts: number; attempts: number; audits: number }>
}>

export const EMPTY_BLOGGER_VALUE_SWEEP_SUMMARY: BloggerValueSweepSummary = Object.freeze({
  judged: 0,
  keep: 0,
  drop: 0,
  cleaned: 0,
  pending: 0,
  failed: 0,
  exhausted: 0,
  rescanned: 0,
  rescanRemoved: 0,
  pruned: Object.freeze({ backups: 0, verdicts: 0, attempts: 0, audits: 0 })
})
