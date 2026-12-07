import type { AgentFact, EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import { isCalendarFact, isMarketReading } from './analysisNewsReadingPredicate'

/**
 * 新闻线的**读数切片**（用户 2026-12-07，Chief 派工）。
 *
 * 现状：一次新闻分析把整包冻结证据塞进一条消息——真机实测 145KB JSON、163 条事实 + 118 条证据引用，
 * 其中 158–163KB 全是证据。同一条会话是 append-only、0 次压缩，于是每跑一条，下一次请求就把
 * 上一条的 148KB 任务一起带上（`input+cache_read` 92k → 152k → 209k token）。
 *
 * 切片只带这条新闻**用得上的**：
 * - 触发条目那条事实（身份与摘录）；
 * - 这条新闻自己证据下的全部事实；
 * - 盘面读数：按时间从新到旧、同 (域, 主语, 指标) 只留最新一条，最多 {@link newsPromptSlicePolicy.maximumMarketFacts} 条；
 * - 日历事实：离 `asOf` 最近的若干条（`watchFor` 可能指到它们）。
 *
 * 判据没有放松：切片只决定「发哪些给模型」，校验仍按整份快照判（引用的读数必须真的在快照里）。
 * 「哪些算盘面读数」与校验共用 `analysisNewsReadingPredicate`，不在本文件另写一份。
 */
export const newsPromptSlicePolicy = Object.freeze({
  /** 盘面读数上限：够写两条 check 与几项 watch，不再整包。 */
  maximumMarketFacts: 12,
  /** 日历事实上限：`watchFor` 只可能指到少数几场。 */
  maximumCalendarFacts: 6,
  /** 切片后一条用户消息的字节上限：超了要能在日志里看出来，不静默。 */
  expectedMaximumBytes: 12 * 1024
})

export type NewsPromptSlice = Readonly<{
  /** 发给模型的事实，顺序固定：触发条目 → 这条新闻的证据 → 盘面读数 → 日历事实。 */
  facts: readonly AgentFact[]
  triggerFact?: AgentFact
  marketFacts: readonly AgentFact[]
  calendarFacts: readonly AgentFact[]
  /** 诊断用的两个数：整包多少条、实际发多少条。 */
  totalFacts: number
}>

function byNewestFirst(left: AgentFact, right: AgentFact): number {
  const leftAt = typeof left.observedAt === 'string' ? left.observedAt : ''
  const rightAt = typeof right.observedAt === 'string' ? right.observedAt : ''
  return rightAt.localeCompare(leftAt)
}

function distanceFrom(asOf: string, fact: AgentFact): number {
  const at = Date.parse(typeof fact.observedAt === 'string' ? fact.observedAt : '')
  const base = Date.parse(asOf)
  return Number.isFinite(at) && Number.isFinite(base) ? Math.abs(at - base) : Number.POSITIVE_INFINITY
}

/**
 * 切片输入：整包事实 + asOf，以及（可选）触发指针。
 *
 * 两条线都要切片——产品侧提示词拿得到 `snapshot.trigger`；DSH 任务消息只拿到 facts，触发指针
 * 从 `triggered-news:<itemId>` 那条事实反推。判据仍然只有这一份。
 */
export type NewsPromptSliceInput = Readonly<{
  facts: readonly AgentFact[]
  asOf: string
  /** 只要能定位触发事实的两项：产品侧给完整指针，DSH 任务消息从 facts 反推。 */
  trigger?: Readonly<{ factId?: string; evidenceRefId?: string | null }>
  /**
   * 快照里**可引用**的证据 id（`snapshot.evidenceRefs`）。
   *
   * 校验第 5 条要求「读数引用的证据必须在快照证据清单里」；切片只挑事实、不看引用资格的话，
   * 会把一条引用不上的事实发给模型——模型照抄就是一个 `analysis-missing-evidence`。
   * 给了就只发可引用的（触发条目那条除外：它证明「读的是这条内容」，由 `what.evidenceRef` 承担）。
   */
  citableEvidenceRefIds?: readonly string[]
}>

export function selectNewsPromptFacts(snapshot: NewsPromptSliceInput): NewsPromptSlice {
  // 不在这里按 evidenceRefId 过滤：没有证据引用的事实仍可作上下文，且过滤掉会让
  // 「整包都是同一份证据」的极端输入变成空消息。市场/日历读数各自有谓词把关。
  const citable = snapshot.citableEvidenceRefIds === undefined ? undefined : new Set(snapshot.citableEvidenceRefIds)
  const citableFact = (fact: AgentFact): boolean =>
    citable === undefined || (fact.evidenceRefId !== undefined && fact.evidenceRefId !== null && citable.has(fact.evidenceRefId))
  const facts = [...(snapshot.facts ?? [])].filter(citableFact)
  const trigger = snapshot.trigger
  // 触发条目那条即使不在引用清单里也要发（它的身份承担「读的是这条内容」），所以从**原始**事实里找。
  const rawFacts = [...(snapshot.facts ?? [])]
  const triggerFact = trigger === undefined
    ? undefined
    : rawFacts.find(fact => fact.factId === trigger.factId)
      ?? (trigger.evidenceRefId === undefined || trigger.evidenceRefId === null
        ? undefined
        : rawFacts.find(fact => fact.evidenceRefId === trigger.evidenceRefId))

  // 这条新闻自己的证据：校验要求 `what.evidenceRef` 指到触发证据，模型至少要读得到它。
  const newsFacts = trigger?.evidenceRefId === undefined || trigger?.evidenceRefId === null
    ? []
    : facts.filter(fact => fact.evidenceRefId === trigger.evidenceRefId)

  // 盘面读数：同 (域, 主语, 指标) 只留最新一条，再按时间取前 N。重复的同名读数只会让模型二选一。
  const seen = new Set<string>()
  const marketFacts = facts
    .filter(isMarketReading)
    .sort(byNewestFirst)
    .filter(fact => {
      const key = `${fact.domain}|${fact.subject ?? ''}|${fact.metric}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, newsPromptSlicePolicy.maximumMarketFacts)

  const calendarFacts = facts
    .filter(isCalendarFact)
    .sort((left, right) => distanceFrom(snapshot.asOf, left) - distanceFrom(snapshot.asOf, right))
    .slice(0, newsPromptSlicePolicy.maximumCalendarFacts)

  const ordered: AgentFact[] = []
  const included = new Set<string>()
  for (const fact of [triggerFact, ...newsFacts, ...marketFacts, ...calendarFacts]) {
    if (fact === undefined || included.has(fact.factId)) continue
    included.add(fact.factId)
    ordered.push(fact)
  }
  return {
    facts: ordered,
    ...(triggerFact === undefined ? {} : { triggerFact }),
    marketFacts,
    calendarFacts,
    totalFacts: (snapshot.facts ?? []).length
  }
}

/** 一条用户消息的体量：字节数 + 粗略 token（4 字节 1 token，用来判断量级，不冒充精确计费）。 */
export function newsPromptMessageSize(content: string): Readonly<{ bytes: number; estimatedTokens: number }> {
  const bytes = Buffer.byteLength(content, 'utf8')
  return { bytes, estimatedTokens: Math.ceil(bytes / 4) }
}
