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
  /**
   * 盘面读数下限（2026-12-08 实测定的）：低于它说明这次切片大概率选歪了（比如只剩价格收益、
   * 没有 ETF/费率），模型会写「拿不到数据」而快照里其实有——落告警，别静默。
   */
  minimumMarketFacts: 4,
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
  /**
   * 这条新闻是不是**价格异动类**（`market-move`）。不是的话，短周期动量不进切片——
   * 8 小时/3 日收益是行情面板的活，不是舆论解读的依据（用户 2026-12-09）。
   */
  priceIsTheNews?: boolean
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

  // 盘面读数怎么挑（2026-12-08 实测修正）：
  // 原来按 (域, 主语, 指标) 去重再砍最新 N 条，结果**逐小时的价格收益**把队列占满，
  // 日频的 ETF 净流与资金费率全被挤出——模型于是说「拿不到盘面数据」，而快照里其实有。
  // 现在：先按**指标**去重（同一指标只留最新一条），再保证**每个域至少一条**（capital /
  // funding / cross-asset / macro，快照里有才算），剩下的按时间补齐。
  // 短周期动量（小时级/三日收益率）默认不给：它不是这条新闻的含义，是我们另一块面板的读数。
  // 唯一例外：这条新闻本身就是价格异动（那时价格才是新闻本体）。
  const momentumMetric = /(?:^|-)(?:15m|2h|8h|24h|3d)(?:-|$)/u
  const isMomentum = (fact: AgentFact): boolean => fact.metric.startsWith('price-return') && momentumMetric.test(fact.metric)
  const allMarket = facts
    .filter(isMarketReading)
    .filter(fact => snapshot.priceIsTheNews === true || !isMomentum(fact))
    .sort(byNewestFirst)
  const byMetric = new Map<string, AgentFact>()
  for (const fact of allMarket) if (!byMetric.has(fact.metric)) byMetric.set(fact.metric, fact)
  const marketFacts: AgentFact[] = [...byMetric.values()].slice(0, newsPromptSlicePolicy.maximumMarketFacts)
  for (const domain of ['capital', 'funding', 'cross-asset', 'macro'] as const) {
    if (marketFacts.some(fact => fact.domain === domain)) continue
    const candidate = allMarket.find(fact => fact.domain === domain)
    if (candidate === undefined) continue
    if (marketFacts.length < newsPromptSlicePolicy.maximumMarketFacts) marketFacts.push(candidate)
    else marketFacts[marketFacts.length - 1] = candidate
  }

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

/** 盘面读数太少时的告警：**日志可见**，不改变输出（切片本身没有判据上的错，只是选了太少）。 */
export function logThinNewsPromptSlice(input: Readonly<{
  channel: 'product' | 'dsh'
  asOf: string
  marketFacts: number
  totalFacts: number
}>): void {
  if (input.marketFacts >= newsPromptSlicePolicy.minimumMarketFacts) return
  console.warn(JSON.stringify({
    marker: 'MI_NEWS_PROMPT_SLICE_THIN',
    channel: input.channel,
    asOf: input.asOf,
    marketFacts: input.marketFacts,
    minimum: newsPromptSlicePolicy.minimumMarketFacts,
    factsTotal: input.totalFacts
  }))
}

/**
 * 按**这条新闻的主题**再收一次读数（用户 2026-12-11 截图：艺术品代币化的新闻，题面给了 FOMC/M2/
 * BTC 未平仓，模型只能回一串「A–L 都不沾」，既没用又烧 token）。
 *
 * 判据只用能核对的事实：
 * - 新闻里点名的资产（BTC / ETH / 稳定币 / 小币）→ 只留同主语的读数；
 * - 新闻讲的是宏观（利率、通胀、央行）→ 只留 macro / cross-asset 域；
 * - 新闻跟加密资产和宏观都不沾（如艺术品、体育）→ **一条都不给**，题面明说「没有相关读数」。
 *
 * 上限 8 条：够它引用，又不至于把上下文撑满。
 */
export function selectNewsRelevantReadings(
  marketFacts: readonly AgentFact[],
  newsText: string
): readonly AgentFact[] {
  const text = newsText.toLowerCase()
  const mentionsBtc = /\bbtc\b|bitcoin|比特币/u.test(text)
  const mentionsEth = /\beth\b|ethereum|以太/u.test(text)
  const mentionsCrypto = mentionsBtc || mentionsEth || /加密|crypto|稳定币|stablecoin|山寨|altcoin|nft|defi/u.test(text)
  // 宏观词**中英都要认**（2026-12-11 真机）：这条判据决定发给模型哪些读数，不是判模型写得对不对。
  // 当天新闻源开始给英文条目（`Bank of Japan Sees Conditions for Further Rate Hikes…`），
  // 词表只有中文 → 一条都没选中 → 模型只能回「都不沾」→ 第二段拼成空串 → 25 条分析死在存盘。
  // 匹配的是**新闻里点了名的事件词**（利率决议、通胀、央行、就业、国债收益率），不是句式。
  const mentionsMacro = /利率|加息|降息|通胀|央行|美联储|fomc|cpi|gdp|非农|国债/u.test(text)
    || /\b(?:rate (?:hike|hikes|cut|cuts|rise|rises|decision|path)|hikes?|interest rates?|inflation|central bank(?:s)?|the fed|federal reserve|fomc|cpi|gdp|payrolls?|treasur(?:y|ies)|yields?|bank of japan|boj|ecb|unemployment|recession)\b/u.test(text)
  const subjectMatches = (fact: AgentFact): boolean => {
    const subject = String(fact.subject ?? '').toLowerCase()
    if (mentionsBtc && subject.includes('btc')) return true
    if (mentionsEth && subject.includes('eth')) return true
    return false
  }
  const kept = marketFacts.filter((fact) => {
    if (mentionsBtc || mentionsEth) {
      if (subjectMatches(fact)) return true
      // 讲 BTC/ETH 的新闻里，资金面（ETF 流、资金费率）仍有解释力；宏观和别的币不要。
      return fact.domain === 'capital' || fact.domain === 'funding'
    }
    if (mentionsMacro) return fact.domain === 'macro' || fact.domain === 'cross-asset'
    if (mentionsCrypto) return fact.domain === 'capital' || fact.domain === 'funding'
    return false
  })
  return kept.slice(0, 8)
}
