/**
 * 寅虎（恐惧贪婪）一次工作的结构化记录（用户 2026-12-09 批准）。
 *
 * 原则：只记**快照里没有**的东西——读数本身已在 `snapshotId` 指向的冻结快照里，这里只留引用；
 * 「这一路算看多还是看空」是这次运行判出来的，不记就永久丢失。
 *
 * 两条硬边界：
 * 1. **记录是事后事实，不许拿它卡输出**（AGENTS「Never Gate AI Output Behind A Rule」）：
 *    它缺、它不一致，都不许导致不发布、不改写、不判失败；
 * 2. **`direction` 只在 `state === 'available'` 时才有值**，其余情形必须是 `null`——
 *    「缺一路」不是「那一路看空」。
 */
export type FearGreedLegId = 'sentiment' | 'option-skew' | 'funding' | 'etf' | 'stablecoin' | 'news'

/**
 * 这一路读数在**本次窗口**里的状态。四态与全仓口径一致（缺 ≠ 空 ≠ 读不到）：
 * - `available`：读到了；
 * - `empty`：读成功，窗口内确实没有（例如情绪指标尚未计算）；
 * - `unavailable`：读不到（源错 / 未接线 / 超时）；
 * - `not-in-window`：有数据，但不在本次窗口。
 */
export type FearGreedLegState = 'available' | 'empty' | 'unavailable' | 'not-in-window'

export type FearGreedLeg = Readonly<{
  leg: FearGreedLegId
  state: FearGreedLegState
  /** 为什么是这个 state（caveat 码或本模块的阅读码），便于复盘。 */
  reasonCode?: string
  /** 这一路对风险偏好的方向；`state !== 'available'` 时必须为 `null`。 */
  direction?: 'up' | 'down' | 'flat' | null
  /** 用来判方向的那条读数（原值），便于核对，不做二次解释。 */
  value?: number
  asOf?: string
}>

export type FearGreedQuestionStatus = 'answered' | 'empty' | 'failed' | 'skipped'

export type FearGreedQuestionRecord = Readonly<{
  id: string
  status: FearGreedQuestionStatus
  failureReason?: string
}>

/**
 * 四段的**语义声明**：`key` 是本模块自己的段名，`mapsTo` 指回已有键（键名不改，老记录照读）。
 */
export type FearGreedSectionKey = 'bandMove' | 'evidence' | 'verdict' | 'watch'

export type FearGreedSection = Readonly<{
  key: FearGreedSectionKey
  order: number
  mapsTo: 'previous' | 'judgement' | 'expectation' | 'plan'
}>

export type FearGreedRerun = Readonly<{
  runId: string
  reason: string
  snapshotId: string
  /** 重新冻结后重跑：两次读的不是同一份快照，必须显式标出。 */
  snapshotChanged?: true
}>

export type FearGreedWork = Readonly<{
  /** 引用，不复制读数：本次运行冻的那份快照。 */
  snapshotId: string
  snapshotHash: string
  /** 触发所依据的数据日（读数触发才有）。 */
  dataDay?: string
  legs: readonly FearGreedLeg[]
  questions: readonly FearGreedQuestionRecord[]
  sections: readonly FearGreedSection[]
  rerunOf?: FearGreedRerun
}>
