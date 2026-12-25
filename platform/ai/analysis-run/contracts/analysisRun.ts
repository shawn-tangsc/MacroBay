/** 一条运行的阶段：首篇、复盘、修正。 */
export type AnalysisPhase = 'initial' | 'review' | 'correction'
/**
 * 运行终态闭集。
 *
 * `skipped`（2026-12-20 架构师裁定）：条件不成立所以**正常没干活**（例如新闻权重评分有效但低于进列表
 * 门槛），不是失败；`stale` 是事件已过时效。只有 `failed`/`invalid-output` 算失败。
 */
export type AnalysisRunStatus =
  | 'queued' | 'running' | 'succeeded' | 'invalid-output' | 'failed' | 'cancelled' | 'stale' | 'superseded' | 'skipped'

/**
 * Which criterion the trigger-focus rule used on this run (`missing-trigger-focus`).
 *
 * A pass rate that mixes these is not comparable: the degraded form only checks the citation, and
 * a run where the rule never executed has no verdict at all. Passing runs still carry the mode,
 * because the denominator needs to know what standard they were held to.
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

/**
 * 一条运行（存储一行）的通用信封。
 *
 * `TKind` / `TModuleId` 由能力在公开类型里收窄（平台的默认是字符串，不认识任何能力的闭集）。
 */
export type AnalysisRun<
  TKind extends string = string,
  TModuleId extends string = string
> = Readonly<{
  id: string
  schemaVersion: 1
  /** 这条运行属于哪条解析线（写入必填；旧行由存储层按旧行归 `market`）。 */
  analysisKind: TKind
  /**
   * 这次运行属于哪个模块（徽记来源）。
   *
   * 三态：字段缺席＝旧行不知道；`null`＝新行但没有模块归属；有值＝模块信号触发。
   */
  moduleId?: TModuleId | null
  /**
   * 这次是谁写的：DSH 生肖 bot 的真实 bot id。三态与 moduleId 同一套：缺席＝旧行不知道；
   * `null`＝产品侧作者；有值＝那只 bot。
   */
  authorBotId?: string | null
  /**
   * 这次任务换段后实际发往的新 part sessionId（`SafeModelInvocationTrace.sessionId`）。
   * 三态同上：缺席＝旧行不知道；`null`＝新行没有记录到换段（未换段/换段失败/非 DSH）；
   * 有值＝实际使用的会话段。
   */
  authorSessionId?: string | null
  /**
   * 这次运行**派给**哪位作者（`agentId`，如 `zodiac-monkey-news-a`），在入队临界区一次写入。
   *
   * 三态：缺席＝旧行不知道（沿用旧的角色映射）；`null`＝新行没有绑定（作者池未配置/无作者 →
   * 引擎按作者未登记具名失败，不回落申猴）；有值＝派给这只 bot（整条链/重试固定，不换人）。
   * 与 `authorBotId`（实际调用时记录的事后审计）并存：正常二者一致。
   */
  assignedAuthorAgentId?: string | null
  /** 这次运行分析的那一场发布（`eventKey`）。三态同上。 */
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
  /** When this run's one transport retry was claimed, in UTC — written before the second call. */
  retryUsedAt?: string | null
  /** How the retry ended; filled after it finishes. Absent while unclaimed or still in flight. */
  retryResult?: AnalysisRetryResult | null
  queuedAt: string
  startedAt: string | null
  completedAt: string | null
}>
