import type { SourceCatalogReader, SourceItemReader } from '@capabilities/data-sources'
import type { IntelligenceSourceDefinition } from '@capabilities/data-sources'
import type { RuntimeStateRecord } from '@platform/jobs'

import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { NewsSentimentCoverageRow } from '../news-sentiment/newsSentimentReadiness'
import type { NewsSentimentRecord } from '../schema/newsSentiment'

/**
 * 舆情能力的注入端口（G11-5，2026-12-19；架构师终审通过）。
 *
 * 形状一律是能力自持的最小字段集：不 import 产品类型，也不把 sourceCatalog /
 * intelligencePipeline 的内部结构递进来。缺失时一律 fail-closed：错误态 + 原因码，
 * 不用 `?? []` 化成「没有」。
 *
 * 三条口径（审阅时定）：
 * - 能直取 data-sources 的只有「站点级」：站点目录、凭据引用、按源共享限额、源级健康、
 *   raw record 机制、通用保留执行器。「本产品启用了什么、绑定了什么、保留多久」一律注入。
 * - 端口里每一条都要能指出生产调用点；没有调用点的成员不许预先塞进来。
 * - `productId` 不进能力包；与产品绑的 taskId 前缀由注册方拼。
 */

// ── P1 源项 ────────────────────────────────────────────────

/** 直取 data-sources 已公开的两件（`SourceCatalogReader` / `SourceItemReader`），不自造形状。 */
export type SourceInjectionPort = Readonly<{
  catalog: SourceCatalogReader
  /** `resolveRuntimeConfig(input, sourceItems)` 的第二参；不注入就跑不起来。 */
  sourceItems: SourceItemReader
}>

/**
 * 覆盖构建：实现是产品侧的 `buildSourceCoverageAsOf`。
 *
 * **入参是可变容器**（真实 `SourceCoverageInput` 用 `IntelligenceSourceDefinition[]`、
 * `RuntimeStateRecord[]`、`IntelligenceItem[]`、`Set<string>`）。适配器必须复制成可变容器
 * （`[...input.definitions]`、`new Set(input.enabledSourceIds)` 等）再传，别去改端口形状。
 *
 * 返回值里 `collectionIntervalMs` 只在产品适配器里填（它同时有 `resolveRuntimeConfig`），
 * 「有轮询周期的源搬前搬后 `collectionIntervalMs` 相等」的值级用例也放在那里——只在类型上
 * 断言可赋是证明不了这个字段有没有被填的。
 */
export type SourceCoveragePort = (input: Readonly<{
  definitions: readonly IntelligenceSourceDefinition[]
  runtimeStates: readonly RuntimeStateRecord[]
  items: readonly IntelligenceItem[]
  asOf: string
  enabledSourceIds?: ReadonlySet<string>
}>) => readonly NewsSentimentCoverageRow[]

/** 配额是产品策略数值（`scanLimit` / `memberKeys` 现值在产品的 `newsBudgetLimits`），注入。 */
export type NewsQuotaPort = Readonly<{ scanLimit: number; memberKeys: number }>

// ── P2 管道 / 素材 / 账本 ──────────────────────────────────

/** 采集草稿：能力自持最小字段集，不引产品的 `AppendRawRecordInput`。 */
export type RawRecordDraft = Readonly<{
  sourceId: string
  sourceUrl?: string
  publishedAt?: string
  title: string
  body?: string
  payloadHash: string
  sourceDedupeKey: string
  parserVersion: string
}>

/** 写口。方法名表达动作与归属（不叫 `appendRecord`/`appendWritten`，免得被当成 data-sources API）。 */
export type PipelineWritePort = Readonly<{
  appendRawRecord(draft: RawRecordDraft): Promise<{ rawRecordId: string }>
  markRawRecordWritten(rawRecordId: string): Promise<void>
}>

/** 读口。`listRuntimeStatesAsOf` 直接返回平台的 `RuntimeStateRecord`，不自行缩形状。 */
export type PipelineReadPort = Readonly<{
  listItems(): readonly NewsSentimentRecord[]
  listRuntimeStatesAsOf(asOf: string): readonly RuntimeStateRecord[]
}>

/**
 * 信号账本读口。
 *
 * `changeHashes` 这个名字来自分析侧；这里实际收到的是**故事键**与 **`storyKey + '#backoff'`**
 * （`newsSentimentAutoAnalysisReader.ts:22-26` 两两拼出来的）。**不许「规范化」成纯 hash**：
 * 退避行只按键+后缀能查到，规范化之后那类行就查不到，界面会在一条有具名原因的记录上
 * 写「原因没记录」——那是 2026-12-08 的老缺陷。
 */
export type SignalLedgerPort = Readonly<{
  listLatestSignalLedgerStates(changeHashes: readonly string[]): readonly Readonly<{
    changeHash: string
    decision: string
    reasonCode?: string
    analysisRunId: string | null
  }>[]
}>

/** 分析运行读口（属分析 repository，不属账本）。只读 `status`。 */
export type AnalysisRunPort = Readonly<{
  getRun(runId: string): Readonly<{ status: string }> | undefined
}>

// ── P3 上下文与保留 ────────────────────────────────────────

/** 平台钩子。通知身份不在这里重复（见 P5）；可选成员缺失时落「未知」，不 `?? []`。 */
export type PlatformHooksPort = Readonly<{
  submitNotification(request: Readonly<{ title: string; body: string }>): Promise<void>
  getTimeZone(): string
  searchWeb?(input: Readonly<{ keywords: readonly string[] }>): Promise<unknown>
  getProviderState?(): unknown
}>

/** 保留策略是产品注入（保留多久是本产品的策略），执行由产品的清理 job 提供。 */
export type RetentionPort = Readonly<{ keepMs: number; sweep(): void }>

// ── P4 身份 ────────────────────────────────────────────────

/**
 * 身份常量。**不含 `productId`**（G2 硬边界：参数注入也不是豁免）。
 * `taskIdPrefix` 由注册方拼成 `${productId}.${taskIdPrefix}`，拼出来必须逐字等于旧值。
 */
export type NewsSentimentIdentity = Readonly<{
  jobId: string
  handlerId: string
  taskIdPrefix: string
}>

// ── P5 通知事件身份（事件目录留产品；只此一处） ──────────────

export type NotificationEventPort = Readonly<{
  eventTypeId: string
  actionKey?: string
  deeplinkKey?: string
}>
