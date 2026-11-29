import type { AnalysisDomain, AgentFact } from '../../../contracts/marketAnalysisContracts'
import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisContracts'
import type {
  FearGreedSnapshotResult,
  OptionSkewCardSection,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult
} from '../../../contracts/intelligenceQueryContracts'
import type { MarketDivergenceResult } from '../../../contracts/marketDivergence'
import { observation, type MarketAnalysisDomainObservation } from './domainObservationMerge'
import { fact, pushDivergenceFacts } from './marketAnalysisContextProjection'
import { sentimentOptionsCardPolicy } from './sentimentOptionsCardPolicy'

/**
 * 情绪域进分析快照的两条腿：恐惧与贪婪指数，以及 BTC 期权偏斜。
 *
 * **为什么会从 `marketAnalysisContextProjection.ts` 搬出来**：那个文件是体积基线（只许缩），
 * 加第四条腿必然把它推过线。搬出来的是同一段投影逻辑加一条新腿，不是新的一套口径。
 *
 * 偏斜进快照是本轮新定的「分析纳入」口径（include，见
 * `docs-private/products/market-intelligence/11-ai-analysis-rules/03-fear-greed.md` §2 与 §7）：
 * 指数回答「市场怕不怕」，偏斜回答「买保护贵不贵、在往哪边动」，两件事口径不同、不许相加，
 * 但同一份结论要能一起说，所以两条腿都在同一个域里、各是各的事实。
 *
 * 偏斜读不到时**只加缺口、不编数**：指数还在，结论照样能写情绪那一半；缺口里写明是哪一路，
 * 读者才不会以为「保费没变」。
 */

export const sentimentSkewFactPolicy = Object.freeze({
  sourceId: 'deribit-options',
  /**
   * 「在往哪边动」用最近五个日桶的端点差，与卡片方向判读读的是同一条序列（卡片也看五个点）。
   *
   * 差值是**原始读数差**，不是卡片那句「走阔/收窄/基本没动」：那句带 0.5 点死区，是卡片的判读；
   * 进快照的是读数本身，模型自己决定怎么念，别再替它做一次判断。
   */
  changeWindowPoints: 5,
  /** 固定身份后缀：每天读数变了要记成 changed，不是「旧的没了、新的来了」。 */
  identityLatest: 'latest',
  identityChange: 'change-window',
  /**
   * 覆盖率事实的窗口：30 天（r48 §7「30 天窗口」）。
   *
   * `coverageDays` 数的是**这个窗口里有多少个非空日桶**，到 30 就是「窗口已满」——
   * 它回答的是「够不够支撑历史水位的说法」，不是「这条序列从哪天开始」。上限封在 30，
   * 免得一条两百天的序列报出「覆盖 200 天」这种与判据无关的数。
   */
  coverageWindowDays: 30,
  identityCoverage: 'coverage'
})

export function projectSentiment(
  result: FearGreedSnapshotResult | undefined,
  skew: OptionSkewCardSection | undefined,
  divergence: MarketDivergenceResult | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const indexUnavailable = !result || result.state === 'unavailable'
  const indexEmpty = !indexUnavailable && result.state === 'empty'
  const hasScore = !indexUnavailable && !indexEmpty && 'score' in result && typeof result.score === 'number'

  let factCount = 0
  if (hasScore) {
    facts.push(fact('sentiment', 'market', 'fear-greed-index', result.score, 'score', 'alternative-fear-greed', result.observedAt, asOf, 'comparable'))
    factCount += 1
  }
  factCount += projectOptionSkew(skew, asOf, facts, caveats)
  factCount += pushDivergenceFacts('sentiment', divergence, asOf, facts, ['narrative-price'])

  // 域状态按「这一跑到底有没有情绪事实」给，而不是只按指数那一条腿：
  // 指数读不到、偏斜还在时，把整域报成不可用会让模型看不到它唯一拿得到的那条读数。
  if (factCount > 0) {
    observations.sentiment = observation('available', 'fresh', factCount, 0, [])
    return
  }
  // 一条事实都没有：按最原始的那条腿说清为什么。
  if (indexUnavailable) {
    observations.sentiment = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (indexEmpty) {
    observations.sentiment = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  observations.sentiment = observation('missing', 'missing', 0, 0, ['sentiment-not-computed-as-of'])
  caveats.add('sentiment-not-computed-as-of')
}

/**
 * 偏斜那一条腿：最新读数 + 五桶变化。
 *
 * - 没接线（`skew === undefined`）：不算缺口——这一版根本没读它，与「读了读不到」不是一件事。
 * - 接线了但不可用／为空／未连接：**加缺口**，一条事实都不编。
 * - 可用但过期：读数仍然进快照（它有自己的 `observedAt`），同时加「读数已过期」缺口。
 */
function projectOptionSkew(
  skew: OptionSkewCardSection | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>
): number {
  if (skew === undefined) return 0
  if (skew.state !== 'available' || skew.points.length === 0) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)
    return 0
  }
  const leg = skew
  const latest = leg.points[0]
  if (!latest) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewUnavailable)
    return 0
  }
  // 读数与它的观察时刻一起进快照：偏斜是小时采集、按 UTC 日成桶的，
  // 拿 asOf 当时刻会把「昨天收盘时的保费」说成「此刻的保费」。
  facts.push(fact('sentiment', 'market', 'option-skew-risk-reversal-points', latest.riskReversal, 'points',
    sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityLatest,
    { identityFromEventOnly: true }))
  let count = 1
  const window = leg.points.slice(0, sentimentSkewFactPolicy.changeWindowPoints)
  const oldest = window[window.length - 1]
  // 覆盖率：窗口内有几个非空日桶（r48 AC-09/AC-15：结论里的天数必须与它相等）。
  const coverageDays = Math.min(leg.points.length, sentimentSkewFactPolicy.coverageWindowDays)
  facts.push(fact('sentiment', 'market', 'option-skew-coverage-days', coverageDays, null,
    sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityCoverage,
    { identityFromEventOnly: true }))
  count += 1
  if (coverageDays < sentimentSkewFactPolicy.coverageWindowDays) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.optionSkewCoverageShort)
  if (window.length === sentimentSkewFactPolicy.changeWindowPoints && oldest !== undefined) {
    // 两位小数：波动点的读数本身就到小数位，多出来的位数只是浮点噪声。
    const change = Math.round((latest.riskReversal - oldest.riskReversal) * 100) / 100
    facts.push(fact('sentiment', 'market', 'option-skew-change-5d-points', change, 'points',
      sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityChange,
      { identityFromEventOnly: true }))
    count += 1
  }
  if (leg.stale) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
  return count
}

/**
 * 情绪域两条腿的读：指数与期权偏斜。
 *
 * 抽出来不是因为「好看」，而是 `marketAnalysisContextQuery.ts` 是体积基线（只许缩）：
 * 两条腿的读法加上「读到一半炸了算什么」的判断，放在查询文件里必然把它推过线。
 *
 * 三件事在这里定死，别处不许再判：
 * - **没接线**（`querySentimentOptionsCard` 缺席）→ `skew: undefined`，投影按「这一版没读它」
 *   处理，不加缺口——这与「读了读不到」是两件事。
 * - **接线了但炸了** → 一段 `unavailable` 的偏斜，投影据此写缺口。
 * - **时区固定 UTC**：快照与桶键都按 UTC 日，读者的时区不参与；卡片上的「几天前」不参与判定。
 */
export type SentimentLegService = Readonly<{
  queryFearGreedSnapshot: (input: Readonly<{ asOf: string }>) => Promise<FearGreedSnapshotResult>
  querySentimentOptionsCard?: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
}>

export type SentimentLegReadings = Readonly<{
  index: FearGreedSnapshotResult | undefined
  skew: OptionSkewCardSection | undefined
}>

export async function readSentimentLegs(
  service: SentimentLegService,
  asOf: string,
  safeQuery: <T>(read: () => Promise<T>) => Promise<T | undefined>
): Promise<SentimentLegReadings> {
  const index = await safeQuery(() => service.queryFearGreedSnapshot({ asOf }))
  const readSkew = service.querySentimentOptionsCard
  if (readSkew === undefined) return { index, skew: undefined }
  const card = await safeQuery(() => readSkew({
    asOf,
    timeZone: 'UTC',
    windowDays: sentimentOptionsCardPolicy.windowDays[0]
  }))
  return {
    index,
    skew: card?.optionSkew ?? { state: 'unavailable' as const, failureCode: 'option-skew-query-unavailable' as const }
  }
}
