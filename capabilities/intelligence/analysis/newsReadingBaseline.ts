import type { AgentFact } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { newsReadingLabelOf } from './newsReadingLabel'

/**
 * 读数的**对比基线**（Chief 2026-12-14 派，用户已批）：快讯里最有用的那句是「和上一期比差多少」。
 *
 * 数据从哪来：**这次快照自己的事实里**就有同一指标的多条观测（2026-12-13 真库核过：
 * BTC 现货 ETF 净流 5 个日值、资金费率 4 个 8 小时点）。切片 `selectNewsPromptFacts` 为了
 * 省 token 会按指标只留最新一条，所以「上一期」得回到**整份快照事实**里找，而不是再开一套历史库。
 *
 * 三条硬规矩：
 * 1. 上一期只在**同域 + 同主语 + 同指标 + 同单位**且**观测时点严格更早**的事实里取；不同主语
 *    （BTC vs ETH）的同名指标不是一条序列，不许互相当基线；
 * 2. **变动由代码算**（现值 − 上一期），不让模型自己减；浮点噪声按 12 位有效数字收掉；
 * 3. 没有上一期就只给现值——**绝不拿 0、估算值或别的指标顶上**；整条新闻一条可对比的都没有时，
 *    由调用方用 {@link newsNoBaselineNoticeOf} 明说「这次没有可对比的上一期」。
 */
export type NewsReadingBaseline = Readonly<{
  /** 现值那条事实（与读数供给给模型的是同一条）。 */
  fact: AgentFact
  /** 同指标的上一条观测；没有就缺席。 */
  previous?: Readonly<{ value: number; observedAt: string; unit: string | null }>
  /** 现值 − 上一期（单位同指标），由代码算。 */
  delta?: number
  /** 两期相隔的毫秒数（现值时点 − 上一期时点）。 */
  gapMs?: number
}>

/**
 * 上一期与现值的最大间隔（用户 2026-12-14 派）：超过 7 天的不算「上一期」，
 * 避免拿一个月前的数冒充「和上一期比」，按「无可对比」处理。
 */
export const NEWS_READING_BASELINE_MAX_GAP_MS = 7 * 86_400_000

/** 历史库给的上一条观测（值 + 时刻 + 单位；单位必须与现值一致才可比）。 */
export type NewsReadingHistoryPoint = Readonly<{ value: number; observedAt: string; unit: string | null }>

/** 历史库查询口：按（来源 + 指标 + 标的）取**当前观测时刻之前**最近的一条。 */
export type NewsReadingHistoryLookup = (query: Readonly<{
  sourceId: string
  metric: string
  subject: string
  /** 现值那条事实的观测时刻（ISO）；上一期必须严格早于它。 */
  before: string
}>) => NewsReadingHistoryPoint | undefined

function numberValue(fact: AgentFact): number | undefined {
  return typeof fact.value === 'number' && Number.isFinite(fact.value) ? fact.value : undefined
}

function instantOf(fact: AgentFact): number | undefined {
  if (typeof fact.observedAt !== 'string') return undefined
  const at = Date.parse(fact.observedAt)
  return Number.isFinite(at) ? at : undefined
}

/** 同一指标序列的键：域 + 主语 + 指标（单位另在取上一期时校验）。 */
function seriesKeyOf(fact: AgentFact): string {
  return `${fact.domain}\u0000${fact.subject}\u0000${fact.metric}`
}

/** 浮点噪声收掉：`0.0019660000000000003 − (−0.00022)` 应读作 `0.002186`，不是一长串 0。 */
function tidy(value: number): number {
  return Number(value.toPrecision(12))
}

/**
 * 给选好的读数逐条补「上一期 / 变动 / 间隔」。
 *
 * `selected` 是经主题筛选后真正发给模型的那些读数；`allFacts` 是**整份快照事实**（切片前），
 * 上一期只在这里面找。顺序与 `selected` 一致，一条不增一条不减。
 */
export function newsReadingBaselinesOf(
  selected: readonly AgentFact[],
  allFacts: readonly AgentFact[],
  history?: NewsReadingHistoryLookup
): readonly NewsReadingBaseline[] {
  const series = new Map<string, AgentFact[]>()
  for (const fact of allFacts) {
    const key = seriesKeyOf(fact)
    const rows = series.get(key)
    if (rows === undefined) series.set(key, [fact])
    else rows.push(fact)
  }
  return selected.map((fact) => {
    const currentAt = instantOf(fact)
    const currentValue = numberValue(fact)
    if (currentAt === undefined || currentValue === undefined) return { fact }
    // ① 历史库优先（资金费率多期、15 分钟持仓）；② 取不到再退回快照同期观测。
    // 两级都按同一个上限筛：间隔超过 7 天的不算上一期（宁可不写对比，不拿旧数冒充）。
    const fromHistory = historyPointOf(
      history === undefined || typeof fact.observedAt !== 'string'
        ? undefined
        : history({ sourceId: fact.sourceId, metric: fact.metric, subject: fact.subject, before: fact.observedAt }),
      fact,
      currentAt
    )
    const fromSnapshot = snapshotPreviousOf(series.get(seriesKeyOf(fact)) ?? [], fact, currentAt)
    const chosen = fromHistory ?? fromSnapshot
    if (chosen === undefined) return { fact }
    return {
      fact,
      previous: { value: chosen.value, observedAt: chosen.observedAt, unit: chosen.unit },
      delta: tidy(currentValue - chosen.value),
      gapMs: currentAt - (Date.parse(chosen.observedAt))
    }
  })
}

/** 历史库那条是否可用：单位一致、数值有限、严格更早、间隔不超过上限。 */
function historyPointOf(
  point: NewsReadingHistoryPoint | undefined,
  fact: AgentFact,
  currentAt: number
): Readonly<{ value: number; observedAt: string; unit: string | null }> | undefined {
  if (point === undefined || !Number.isFinite(point.value) || point.unit !== fact.unit) return undefined
  const at = Date.parse(point.observedAt)
  if (!Number.isFinite(at) || at >= currentAt || currentAt - at > NEWS_READING_BASELINE_MAX_GAP_MS) return undefined
  return { value: point.value, observedAt: point.observedAt, unit: point.unit }
}

/** 快照里同一条序列的上一条观测（同域+主语+指标+单位、严格更早、间隔不超过上限，取最近的一条）。 */
function snapshotPreviousOf(
  rows: readonly AgentFact[],
  fact: AgentFact,
  currentAt: number
): Readonly<{ value: number; observedAt: string; unit: string | null }> | undefined {
  const candidates = rows
    .filter(candidate => candidate !== fact)
    .filter(candidate => candidate.unit === fact.unit)
    .filter(candidate => {
      const at = instantOf(candidate)
      return at !== undefined && at < currentAt && currentAt - at <= NEWS_READING_BASELINE_MAX_GAP_MS
    })
    .sort((left, right) => (instantOf(right) ?? 0) - (instantOf(left) ?? 0))
  const previousFact = candidates[0]
  const previousValue = previousFact === undefined ? undefined : numberValue(previousFact)
  const previousAt = previousFact === undefined ? undefined : instantOf(previousFact)
  if (previousFact === undefined || previousValue === undefined || previousAt === undefined) return undefined
  return { value: previousValue, observedAt: previousFact.observedAt as string, unit: previousFact.unit }
}

/** 这一批读数里有没有任何一条带上一期（整条新闻一条都没有时，题面要明说）。 */
export function newsReadingBaselinesHaveComparison(baselines: readonly NewsReadingBaseline[]): boolean {
  return baselines.some(baseline => baseline.previous !== undefined)
}

/** 「这次没有可对比的上一期」：题面原句，不复用可见文案表（服务侧提示词）。 */
export function newsNoBaselineNoticeOf(language: 'zh-CN' | 'en-US'): string {
  return language === 'en-US'
    ? 'This run has no comparable previous period for the readings above.'
    : '这次没有可对比的上一期。'
}

function valueTextOf(value: number, unit: string | null): string {
  const number = tidy(value)
  return unit === null || unit.trim() === '' ? String(number) : `${number} ${unit}`
}

function instantTextOf(observedAt: string): string {
  const at = Date.parse(observedAt)
  if (!Number.isFinite(at)) return observedAt
  return `${observedAt.slice(5, 16).replace('T', ' ')} UTC`
}

/** 两期相隔多久的人话（题面里跟在上一期后面）：分钟 / 小时 / 天，整数四舍五入。 */
export function newsReadingGapTextOf(gapMs: number, language: 'zh-CN' | 'en-US'): string {
  // 按**原始间隔**分档，不先四舍五入再判（30 分钟先取整成 1 小时就会说成「1 小时」）。
  const hour = 3_600_000
  const day = 86_400_000
  if (gapMs < hour) {
    const minutes = Math.max(1, Math.round(gapMs / 60_000))
    return language === 'en-US' ? `${minutes} min` : `${minutes} 分钟`
  }
  // 整天的间隔说「天」；非整天的仍说「小时」（36 小时不该读成「2 天」）。
  if (gapMs >= day && gapMs % day === 0) {
    const days = Math.round(gapMs / day)
    return language === 'en-US' ? `${days} d` : `${days} 天`
  }
  const hours = Math.round(gapMs / hour)
  return language === 'en-US' ? `${hours} h` : `${hours} 小时`
}

/**
 * 题面里的一行读数（**唯一拼法**）：
 * `指标 = 现值（时点）｜上一期 值（时点，间隔）｜变动 差值`；没有上一期就只留第一段。
 *
 * 为什么在供给这一层拼：题面拼装由另一条线做，但「哪种上一期算得上、差值怎么算」只在这里判，
 * 两处各拼一次就会同一条读数两个说法。
 */
export function newsReadingBaselineLineOf(
  baseline: NewsReadingBaseline,
  language: 'zh-CN' | 'en-US' = 'zh-CN',
  /**
   * 值怎么写成字（可选）。题面那一侧已经有「与正文同一份格式化」（百分比带 %、大数说「亿美元」），
   * 不传就是这里的原值写法。**行的结构仍只在这里定**，调用方只决定数字长什么样。
   */
  formatValue: (value: number | string | null, unit: string | null) => string = (value, unit) =>
    typeof value === 'number' ? valueTextOf(value, unit) : String(value),
  vocabulary: MarketAnalysisReadableNames = emptyAnalysisModelVocabulary
): string {
  const fact = baseline.fact
  const currentValue = numberValue(fact)
  const name = newsReadingLabelOf(fact, vocabulary)
  const when = typeof fact.observedAt === 'string' ? instantTextOf(fact.observedAt) : undefined
  // 非数值读数（如「持仓与费率组合态 = neutral」）也要走调用方的写法：状态词得翻成人话。
  const current = currentValue === undefined
    ? (fact.value === null ? name : `${name} = ${formatValue(fact.value as string, fact.unit)}`)
    : `${name} = ${formatValue(currentValue, fact.unit)}${when === undefined ? '' : `（${when}）`}`
  if (baseline.previous === undefined || baseline.delta === undefined || baseline.gapMs === undefined) return current
  const previousAt = instantTextOf(baseline.previous.observedAt)
  const gap = newsReadingGapTextOf(baseline.gapMs, language)
  const previous = `上一期 ${formatValue(baseline.previous.value, baseline.previous.unit)}（${previousAt}，间隔 ${gap}）`
  // 差值那一截的加号由这里加，格式化自带的加号先去掉（否则写成 `++1.08%`）。
  const deltaText = formatValue(baseline.delta, fact.unit).replace(/^\+/u, '')
  // 差值带符号：读者扫一眼要能分出是放大还是缩小（0 不带符号）。
  const delta = `变动 ${baseline.delta > 0 ? `+${deltaText}` : deltaText}`
  return `${current}｜${previous}｜${delta}`
}
