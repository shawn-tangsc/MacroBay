import type { NotificationAction } from '@platform/notifications/contracts/notificationContracts'

import type { SourceCatalogReader, SourceItemReader } from '@capabilities/data-sources'
import type { IntelligenceSourceDefinition } from '@capabilities/data-sources'
import type { RuntimeStateRecord } from '@platform/jobs'
import type { SignalWithWindow } from '@capabilities/shared-contracts'

import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { NewsSentimentCoverageRow } from '../news-sentiment/newsSentimentReadiness'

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
 * 覆盖构建：实现是共享的 `buildSourceCoverageAsOf`（`capabilities/shared-contracts`）；产品适配器
 * 2026-12-21 起随端口本体迁到 `news-sentiment/newsSentimentPortAdapters.ts`，缺省由能力包自建。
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

// ── P2 管道读口 / 账本 ────────────────────────────────────

/** 读口。`listRuntimeStatesAsOf` 直接返回平台的 `RuntimeStateRecord`，不自行缩形状。 */
export type PipelineReadPort = Readonly<{
  listItems(): readonly IntelligenceItem[]
  listRuntimeStatesAsOf(asOf: string): readonly RuntimeStateRecord[]
}>

/**
 * 信号账本读口。
 *
 * `changeHashes` 这个名字来自分析侧；这里实际收到的是**归并键/条目键**与它的
 * `#backoff`（失败退避）/`#cooldown`（唤起冷却）变体（由平台 `signalLedgerKeyVariants` 生成）。
 * **不许「规范化」成纯 hash**：带后缀的账本行只按键+后缀能查到，规范化之后那类行就查不到，
 * 界面会在一条有具名原因的记录上写「原因没记录」——那是 2026-12-08 的老缺陷。
 */
export type SignalLedgerPort = Readonly<{
  listLatestSignalLedgerStates(changeHashes: readonly string[]): readonly Readonly<{
    changeHash: string
    decision: string
    /** 库里没有原因时是 `null`（不是缺省、也不是空串）：`resolveNewsSentimentAutoAnalysis` 按 `null` 判「没记录原因」。 */
    reasonCode: string | null
    analysisRunId: string | null
  }>[]
}>

/** 分析运行读口（属分析 repository，不属账本）。只读状态与作者绑定字段（不泄漏整条运行记录）。 */
export type AnalysisRunPort = Readonly<{
  getRun(runId: string): Readonly<{
    status: string
    /** 失败运行的原因码（sweeper 用来区分「规则拒收」与真失败）。 */
    failureCode?: string | null
    assignedAuthorAgentId?: string | null
    authorBotId?: string | null
  }> | undefined
}>

/**
 * 请求一次信号分析（分析作业入口的注入面）。
 *
 * 生产调用点：`newsSentimentEventTriggers.ts:32`（自动判读）与升级那一路；
 * 实现是产品的 `requestSignalAnalysis`，能力包只判 `outcome.state`（`disabled` 视为没排上）。
 * 不搬分析作业本体：写运行行、建事件组、退避/冷却都是产品编排。
 */
export type SignalRequestPort<ModuleId extends string = string> = Readonly<{
  request(input: Readonly<{
    signals: readonly SignalWithWindow<ModuleId>[]
    groupType: 'sentiment'
  }>): Promise<Readonly<{ state: string }>>
}>

// ── P3 上下文与保留 ────────────────────────────────────────

/** 平台钩子。通知身份不在这里重复（见 P5）；可选成员缺失时落「未知」，不 `?? []`。 */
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
  /** 事件 id 由产品的事件目录给（能力包不持产品事件表）。 */
  eventTypeId: string
  /**
   * 产品侧拼好的动作描述（标签键 + deeplink，含 productId/pageId）。能力包**只透传、不解释**：
   * 产品之外的层不该有机会编出第二个「打开舆情」动作。
   */
  action: NotificationAction
}>
