import type { AgentFact } from '@platform/ai/analysis-run'
import type { FearGreedCardSection, FearGreedSnapshotBucket, FearGreedSnapshotResult } from '../contracts/fearGreedQueryContracts'
import { resolveFearGreedSnapshotBucket } from '../contracts/fearGreedQueryContracts'
import type {
  DvolCardSection,
  OptionSkewCardSection,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult,
  VixCardSection
} from '../contracts/sentimentOptionsContracts'
import { sentimentOptionsCardPolicy } from './sentimentOptionsCardPolicy'

type SentimentQueryState = 'available' | 'empty' | 'stale' | 'unavailable' | 'missing' | 'not-comparable'
type SentimentFreshness = 'fresh' | 'stale' | 'missing' | 'unavailable' | 'closed'

export type SentimentDomainObservation = Readonly<{
  queryState: SentimentQueryState
  freshness: SentimentFreshness
  factCount: number
  evidenceCount: number
  caveats: readonly string[]
}>

export type SentimentProjectionCaveats = Readonly<{
  queryUnavailable: string
  queryEmpty: string
  optionSkewUnavailable: string
  optionSkewCoverageShort: string
  queryStale: string
  fearGreedSeriesUnavailable: string
  fearGreedBandStreakWindowCapped: string
}>

export type SentimentFactBuilder = (
  domain: 'sentiment', subject: string, metric: string, value: string | number | null, unit: string | null,
  sourceId: string, observedAt: string | null, asOf: string,
  comparability: 'comparable' | 'proxy' | 'not-comparable',
  identitySuffix?: string,
  options?: Readonly<{ identityFromEventOnly?: boolean; subjectLabel?: string; sourceUrl?: string }>
) => AgentFact

/**
 * 分析快照投影需要产品展示读模型提供的纯 helper；由旧路径壳在调用时注入（包内不 import 产品）。
 */
export type SentimentProjectionPorts = Readonly<{
  fact: SentimentFactBuilder
  pushDivergenceFacts: () => number
  observation: (
    queryState: SentimentQueryState, freshness: SentimentFreshness,
    factCount: number, evidenceCount: number, caveats: readonly string[]
  ) => SentimentDomainObservation
  caveats: SentimentProjectionCaveats
}>

/**
 * 情绪域进分析快照的两条腿：恐惧与贪婪指数，以及 BTC 期权偏斜。
 *
 * **为什么会从 `marketAnalysisContextProjection.ts` 搬出来**：那个文件是体积基线（只许缩），
 * 加第四条腿必然把它推过线。搬出来的是同一段投影逻辑加一条新腿，不是新的一套口径。
 *
 * 偏斜进快照是本轮新定的「分析纳入」口径（include，见
 * 分析纳入口径文档的恐惧贪婪章 §2 与 §7）：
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

/**
 * 波动率参照（B9）：VIX 最新（美股，FRED 官方日收盘）与 DVOL 最新（BTC/ETH 各一条，Deribit）。
 *
 * 两者不是一把尺子，也不与恐惧贪婪相加；它们只作「波动率参照」进情绪域。
 * 没接线（字段 undefined）不算缺口；接了但读不到 / 连不上 / 为空要写成具名缺口，绝不补 0。
 */
export type SentimentVolatilityReadings = Readonly<{
  vix?: VixCardSection
  dvol?: DvolCardSection
}>

export const SENTIMENT_VOLATILITY_CAVEATS = Object.freeze({
  vixUnavailable: 'vix-unavailable',
  dvolUnavailable: 'dvol-unavailable',
  dvolNotConnected: 'dvol-not-connected'
})

const VIX_SOURCE_ID = 'fred-rates-liquidity'
const DVOL_SOURCE_ID = 'deribit-options'

function projectVix(
  vix: VixCardSection | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  ports: Pick<SentimentProjectionPorts, 'fact'>
): number {
  if (vix === undefined) return 0
  if (vix.state !== 'available' || vix.readings.length === 0) {
    caveats.add(SENTIMENT_VOLATILITY_CAVEATS.vixUnavailable)
    return 0
  }
  const latest = vix.readings.find(point => point.day === vix.latestDay) ?? vix.readings[0]!
  if (!Number.isFinite(latest.value)) {
    caveats.add(SENTIMENT_VOLATILITY_CAVEATS.vixUnavailable)
    return 0
  }
  // VIX 是日频官方收盘：观测时刻取那个 UTC 日的 0 点，与宏观日频事实同一写法。
  facts.push(ports.fact('sentiment', 'market', 'vix-index', latest.value, 'index',
    VIX_SOURCE_ID, `${latest.day}T00:00:00.000Z`, asOf, 'comparable'))
  return 1
}

function projectDvol(
  dvol: DvolCardSection | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  ports: Pick<SentimentProjectionPorts, 'fact'>
): number {
  if (dvol === undefined) return 0
  if (dvol.state === 'not-connected') {
    caveats.add(SENTIMENT_VOLATILITY_CAVEATS.dvolNotConnected)
    return 0
  }
  let count = 0
  for (const reading of [dvol.btc, dvol.eth]) {
    if (reading.state !== 'available' || !Number.isFinite(reading.value)) continue
    facts.push(ports.fact('sentiment', reading.index, 'dvol-index', reading.value, 'index',
      DVOL_SOURCE_ID, reading.observedAt, asOf, 'comparable'))
    count += 1
  }
  if (count === 0) caveats.add(SENTIMENT_VOLATILITY_CAVEATS.dvolUnavailable)
  return count
}

/**
 * 单独把 VIX / DVOL 最新值追加进已有事实集（供已经用别的入口建好情绪域的调用方补投）。
 * 与 `projectSentiment` 内部调用的是同一份 `projectVix` / `projectDvol`，没有第二套口径。
 */
export function projectSentimentVolatility(
  readings: SentimentVolatilityReadings | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  ports: Pick<SentimentProjectionPorts, 'fact'>
): number {
  if (readings === undefined) return 0
  return projectVix(readings.vix, asOf, facts, caveats, ports)
    + projectDvol(readings.dvol, asOf, facts, caveats, ports)
}

export function projectSentiment(
  result: FearGreedSnapshotResult | undefined,
  /** 指数那一半的日序列（最新在前）。快照查询本身只给一个分数，档位与变化都从这里算。 */
  series: FearGreedCardSection | undefined,
  skew: OptionSkewCardSection | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<'sentiment', SentimentDomainObservation>>,
  ports: SentimentProjectionPorts,
  /** 可选：VIX / DVOL 最新读数（来自同一张情绪期权卡）；不传则与旧行为一致。 */
  volatility?: SentimentVolatilityReadings
): void {
  const indexUnavailable = !result || result.state === 'unavailable'
  const indexEmpty = !indexUnavailable && result.state === 'empty'
  const hasScore = !indexUnavailable && !indexEmpty && 'score' in result && typeof result.score === 'number'

  let factCount = 0
  if (hasScore) {
    facts.push(ports.fact('sentiment', 'market', 'fear-greed-index', result.score, 'score', FEAR_GREED_SOURCE_ID, result.observedAt, asOf, 'comparable'))
    factCount += 1
    factCount += projectFearGreedLevels(result.score, series, asOf, facts, caveats, ports)
  }
  factCount += projectOptionSkew(skew, asOf, facts, caveats, ports)
  factCount += projectSentimentVolatility(volatility, asOf, facts, caveats, ports)
  factCount += ports.pushDivergenceFacts()

  // 域状态按「这一跑到底有没有情绪事实」给，而不是只按指数那一条腿：
  // 指数读不到、偏斜还在时，把整域报成不可用会让模型看不到它唯一拿得到的那条读数。
  if (factCount > 0) {
    observations.sentiment = ports.observation('available', 'fresh', factCount, 0, [])
    return
  }
  // 一条事实都没有：按最原始的那条腿说清为什么。
  if (indexUnavailable) {
    observations.sentiment = ports.observation('unavailable', 'unavailable', 0, 0, [ports.caveats.queryUnavailable])
    return
  }
  if (indexEmpty) {
    observations.sentiment = ports.observation('empty', 'missing', 0, 0, [ports.caveats.queryEmpty])
    return
  }
  observations.sentiment = ports.observation('missing', 'missing', 0, 0, ['sentiment-not-computed-as-of'])
  caveats.add('sentiment-not-computed-as-of')
}

const FEAR_GREED_SOURCE_ID = 'alternative-fear-greed'

/**
 * 指数的「水平与时间结构」四件事：档位、上一档、变化点数、档内连续天数，外加一年分位与基数。
 *
 * 为什么必须由这里给，而不是让模型拿分数自己算：
 * - **档位**：五档边界只有一个来源（`resolveFearGreedSnapshotBucket`），模型按分数重划阈值的
 *   那一天就是「同一天两个档位」。所以给词，不给分数让它自己判。
 * - **上一档**：说「换了档」要两档比较，上一档也得由代码给，不能只给分数。
 * - **变化点数**：`points[0] - points[1]` 只在这一处算，与闸门同源。
 * - **档内连续天数**：按**发布读数**回溯（同档就 +1，跨档归 1），不是数日历日——中间缺一天发布
 *   就少一个读数，说「第 3 天」等于替源编了一天。
 * - **一年分位**：复用卡片那条 `computeFearGreedPercentile`（同一个函数、同一个 300 天门槛），
 *   这里绝不写第二份分母。不足 300 天就不出这两条事实，与卡片「基数不够不显示分位」一致。
 *
 * 序列读不到（卡片那一半没读成）时**只加缺口**：分数还在，情绪那一半照写；档位与变化的缺口
 * 必须点名，否则模型会自己划档。
 */
function projectFearGreedLevels(
  score: number,
  series: FearGreedCardSection | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  ports: SentimentProjectionPorts
): number {
  const points = series?.state === 'available' ? series.points : undefined
  const latest = points?.[0]
  if (points === undefined || latest === undefined) {
    caveats.add(ports.caveats.fearGreedSeriesUnavailable)
    return 0
  }
  // 两半各读一次、各算一次，理论上同源；真不同时宁可不出档位，也不许同一天出现两个档位。
  if (latest.score !== score) {
    caveats.add(ports.caveats.fearGreedSeriesUnavailable)
    return 0
  }
  const observedAt = latest.observedAt
  const band = resolveFearGreedSnapshotBucket(latest.score)
  if (band === undefined) {
    // 分数越界：没有档位可说，也不许按分数猜一个。序列本身还在，缺口照写。
    caveats.add(ports.caveats.fearGreedSeriesUnavailable)
    return 0
  }
  let count = 0
  facts.push(ports.fact('sentiment', 'market', 'fear-greed-band', band, null, FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
  count += 1

  const previous = points[1]
  if (previous !== undefined) {
    const previousBand = resolveFearGreedSnapshotBucket(previous.score)
    if (previousBand !== undefined) {
      facts.push(ports.fact('sentiment', 'market', 'fear-greed-previous-band', previousBand, null, FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
      count += 1
    }
    // 整点差：分数本身就是整数，这里不做四舍五入的二次加工。
    //
    // unit 用 `points` 而不是 `score`：`points` 在 `signedMetrics` 里，涨也带 `+`；
    // 用 `score` 会只在下行时看得见负号，上行读成「7」。另外**与日报的
    // `publicationChange` 不同源**（那边基准是「上一次生成读到的读数」，这边是序列上一个日点），
    // 两个数不许合并、不许互相校验。
    facts.push(ports.fact('sentiment', 'market', 'fear-greed-change-points', latest.score - previous.score, 'points', FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
    count += 1
  }

  const bandStreakDays = countBandStreak(points, band)
  facts.push(ports.fact('sentiment', 'market', 'fear-greed-band-streak-days', bandStreakDays, null, FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
  count += 1
  // 正好数到序列末尾 = 可能还在往前延伸，只是窗口到这儿为止。
  // 这时「拿不到」不能写成「确实是 30 天」：记缺口，正文只说「至少 N 天」。
  if (bandStreakDays === points.length) caveats.add(ports.caveats.fearGreedBandStreakWindowCapped)

  // 分位读卡片已经算好的那一份：卡片用**全序列**算（`readFearGreedDailyPoints` 的全部日点），
  // 而这里的 `points` 是它按 30 天窗口过滤后的序列——拿它重算，300 天基数永远不够，
  // 分位这两条事实就永远出不来（架构师 2026-12-07 退签时抓到的阻断项）。
  const percentile = series?.state === 'available' ? series.percentile : undefined
  if (percentile !== undefined) {
    facts.push(ports.fact('sentiment', 'market', 'fear-greed-percentile', percentile.value, 'percent', FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
    facts.push(ports.fact('sentiment', 'market', 'fear-greed-percentile-basis-days', percentile.basisDays, null, FEAR_GREED_SOURCE_ID, observedAt, asOf, 'comparable'))
    count += 2
  }
  return count
}

/** 连续第几个发布读数落在同一档；跨档即归 1（第一天就是 1，不是 0）。 */
function countBandStreak(points: readonly { bucket: FearGreedSnapshotBucket }[], band: FearGreedSnapshotBucket): number {
  let streak = 1
  for (let index = 1; index < points.length; index += 1) {
    if (points[index]!.bucket !== band) break
    streak += 1
  }
  return streak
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
  caveats: Set<string>,
  ports: SentimentProjectionPorts
): number {
  if (skew === undefined) return 0
  if (skew.state !== 'available' || skew.points.length === 0) {
    caveats.add(ports.caveats.optionSkewUnavailable)
    return 0
  }
  const leg = skew
  const latest = leg.points[0]
  if (!latest) {
    caveats.add(ports.caveats.optionSkewUnavailable)
    return 0
  }
  // 读数与它的观察时刻一起进快照：偏斜是小时采集、按 UTC 日成桶的，
  // 拿 asOf 当时刻会把「昨天收盘时的保费」说成「此刻的保费」。
  facts.push(ports.fact('sentiment', 'market', 'option-skew-risk-reversal-points', latest.riskReversal, 'points',
    sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityLatest,
    { identityFromEventOnly: true }))
  let count = 1
  const window = leg.points.slice(0, sentimentSkewFactPolicy.changeWindowPoints)
  const oldest = window[window.length - 1]
  // 覆盖率：窗口内有几个非空日桶（r48 AC-09/AC-15：结论里的天数必须与它相等）。
  const coverageDays = Math.min(leg.points.length, sentimentSkewFactPolicy.coverageWindowDays)
  facts.push(ports.fact('sentiment', 'market', 'option-skew-coverage-days', coverageDays, null,
    sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityCoverage,
    { identityFromEventOnly: true }))
  count += 1
  if (coverageDays < sentimentSkewFactPolicy.coverageWindowDays) caveats.add(ports.caveats.optionSkewCoverageShort)
  if (window.length === sentimentSkewFactPolicy.changeWindowPoints && oldest !== undefined) {
    // 两位小数：波动点的读数本身就到小数位，多出来的位数只是浮点噪声。
    const change = Math.round((latest.riskReversal - oldest.riskReversal) * 100) / 100
    facts.push(ports.fact('sentiment', 'market', 'option-skew-change-5d-points', change, 'points',
      sentimentSkewFactPolicy.sourceId, latest.observedAt, asOf, 'comparable', sentimentSkewFactPolicy.identityChange,
      { identityFromEventOnly: true }))
    count += 1
  }
  if (leg.stale) caveats.add(ports.caveats.queryStale)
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
  /**
   * 指数那一半（含日序列）。**同一张卡已经读过它**，这里只是把它带出来，不另读一次：
   * 快照查询只给一个分数，档位、变化、档内天数、一年分位全要序列。
   */
  indexSeries: FearGreedCardSection | undefined
  skew: OptionSkewCardSection | undefined
  /** 同一张情绪期权卡里的 VIX 与 DVOL；卡片没接时不在这里（undefined）。 */
  vix: VixCardSection | undefined
  dvol: DvolCardSection | undefined
}>

export async function readSentimentLegs(
  service: SentimentLegService,
  asOf: string,
  safeQuery: <T>(read: () => Promise<T>) => Promise<T | undefined>
): Promise<SentimentLegReadings> {
  const index = await safeQuery(() => service.queryFearGreedSnapshot({ asOf }))
  const readCard = service.querySentimentOptionsCard
  // 没接线：两条腿都按「这一版没读它」处理，不加缺口——与「读了读不到」是两件事。
  if (readCard === undefined) return { index, indexSeries: undefined, skew: undefined, vix: undefined, dvol: undefined }
  const card = await safeQuery(() => readCard({
    asOf,
    timeZone: 'UTC',
    windowDays: sentimentOptionsCardPolicy.windowDays[0]
  }))
  return {
    index,
    indexSeries: card?.fearGreed,
    skew: card?.optionSkew ?? { state: 'unavailable' as const, failureCode: 'option-skew-query-unavailable' as const },
    vix: card?.vix,
    dvol: card?.dvol
  }
}
