import type { AnalysisKind } from './analysisKinds'
import type { ModuleSignalModuleId } from '../moduleSignal'

/**
 * 一条运行（`mi_analysis_runs` 的一行）的形状。
 *
 * 从 `marketAnalysisContracts` 抽出来只为一件事：那个文件越过体积基线，而运行行这一组类型是其中
 * 自成一体的切片——状态机、校验档、重试结果与运行行只互相引用，不和证据/结论那半边打交道。
 * 原路径继续转出，导入方一行不改。
 */

/** 运行的阶段：首篇、复盘、修正。 */
export type AnalysisPhase = 'initial' | 'review' | 'correction'
export type AnalysisRunStatus = 'queued' | 'running' | 'succeeded' | 'invalid-output' | 'failed' | 'cancelled' | 'stale' | 'superseded'

/**
 * Which criterion the trigger-focus rule used on this run (`missing-trigger-focus`).
 *
 * A pass rate that mixes these is not comparable: the degraded form only checks the citation, and
 * a run where the rule never executed has no verdict at all. Passing runs still carry the mode,
 * because the denominator needs to know which standard they were held to.
 */
export type AnalysisValidationMode =
  | 'strict'
  | 'reference-only'
  | 'not-applicable:no-change'
  | 'not-applicable:truncated'
  | 'not-applicable:empty-set'

/**
 * How a claimed transport retry ended. `cancelled` is a real outcome, not a missing one: the claim
 * already spent the day's chance, and leaving the result empty would make the quota look free.
 */
export type AnalysisRetryResult = 'succeeded' | 'failed' | 'cancelled'

export type AnalysisRun = Readonly<{
  id: string
  schemaVersion: 1
  /**
   * 这条运行属于哪条解析线（R39）。写入必填；旧行由存储层读成 `market`，
   * 新写入缺这一项会被 `validateRun` 拒绝——默认值只给历史数据兜底。
   */
  analysisKind: AnalysisKind
  /**
   * 这次运行属于哪个模块（徽记来源）。
   *
   * 三态：字段缺席＝上一版写下的行，确实不知道；`null`＝新行但没有模块归属（盘口、手动、
   * 日历、条目这些非信号触发）；有值＝模块信号触发，且必须等于 `triggerKey` 里的模块段。
   * 写入时每次都要给（值或 `null`），读侧只在列不存在时读成缺席。
   */
  moduleId?: ModuleSignalModuleId | null
  /**
   * 这次是谁写的：DSH 生肖 bot 的真实 bot id（`session-…`）。三态与 moduleId 同一套：
   * 字段缺席＝旧行不知道；null＝产品侧作者；有值＝那只 bot。
   *
   * **2026-12-07 核实：今天没有任何路径写这一列**（全仓只有读侧与建表默认）。DSH 作者在运行
   * 入队时还没有会话，拿不到 `session-…`，所以署名改为**按 `moduleId` / 触发键反查生肖**
   * （`sourceAgentIdOfRun`：先认 bot、没有再退模块）。要补齐得先在入队时拿到会话 id——
   * 在那之前，「这条是谁写的」看 `moduleId` 与 `authorRoleKey`，不要读这一列。
   */
  authorBotId?: string | null
  /**
   * 这次运行分析的那一场发布（`eventKey`，如 `US.CPI`）。三态与 `moduleId` 同一套：
   * 缺席＝上一版写下的行（确实不知道）、`null`＝新行但没有发布身份、有值＝日历发布触发。
   * 写入时每次都要给（值或 `null`）；只有日历发布路径会带值，别的触发一律 `null`。
   */
  triggerEventKey?: string | null
  eventGroupId: string
  snapshotId: string
  snapshotHash: string
  analysisPhase: AnalysisPhase
  triggerKey: string
  idempotencyKey: string
  status: AnalysisRunStatus
  attempt: number
  retryOfRunId: string | null
  modelProviderId: string | null
  modelId: string | null
  policyVersion: string
  promptVersion: string
  skillVersion: string
  outputSchemaVersion: 1 | 2 | 3
  jobRunId: string | null
  traceId: string | null
  failureCode: string | null
  failureDetailCode: string | null
  /** Set at freeze time, before the model runs; null for runs written before this column existed. */
  validationMode: AnalysisValidationMode | null
  /** The run that opened the failure episode this run belongs to; null while it has not failed. */
  notificationEpisodeRunId?: string | null
  /**
   * When this run's one transport retry was **claimed**, in UTC — written before the second call so a
   * crash in between still spends the day's one chance. Absent for runs that never retried, including
   * every run written before the column existed.
   */
  retryUsedAt?: string | null
  /** How the retry ended; filled after it finishes. Absent while unclaimed or still in flight. */
  retryResult?: AnalysisRetryResult | null
  queuedAt: string
  startedAt: string | null
  completedAt: string | null
}>
