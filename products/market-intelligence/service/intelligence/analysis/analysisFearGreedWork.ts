import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisContracts'
import type {
  FearGreedLeg,
  FearGreedLegId,
  FearGreedLegState,
  FearGreedQuestionRecord,
  FearGreedRerun,
  FearGreedWork
} from '../../../contracts/marketAnalysisWorkRecord'

/**
 * 寅虎一次工作的结构化记录：**只读这次运行已有的东西**（冻结快照、每问回包、运行行），
 * 不重算读数、不改写正文、不参与任何「发不发」的判断。
 *
 * 四条边界（对应用户 2026-12-09 的要求）：
 * 1. **不新建表**：这块进 `mi_analysis_summaries.payload_json` 的 `fearGreedWork`；
 * 2. **不 bump 契约**：老记录没有这个键，读侧照读（缺省＝「这条老记录没有结构化记录」）；
 * 3. **不卡输出**：这里只是组装事实，调用方拿到 `undefined` 也必须照常发布；
 * 4. **`direction` 只在 `available` 时有值**，其余一律 `null`——缺一路不是看空。
 */

type Fact = Readonly<{ metric?: string; value?: unknown; unit?: string | null; observedAt?: string | null; freshness?: string }>

type LegSpec = Readonly<{
  leg: FearGreedLegId
  /** 这一路的读数（任一出现即视为读到了）。 */
  metrics: readonly string[]
  /** 判方向用的那一条：符号即方向。 */
  directionMetric?: string
  /** 读不到时用哪个 caveat 码说明（按顺序取第一个命中的）。 */
  unavailableCaveats?: readonly string[]
  /** 读成功但窗口内为空时用哪个 caveat 码。 */
  emptyCaveats?: readonly string[]
  /** 有数据但不在本次窗口。 */
  outsideWindowCaveats?: readonly string[]
}>

/**
 * 两条**不属于分析 caveat 枚举**的码，各自是生产者那边的原码（照抄，不新造）：
 * - `sentiment-not-computed-as-of`：情绪投影在「有读数但没算出来」时加的那条；
 * - `fear-greed-query-unavailable`：恐惧贪婪读口自己的失败码（日报那侧也在用）。
 */
const SENTIMENT_NOT_COMPUTED = 'sentiment-not-computed-as-of'
const FEAR_GREED_QUERY_UNAVAILABLE = 'fear-greed-query-unavailable'

const LEG_SPECS: readonly LegSpec[] = Object.freeze([
  {
    leg: 'sentiment',
    metrics: ['fear-greed-index'],
    directionMetric: 'fear-greed-change-points',
    emptyCaveats: [SENTIMENT_NOT_COMPUTED],
    unavailableCaveats: [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable, FEAR_GREED_QUERY_UNAVAILABLE]
  },
  {
    leg: 'option-skew',
    metrics: ['option-skew-risk-reversal-points'],
    directionMetric: 'option-skew-change-5d-points',
    unavailableCaveats: [MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable]
  },
  { leg: 'funding', metrics: ['funding-rate-percent'], directionMetric: 'funding-rate-percent' },
  { leg: 'etf', metrics: ['etf-net-flow-usd'], directionMetric: 'etf-net-flow-usd' },
  { leg: 'stablecoin', metrics: ['current-usd', 'change-1d-usd'], directionMetric: 'change-1d-usd' },
  {
    leg: 'news',
    metrics: ['news-sentiment'],
    unavailableCaveats: [MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentUnavailable],
    outsideWindowCaveats: [MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentNoneInWindow]
  }
])

/** 四段语义声明：本模块自己的段名 → 已有键（键名不改，老记录照读）。 */
export const fearGreedSections = Object.freeze([
  { key: 'bandMove', order: 1, mapsTo: 'previous' },
  { key: 'evidence', order: 2, mapsTo: 'judgement' },
  { key: 'verdict', order: 3, mapsTo: 'expectation' },
  { key: 'watch', order: 4, mapsTo: 'plan' }
] as const)

const numberIn = (fact: Fact | undefined): number | undefined => {
  if (fact === undefined) return undefined
  const value = typeof fact.value === 'number' ? fact.value : Number(fact.value)
  return Number.isFinite(value) ? value : undefined
}

/** 读数方向：**只看用来判方向那条读数的符号**（这是读数事实，不是替模型下判断）。 */
function directionOf(value: number | undefined): 'up' | 'down' | 'flat' | null {
  if (value === undefined) return null
  if (value > 0) return 'up'
  if (value < 0) return 'down'
  return 'flat'
}

/** 六路证据各自的 state 与读数方向；缺失的一律 `direction: null`。 */
export function fearGreedLegsOf(input: Readonly<{
  facts: readonly Fact[]
  caveats: readonly string[]
}>): readonly FearGreedLeg[] {
  const caveats = new Set(input.caveats)
  return LEG_SPECS.map(spec => {
    const present = input.facts.filter(fact => fact.metric !== undefined && spec.metrics.includes(fact.metric))
    const directionFact = spec.directionMetric === undefined
      ? undefined
      : input.facts.find(fact => fact.metric === spec.directionMetric)
    const value = numberIn(directionFact)
    const firstCaveat = (codes: readonly string[] | undefined): string | undefined =>
      codes?.find(code => caveats.has(code))
    if (present.length > 0) {
      const allStale = present.every(fact => fact.freshness === 'stale')
      const direction = directionOf(value)
      return {
        leg: spec.leg,
        state: (allStale ? 'stale' : 'available') as FearGreedLegState,
        direction,
        // 符号必须自证：记下是哪条读数给出的，读者不会把「今日净流入为正」读成「这一路看多」。
        ...(direction === null || spec.directionMetric === undefined ? {} : { directionMetric: spec.directionMetric }),
        ...(value === undefined ? {} : { value }),
        ...(directionFact?.observedAt === undefined || directionFact?.observedAt === null
          ? {}
          : { asOf: directionFact.observedAt })
      }
    }
    // 「有数据但不在本次窗口」不新造一档：全仓六态里它属于 `empty`，原因写进 reasonCode。
    const outside = firstCaveat(spec.outsideWindowCaveats)
    if (outside !== undefined) return { leg: spec.leg, state: 'empty', reasonCode: outside, direction: null }
    const readableButEmpty = firstCaveat(spec.emptyCaveats)
    if (readableButEmpty !== undefined) return { leg: spec.leg, state: 'empty', reasonCode: readableButEmpty, direction: null }
    const unavailable = firstCaveat(spec.unavailableCaveats)
    if (unavailable !== undefined) return { leg: spec.leg, state: 'unavailable', reasonCode: unavailable, direction: null }
    // 既没读数也没缺口：这一路这次根本不在请求范围内（不是「读不到」）。
    return { leg: spec.leg, state: 'missing', direction: null }
  })
}

/**
 * 每一问的结果。判据只看**这次运行的 answers / gaps**（都是运行自己记下来的）：
 * - 有 gap → `failed`（缺段，带原因码）；
 * - 有答案 → `answered`；
 * - 既没答案也没 gap（短版没问、或那一问被跳过）→ `skipped`。
 */
export function fearGreedQuestionsOf(input: Readonly<{
  questionIds: readonly string[]
  answers: Readonly<Partial<Record<string, string>>>
  gaps: readonly Readonly<{ questionId: string; reason: string }>[]
}>): readonly FearGreedQuestionRecord[] {
  const gapOf = new Map(input.gaps.map(gap => [gap.questionId, gap.reason]))
  return input.questionIds.map(id => {
    const reason = gapOf.get(id)
    if (reason !== undefined) return { id, status: 'failed', failureReason: reason }
    const answer = (input.answers[id] ?? '').trim()
    return answer === '' ? { id, status: 'skipped' } : { id, status: 'answered' }
  })
}

/**
 * 重跑关系：同快照重试 / 手动重跑 / 重新冻结后重跑。
 *
 * `snapshotChanged` 只在两次快照 id 不同时写 `true`——否则读者会把「同一时刻的两种说法」
 * 和「隔了半小时的两次读数」当成一回事。
 */
export function fearGreedRerunOf(input: Readonly<{
  run: Readonly<{ id: string; triggerKey: string; retryOfRunId?: string | null; snapshotId: string }>
  previousPublished?: Readonly<{ id: string; snapshotId: string }>
}>): FearGreedRerun | undefined {
  const retryOf = input.run.retryOfRunId
  if (typeof retryOf === 'string' && retryOf !== '') {
    const snapshotId = input.previousPublished?.id === retryOf ? input.previousPublished.snapshotId : input.run.snapshotId
    return { runId: retryOf, reason: 'retry', snapshotId, ...(snapshotId !== input.run.snapshotId ? { snapshotChanged: true as const } : {}) }
  }
  if (!input.run.triggerKey.startsWith('manual.') || input.previousPublished === undefined) return undefined
  const snapshotId = input.previousPublished.snapshotId
  return {
    runId: input.previousPublished.id,
    reason: 'manual-rerun',
    snapshotId,
    ...(snapshotId !== input.run.snapshotId ? { snapshotChanged: true as const } : {})
  }
}

/** 一次寅虎工作的完整结构化记录；缺任何一项都不影响发布（记录只是事实）。 */
export function fearGreedWorkOf(input: Readonly<{
  run: Readonly<{ id: string; triggerKey: string; retryOfRunId?: string | null; snapshotId: string; snapshotHash: string }>
  /** 读数触发时键值里已经写好的源日；没有就由下面的 facts/asOf 推。 */
  dataDay?: string
  /** 冻结快照 asOf：源日读不到时退到它（仍不是「运行当天」）。 */
  asOf?: string
  facts: readonly Fact[]
  caveats: readonly string[]
  questionIds: readonly string[]
  answers: Readonly<Partial<Record<string, string>>>
  gaps: readonly Readonly<{ questionId: string; reason: string }>[]
  previousPublished?: Readonly<{ id: string; snapshotId: string }>
  /** 自审那个回合的结果（事后事实；unresolved 也照发）。 */
  selfReview?: FearGreedWork['selfReview']
}>): FearGreedWork {
  const rerunOf = fearGreedRerunOf({ run: input.run, ...(input.previousPublished === undefined ? {} : { previousPublished: input.previousPublished }) })
  const dataDay = input.dataDay ?? sourceDayOf({ facts: input.facts, ...(input.asOf === undefined ? {} : { asOf: input.asOf }) })
  return {
    snapshotId: input.run.snapshotId,
    snapshotHash: input.run.snapshotHash,
    ...(dataDay === undefined ? {} : { dataDay }),
    legs: fearGreedLegsOf({ facts: input.facts, caveats: input.caveats }),
    questions: fearGreedQuestionsOf({ questionIds: input.questionIds, answers: input.answers, gaps: input.gaps }),
    sections: fearGreedSections,
    ...(input.selfReview === undefined ? {} : { selfReview: input.selfReview }),
    ...(rerunOf === undefined ? {} : { rerunOf })
  }
}

/**
 * 按**这次运行**组装（编排器只调这一处）：数据日从记录里的触发块取，上一份已发布运行从运行表取。
 *
 * 全部是读已有事实：不重算读数、不改写正文、不参与任何「发不发」的判断。
 */
export function fearGreedWorkForRun(input: Readonly<{
  run: Readonly<{ id: string; triggerKey: string; retryOfRunId?: string | null; snapshotId: string; snapshotHash: string; eventGroupId: string; queuedAt: string }>
  repository?: Readonly<{ listRuns?: () => readonly Readonly<{ id: string; eventGroupId: string; status: string; queuedAt: string; snapshotId: string }>[] }>
  sessionNarrative?: Readonly<Record<string, unknown>>
  /** 冻结快照的 asOf：源日读不到时退到它（仍然不是运行当天）。 */
  asOf?: string
  facts: readonly Fact[]
  caveats: readonly string[]
  questionIds: readonly string[]
  answers: Readonly<Partial<Record<string, string>>>
  gaps: readonly Readonly<{ questionId: string; reason: string }>[]
  /** 自审那个回合的结果（事后事实；unresolved 也照发）。 */
  selfReview?: FearGreedWork['selfReview']
}>): FearGreedWork {
  const triggeredDay = triggeredDataDayOf(input.sessionNarrative)
  const previousPublished = previousPublishedRunOf(input.repository, input.run)
  return fearGreedWorkOf({
    run: input.run,
    ...(triggeredDay === undefined ? {} : { dataDay: triggeredDay }),
    ...(input.asOf === undefined ? {} : { asOf: input.asOf }),
    facts: input.facts,
    caveats: input.caveats,
    questionIds: input.questionIds,
    answers: input.answers,
    gaps: input.gaps,
    ...(input.selfReview === undefined ? {} : { selfReview: input.selfReview }),
    ...(previousPublished === undefined ? {} : { previousPublished })
  })
}

/**
 * 源日（UTC 日）：**读数自己的观察时刻**优先，其次快照 `asOf`；**永不取运行当天**。
 *
 * 2026-12-09 真机：手动跑出来的 `dataDay` 是空的——因为读数触发那一块只有 `signal.*` 才写，
 * 手动没有它。源日与「谁点的」无关，必须从数据本身取。
 */
/** 读数触发块里已经写好的源日（只有 `signal.*` 才有）。 */
function triggeredDataDayOf(narrative: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const trigger = narrative?.trigger
  const dataDay = typeof trigger === 'object' && trigger !== null
    ? (trigger as Readonly<{ dataDay?: unknown }>).dataDay
    : undefined
  return typeof dataDay === 'string' && dataDay !== '' ? dataDay : undefined
}

/** 源日回退：**读数自己的观察时刻**优先，其次快照 `asOf`；永不取运行当天。 */
function sourceDayOf(input: Readonly<{ facts: readonly Fact[]; asOf?: string }>): string | undefined {
  const indexFact = input.facts.find(fact => fact.metric === 'fear-greed-index')
  return dayOf(indexFact?.observedAt) ?? dayOf(input.asOf)
}

/** ISO 时刻 → UTC 日（`YYYY-MM-DD`）；不是合法时刻就 `undefined`。 */
function dayOf(iso: string | null | undefined): string | undefined {
  if (typeof iso !== 'string' || iso.length < 10) return undefined
  return Number.isFinite(Date.parse(iso)) ? iso.slice(0, 10) : undefined
}

/** 同一事件组里、比这次早的上一份**已发布**运行：给重跑关系标出处。 */
function previousPublishedRunOf(
  repository: Readonly<{ listRuns?: () => readonly Readonly<{ id: string; eventGroupId: string; status: string; queuedAt: string; snapshotId: string }>[] }> | undefined,
  run: Readonly<{ id: string; eventGroupId: string; queuedAt: string }>
): Readonly<{ id: string; snapshotId: string }> | undefined {
  const earlier = (repository?.listRuns?.() ?? [])
    .filter(candidate => candidate.eventGroupId === run.eventGroupId && candidate.id !== run.id && candidate.status === 'succeeded' && candidate.queuedAt < run.queuedAt)
    .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))[0]
  return earlier === undefined ? undefined : { id: earlier.id, snapshotId: earlier.snapshotId }
}

/**
 * 编排器里那一行就调它：只有寅虎档才挂 `fearGreedWork`，其余档原样返回。
 *
 * **它永远不返回「不发布」**：记录缺什么都不会改变 `value` 里已有的正文与结论，
 * 最多是这次复盘少几个字段。
 */
export function withFearGreedWork<T extends object>(
  value: T,
  input: Readonly<{
    profileId: string
    run: Readonly<{ id: string; triggerKey: string; retryOfRunId?: string | null; snapshotId: string; snapshotHash: string; eventGroupId: string; queuedAt: string }>
    repository?: Readonly<{ listRuns?: () => readonly Readonly<{ id: string; eventGroupId: string; status: string; queuedAt: string; snapshotId: string }>[] }>
    sessionNarrative?: Readonly<Record<string, unknown>>
    /** 冻结快照 asOf：源日读不到时退到它（仍不是「运行当天」）。 */
    asOf?: string
    facts: readonly Fact[]
    caveats: readonly string[]
    questionIds: readonly string[]
    answers: Readonly<Partial<Record<string, string>>>
    gaps: readonly Readonly<{ questionId: string; reason: string }>[]
    selfReview?: FearGreedWork['selfReview']
  }>
): T & Readonly<{ fearGreedWork?: FearGreedWork }> {
  if (input.profileId !== 'fear-greed') return value
  const work = fearGreedWorkForRun({
    run: input.run,
    ...(input.repository === undefined ? {} : { repository: input.repository }),
    ...(input.sessionNarrative === undefined ? {} : { sessionNarrative: input.sessionNarrative }),
    ...(input.asOf === undefined ? {} : { asOf: input.asOf }),
    facts: input.facts,
    caveats: input.caveats,
    questionIds: input.questionIds,
    answers: input.answers,
    gaps: input.gaps,
    ...(input.selfReview === undefined ? {} : { selfReview: input.selfReview })
  })
  return { ...value, fearGreedWork: work }
}
