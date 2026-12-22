import type { ModuleSignal, SignalCadence, SignalSeverity } from '@capabilities/shared-contracts'

/** 本包只生产 `etf-flows` 这一种模块的信号：把 moduleId 收成字面量，产品那份闭集类型可直接接收。 */
type EtfSignal = ModuleSignal<'etf-flows'>
import { buildSignalDedupeKey, moduleSignalContract } from '@capabilities/shared-contracts'
import { etfFlowAnomalyPolicy } from '../contracts/etfFlows'
import { areConsecutiveUsEquityTradingDays } from '@capabilities/event-watch/browser'

/**
 * 资金流异常规则：这段时间的净流相对**它自己的常态**有多极端。
 *
 * 规则只拥有三件事，其余全部来自合同：
 * - 它读哪段窗口（{@link etfFlowAnomalyPolicy.windowDays} 个连续交易日）与哪段基线；
 * - 倍数到哪一档（中／高），以及加速度那一条；
 * - 一条信号怎么从一段完整的窗口造出来。
 *
 * 求和、去重桶、窗口单位、覆盖检查都在 `contracts` 里，第二个读者不可能对「三天」有另一种理解。
 *
 * 为什么不是绝对值（2026-11-28 用户定）：同一条 −1 亿的线，在单边流出期几乎每天成立（库内
 * 22 个交易日里 BTC 有 19 个三日窗口过线、账本 10 行全是 high），在平稳期却几个月不出现一次。
 * 过线率 95% 的判据描述的是状态，不是异常。倍数法能区分「一直在流」与「突然放大」。
 *
 * `readiness: 'unavailable'` 是**真实结论**，不是失败：可能只有两天流水、可能基线还没攒够、
 * 也可能中间缺了一个交易日。三种情况一个金额都不写——拿不到时给数字就是猜。
 */

/** One asset's daily ETF flows, already ordered as the source delivers them. */
export type EtfFlowRows = readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt: string }>[]

export const etfFlowAnomalySignalPolicy = Object.freeze({
  moduleId: 'etf-flows',
  ruleId: 'etf-flow-anomaly',
  cadence: Object.freeze({ kind: 'trading-day' }) satisfies SignalCadence
} as const)

/**
 * 一个交易日要静置多久才算定稿。
 *
 * ETF 的日净流不是收盘那一刻就齐的：发行商在收盘后陆续补报，同一交易日的数字会在第二天
 * 的数小时里继续变。11-05 那天早上读到 −$14M、四小时后变成 −$411.9M，就是补报还在进行。
 * 拿没定稿的那天去判窗口，规则会在盘中点一次火、定稿后再点一次，读者看到「同一件事、
 * 数字从 3.7 亿跳到 7.7 亿」。所以判据是：**只判已经静置满一天的交易日**。
 *
 * 代价说清楚：一条当日流入的提醒会比数据到货晚。这是「数字必须是定稿值」的直接代价，
 * 不折中——盘中报一次再改口，等于没有报。
 *
 * **为什么是 30 小时，不是 24**：美股收盘 21:00Z，发行商补报还会持续数小时；实测 11-05 的数
 * 在 +28 小时仍在变（−$14M → −$411.9M）。24 小时已经实锤不够，30 小时 = 收盘后 9 小时余量。
 * 起算点是**交易日 00:00Z**，不是收盘时刻——两者差 21 小时，会得到两个不同结果。
 * 这是**代理判据**，不是发行商的定稿标记：满 30 小时仍可能变，所以判过之后若再变，
 * 由刷新路径记一条 `MI_ETF_SETTLED_REVISION`（见 `etfSettledRevision`），不静默。
 */
export const etfFlowSettlePolicy = Object.freeze({
  settleMs: 30 * 60 * 60 * 1_000
})

/**
 * 最新已定稿交易日离 `asOf` 最多还能有多久，超过就不判。
 *
 * 静置管的是「这一天够不够旧」，这里管的是「这套数还够不够新」：源断更一个月时，最后那几天
 * 永远静置满了，倍数照样算得出来，于是牌子会拿着一个月前的窗口报「异常」。30 小时静置 + 长周末
 * 最坏约五天，六天既不误报、又能挡住僵尸源。这是**上界，不是门槛**——不放宽，也不拿它当「多久
 * 算旧」的口径去调阈值。
 */
export const etfFlowFreshnessPolicy = Object.freeze({
  maximumStaleDays: 6
})

const DAY_MS = 24 * 60 * 60 * 1_000

/** 只留静置满 {@link etfFlowSettlePolicy.settleMs} 的交易日；乱序或坏日期一律不判。 */
export function settledEtfFlowRows(rows: EtfFlowRows, asOf: string): EtfFlowRows {
  const asOfMs = Date.parse(asOf)
  if (!Number.isFinite(asOfMs)) return []
  return rows.filter(row => {
    const dayMs = Date.parse(`${row.tradingDate}T00:00:00.000Z`)
    return Number.isFinite(dayMs) && asOfMs - dayMs >= etfFlowSettlePolicy.settleMs
  })
}

export type EtfFlowAnomalySignalInput = Readonly<{
  asset: 'btc' | 'eth'
  rows: EtfFlowRows
  /** The instant the reading is for. Never the instant this function ran. */
  asOf: string
}>

/**
 * Builds the anomaly signal for one asset, or `undefined` when there is nothing to say.
 *
 * Four outcomes, and they are different on purpose:
 * - no settled row at all → `undefined`: there is no day to describe, so there is nothing to bucket;
 * - a window that is short or not consecutive, or a baseline that is not deep enough →
 *   `readiness: 'unavailable'`, no amounts, because the rule has not been given a window to judge;
 * - a well-formed window that does not reach the threshold → `undefined`: a quiet stretch is not a
 *   signal;
 * - a well-formed window that reaches it → a `medium`/`high` signal.
 */
export function buildEtfFlowAnomalySignal(input: EtfFlowAnomalySignalInput): EtfSignal | undefined {
  const settled = settledEtfFlowRows(input.rows, input.asOf)
  if (settled.length === 0) return undefined
  const rows = [...settled].sort((left, right) => left.tradingDate.localeCompare(right.tradingDate))
  const observedAt = canonicalTradingDayInstant(rows.at(-1)!.tradingDate)
  if (!observedAt) return undefined
  const dedupeKey = buildSignalDedupeKey({
    moduleId: etfFlowAnomalySignalPolicy.moduleId,
    ruleId: etfFlowAnomalySignalPolicy.ruleId,
    asset: input.asset,
    observedAt,
    cadence: etfFlowAnomalySignalPolicy.cadence
  })
  if (!dedupeKey) return undefined
  const context = { observedAt, dedupeKey, signature: { asset: input.asset, rows: [], asOf: input.asOf } }

  // 源不再更新时，最后那几天永远是「静置满」的：倍数照样算得出来，但那是一个月前的窗口。
  // 判读不到，而不是把旧窗口当成今天的读数——「拿不到」不许画成「没事」。
  // 「六天」是自然日之差，按 UTC 日期算：交易日 00:00Z 到当天的 06:00Z 仍是同一天差 6，
  // 不因为多了六小时就变成七天。毫秒差会把边界算错一次。
  const stalenessDays = utcDateDifference(observedAt, input.asOf)
  if (stalenessDays !== undefined && stalenessDays > etfFlowFreshnessPolicy.maximumStaleDays) {
    return unavailable(0, context)
  }

  // A duplicate trading date is ambiguous (which revision wins?); fail closed rather than merging.
  // 覆盖写 0：有了重复行，任何「连续几行」的说法都不成立。
  if (new Set(rows.map(row => row.tradingDate)).size !== rows.length) return unavailable(0, context)

  const windowRows = rows.slice(-etfFlowAnomalyPolicy.windowDays)
  // 覆盖天数是**从最新一天往回数的连续交易日**，不是一个被补齐的 3：中间缺一天时它是 1，不是 3。
  const coveredDays = consecutiveTailLength(windowRows)
  if (windowRows.length < etfFlowAnomalyPolicy.windowDays || coveredDays < etfFlowAnomalyPolicy.windowDays) {
    return unavailable(coveredDays, context)
  }

  // 基线取窗口之前的那一段，不含被判的三天：拿被判的三天去估「常态」，极端值会把自己稀释掉。
  const baselineRows = rows.slice(-(etfFlowAnomalyPolicy.windowDays + etfFlowAnomalyPolicy.baselineDays), -etfFlowAnomalyPolicy.windowDays)
  const baselineUsd = medianAbsoluteFlow(baselineRows)
  if (baselineRows.length < etfFlowAnomalyPolicy.minimumBaselineDays || baselineUsd === undefined || baselineUsd <= 0) {
    return unavailable(coveredDays, context)
  }

  const cumulativeNetFlowUsd = normalizeZero(windowRows.reduce((sum, row) => sum + row.netFlowUsd, 0))
  const multiple = normalizeZero(cumulativeNetFlowUsd / baselineUsd)
  const singleDayNetFlowUsd = normalizeZero(windowRows.at(-1)!.netFlowUsd)
  const singleDayMultiple = normalizeZero(singleDayNetFlowUsd / baselineUsd)
  const threeDayBreach = Math.abs(multiple) >= etfFlowAnomalyPolicy.mediumMultiple
  const accelerationBreach = Math.abs(singleDayMultiple) >= etfFlowAnomalyPolicy.accelerationMultiple
  // 三天没到门槛、单日却放大到基线 2 倍：加速度自己就是一次异常。
  if (!threeDayBreach && !accelerationBreach) return undefined
  const severity = severityFor(Math.max(Math.abs(multiple), Math.abs(singleDayMultiple)))

  const values = Object.freeze({
    cumulativeNetFlowUsd,
    baselineUsd,
    multiple,
    // 门槛写成金额，读的人不用自己乘：它由基线算出来，不是第二个常量。
    thresholdUsd: normalizeZero(baselineUsd * etfFlowAnomalyPolicy.mediumMultiple),
    singleDayNetFlowUsd,
    singleDayMultiple,
    windowDays: etfFlowAnomalyPolicy.windowDays,
    coveredDays,
    requiredDays: etfFlowAnomalyPolicy.windowDays
  })
  return build({ values, observedAt, dedupeKey, severity, readiness: 'available', input })
}

/**
 * 这一路读不到时，两个资产各出一条 `unavailable` 信号。
 *
 * 与「安静」不是一件事：安静是根本没有信号，读不到是「不知道有没有」。给一个空列表，牌子就
 * 只能消失，读者会把它读成「没事」——这正是要防的那句话。覆盖写 0/3 是如实的分母：契约要求
 * 求和的规则必须交代分母，一行都没有时它确实是 0。这里**不写任何读数**，拿不到时给数字就是猜。
 */
export function etfFlowAnomalyUnavailableSignals(asOf: string): readonly EtfSignal[] {
  return Object.freeze((['btc', 'eth'] as const)
    .map(asset => unavailableSignal(asset, asOf))
    .filter((signal): signal is EtfSignal => signal !== undefined))
}

function unavailableSignal(asset: 'btc' | 'eth', asOf: string): EtfSignal | undefined {
  const dedupeKey = buildSignalDedupeKey({
    moduleId: etfFlowAnomalySignalPolicy.moduleId,
    ruleId: etfFlowAnomalySignalPolicy.ruleId,
    asset,
    observedAt: asOf,
    cadence: etfFlowAnomalySignalPolicy.cadence
  })
  if (!dedupeKey) return undefined
  // 0 行：整源读不到。与「只有两天」一样，只写分母，不写金额。
  return build({
    values: { coveredDays: 0, requiredDays: etfFlowAnomalyPolicy.windowDays },
    observedAt: asOf,
    dedupeKey,
    severity: 'low',
    readiness: 'unavailable',
    input: { asset, rows: [], asOf }
  })
}

/**
 * How bad this window is. `>=` on each boundary means exactly 2.5× is already a signal and exactly
 * 4× is already high — the boundary is the rule, and it must not depend on float luck.
 */
function severityFor(effectiveMultiple: number): SignalSeverity {
  return effectiveMultiple >= etfFlowAnomalyPolicy.highMultiple ? 'high' : 'medium'
}

/**
 * 从最新一天往回数，连续交易日有多少天（最多到窗口长度）。
 *
 * 这就是「中间缺一天不许凑满」的判据：周末与节假日不算缺口（交易日历的规则），但两个相邻的
 * 交易日如果中间还有一个本该开市的日子，它就不是连续的。
 */
function consecutiveTailLength(windowRows: EtfFlowRows): number {
  for (let length = windowRows.length; length >= 2; length -= 1) {
    const tail = windowRows.slice(-length)
    if (areConsecutiveUsEquityTradingDays(tail.map(row => row.tradingDate))) return length
  }
  return Math.min(windowRows.length, 1)
}

/** 基线：过去 `baselineDays` 个交易日「单日净流绝对值」的中位数。零值不是常态，全零不可比。 */
function medianAbsoluteFlow(rows: EtfFlowRows): number | undefined {
  if (rows.length === 0) return undefined
  const values = rows.map(row => Math.abs(row.netFlowUsd)).sort((left, right) => left - right)
  const middle = Math.floor(values.length / 2)
  const median = values.length % 2 === 1
    ? values[middle]!
    : (values[middle - 1]! + values[middle]!) / 2
  return Number.isFinite(median) ? median : undefined
}

function build(input: Readonly<{
  values: Readonly<Record<string, number>>
  observedAt: string
  dedupeKey: string
  severity: SignalSeverity
  readiness: 'available' | 'unavailable'
  input: EtfFlowAnomalySignalInput
}>): EtfSignal | undefined {
  const signal = Object.freeze({
    version: moduleSignalContract.version,
    moduleId: etfFlowAnomalySignalPolicy.moduleId,
    ruleId: etfFlowAnomalySignalPolicy.ruleId,
    asset: input.input.asset,
    severity: input.severity,
    observedAt: input.observedAt,
    cadence: etfFlowAnomalySignalPolicy.cadence,
    values: input.values,
    dedupeKey: input.dedupeKey,
    readiness: input.readiness,
    triggerOwner: 'module-signal'
  }) satisfies EtfSignal
  // The contract check runs on the way out, not only in tests: a rule that publishes a shape the
  // reader refuses would leave the chip blank with nothing failing.
  return signal
}

/** 这一路有行但窗口不成立时的同一条 unavailable 信号（缺窗／不连续／基线不足共用）。 */
function unavailable(coveredDays: number, context: Readonly<{
  observedAt: string
  dedupeKey: string
  signature: EtfFlowAnomalySignalInput
}>): EtfSignal | undefined {
  return build({
    values: {
      windowDays: etfFlowAnomalyPolicy.windowDays,
      coveredDays: Math.max(0, Math.min(coveredDays, etfFlowAnomalyPolicy.windowDays)),
      requiredDays: etfFlowAnomalyPolicy.windowDays
    },
    observedAt: context.observedAt,
    dedupeKey: context.dedupeKey,
    severity: 'low',
    readiness: 'unavailable',
    input: context.signature
  })
}

/** 两个时刻相差几个 UTC 自然日（按日历日，不按毫秒）；读不出来时 `undefined`。 */
function utcDateDifference(from: string, to: string): number | undefined {
  const fromMs = Date.parse(from)
  const toMs = Date.parse(to)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return undefined
  return Math.floor(toMs / DAY_MS) - Math.floor(fromMs / DAY_MS)
}

/** `-0` 不是合法读数（契约拒收），求和、除法都会产出它，所以统一在这里归一。 */
function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value
}

/** The UTC midnight of a trading date, so the signal's instant is the day it describes. */
function canonicalTradingDayInstant(tradingDate: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tradingDate)) return undefined
  const parsed = Date.parse(`${tradingDate}T00:00:00.000Z`)
  if (!Number.isFinite(parsed)) return undefined
  return new Date(parsed).toISOString().slice(0, 10) === tradingDate ? `${tradingDate}T00:00:00.000Z` : undefined
}
