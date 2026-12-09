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
 * 这一路读数在**本次窗口**里的状态。**直接复用全仓六态**
 * （`MARKET_ANALYSIS_QUERY_STATES`，与 `positioningWorkRecord` 同款），不新造第五种词：
 * - `available`：读到了；
 * - `empty`：读成功，窗口内确实没有（例如情绪指标尚未计算、舆情窗口内无新增）；
 * - `stale`：读到了，但读数已过新鲜度；
 * - `unavailable`：读不到（源错 / 未接线 / 超时）；
 * - `missing`：这一路这次根本没有被请求/不适用；
 * - `not-comparable`：读到了但与其他数据不可比。
 *
 * 「有数据但不在本次窗口」**不新造一档**：写 `empty` + `reasonCode`（如 `news-sentiment-none-in-window`）。
 */
export type FearGreedLegState = 'available' | 'empty' | 'stale' | 'unavailable' | 'missing' | 'not-comparable'

export type FearGreedLeg = Readonly<{
  leg: FearGreedLegId
  state: FearGreedLegState
  /** 为什么是这个 state（caveat 码或本模块的阅读码），便于复盘。 */
  reasonCode?: string
  /**
   * **读数符号**，不是多空判断：`up` / `down` / `flat` 说的是「`directionMetric` 那条读数是正、
   * 负还是零」。ETF 今日净流入为正就是 `up`，明日净流出为负就是 `down`——读记录时先看
   * `directionMetric` 是哪条数，不要把它当成「这一路看多/看空」。
   *
   * 非读到（`stale` 以外的非 available 态）一律 `null`。
   */
  direction?: 'up' | 'down' | 'flat' | null
  /** 判这个符号用的是哪条读数（如 `etf-net-flow-usd`）；`direction` 为 null 时没有它。 */
  directionMetric?: string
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
  /**
   * 这次读数所属的**源日**（UTC 日，`YYYY-MM-DD`），不是运行当天。
   *
   * 取情绪读数自己的观察时刻；读不到才退到快照 `asOf`——两者都是「数据属于哪一天」，
   * 时间轴上的「今天」与它不是一回事。
   */
  dataDay?: string
  legs: readonly FearGreedLeg[]
  questions: readonly FearGreedQuestionRecord[]
  sections: readonly FearGreedSection[]
  rerunOf?: FearGreedRerun
  /**
   * 自审那一回合的结果（用户 2026-12-09）：通过 / 改了一版 / 改不动但照发。
   *
   * **不是校验门**：`unresolved` 也照发，正文里带一句「未通过自检：…」；这一节只用来统计
   * 「自审救回多少条」。
   */
  selfReview?: Readonly<{
    verdict: 'pass' | 'fixed' | 'unresolved'
    issueCount: number
    correctedCount: number
    notes?: string
  }>
}>
