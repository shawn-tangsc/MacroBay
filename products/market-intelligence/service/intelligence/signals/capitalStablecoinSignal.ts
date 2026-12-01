import type { CapitalConditionsSnapshotResult } from '../../../contracts/intelligenceQueryContracts'
import type { ModuleSignal, SignalCadence, SignalSeverity } from '../../../contracts/moduleSignal'
import { buildSignalDedupeKey, isModuleSignal, moduleSignalPolicy } from '../../../contracts/moduleSignal'
import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import { netFlowForWindow, type StablecoinSeriesRow } from '../../../contracts/stablecoinDailySeries'
import {
  decideStablecoinTriggers,
  stablecoinTriggerPolicy,
  type StablecoinFiveDayCumulative,
  type StablecoinTriggerHit,
  type StablecoinTriggerRuleId
} from '../analysis/stablecoinTriggerPolicy'
import { withRuleWindow, type ModuleSignalProducer } from './moduleSignalQuery'

/**
 * 资金面（稳定币总量与净流）什么时候叫醒一次分析：把判定函数的结果组装成模块信号。
 *
 * 三件事分得很清，谁都不许替谁做决定：
 *
 * - **阈值**只住在 `analysis/stablecoinTriggerPolicy.ts`。这个文件里一个数字都不出现，
 *   出现第二个 0.5% 就是两份口径，改一处另一处不会报错。
 * - **净流与百分比**只住在 `contracts/stablecoinDailySeries.ts`（`netFlowForWindow`）。
 *   5 日累计也调它，不在这里求和；窗口根数的判据因此也只有一份。
 * - **去重桶**走契约的 `buildSignalDedupeKey`，桶是「数据所属的那一天」，
 *   不是「这一轮采集的时刻」：深夜落库的一根柱，仍然是昨天那根柱。
 *
 * `readiness: 'unavailable'` 是如实的结果，不是失败：昨天才有 4 根柱、而 7 日窗口要 8 根，
 * 诚实的话就是「还不够」，绝不让四天穿上一件七天名的衣服。
 *
 * 资金面信号**不上卡片**（今天的口径）：它只走「信号 → 扫描 → 分析」，牌子是 ETF 那条的事。
 */

export type CapitalStablecoinRule = Readonly<{
  ruleId: StablecoinTriggerRuleId
  /** 这条规则要几天的读数才算成立（覆盖分母）。 */
  requiredDays: number
  /** 判据的窗口天数，用来给账本读回窗口；与 `requiredDays` 同值，分开写是为了不让两件事共用一个名字。 */
  windowDays: number
}>

export const capitalStablecoinSignalPolicy = Object.freeze({
  moduleId: 'capital',
  /**
   * 日历日：稳定币的序列是**每天都有**的完整 UTC 日（周末也不休），不是交易所交易日。
   * 用 `trading-day` 会让「7 天」在跨周末时被读成 7 个交易日、实际跨了 9 个日历日。
   */
  cadence: Object.freeze({ kind: 'calendar-day' }) satisfies SignalCadence,
  rules: Object.freeze([
    Object.freeze({ ruleId: 'stablecoin-daily-jump' as StablecoinTriggerRuleId, requiredDays: 1, windowDays: 1 }),
    Object.freeze({ ruleId: 'stablecoin-flow-7d' as StablecoinTriggerRuleId, requiredDays: 7, windowDays: 7 }),
    /**
     * 翻转要判**两个** 5 日窗口（今天与前一日），每个窗口各要 6 根柱（5 个日差 + 起点那天），
     * 两天重叠一根，所以合计 **7 根柱 = 6 个可用日差**——比 `windowDays` 多一天。
     *
     * 6 根柱那一档是「判不了」，不是「没翻转」：只够算今天的 5 日窗口，算不出前一天的，
     * 于是必须报 `unavailable 5/6`。早先写成 5 时，6 根柱会被当成「窗口齐全但没触发」，
     * 一条信号都不产出——读者与日志看到的都是「什么都没发生」，那是「拿不到」被画成了「没有」。
     */
    Object.freeze({ ruleId: 'stablecoin-direction-flip' as StablecoinTriggerRuleId, requiredDays: 6, windowDays: 5 })
  ]) satisfies readonly CapitalStablecoinRule[]
})

/** 一条规则要几天的读数；规则外的 id 返回 `undefined`（不猜一个默认值）。 */
export function capitalRuleWindowDays(ruleId: string): number | undefined {
  return capitalStablecoinSignalPolicy.rules.find((rule) => rule.ruleId === ruleId)?.windowDays
}

/**
 * 把一份资金面快照变成 0–3 条模块信号。
 *
 * 每条规则三种结局，都不许合并：
 * - 命中 → `available`，带上触发它的读数与覆盖数；
 * - 窗口不够 → `unavailable`，**只写覆盖数**，一个读数都不写（拿不到时给数字就是猜）；
 * - 窗口够、但没过线 → 什么都不产出（安静不是信号，也不需要一条「我判过」的行）。
 */
export function buildCapitalStablecoinSignals(
  result: CapitalConditionsSnapshotResult,
  asOf: string
): readonly ModuleSignal[] {
  const rows: readonly StablecoinSeriesRow[] = result.state === 'available' ? result.coreStablecoins.dailyFlows ?? [] : []
  const observedAt = signalInstant(rows, asOf)
  if (observedAt === undefined) return Object.freeze([])

  // 一根柱是一个「时点」，差值才是「一天」：N 天窗口要 N+1 根柱，所以可用的天数永远是 rows-1。
  const usableDays = Math.max(0, rows.length - 1)
  const hits = result.state === 'available' ? hitsFor(result, rows) : []

  const signals: ModuleSignal[] = []
  for (const rule of capitalStablecoinSignalPolicy.rules) {
    const hit = hits.find((candidate) => candidate.ruleId === rule.ruleId)
    if (hit !== undefined) {
      const signal = buildSignal({
        rule,
        observedAt,
        severity: stablecoinTriggerPolicy.severity,
        readiness: 'available',
        values: availableValues(rule, hit)
      })
      if (signal) signals.push(signal)
      continue
    }
    if (usableDays < rule.requiredDays) {
      const signal = buildSignal({
        rule,
        observedAt,
        severity: 'low',
        readiness: 'unavailable',
        values: { coveredDays: usableDays, requiredDays: rule.requiredDays }
      })
      if (signal) signals.push(signal)
    }
  }
  return Object.freeze(signals)
}

/**
 * 读不到这一路时的三条 `unavailable`。
 *
 * 与「安静」不是一件事：给一个空列表，牌子与分析都只剩「没事」，读者会把「不知道」读成「没有」。
 * 覆盖写 0/N 是如实的分母——一行都没有时它确实是 0。
 */
export function capitalStablecoinUnavailableSignals(asOf: string): readonly ModuleSignal[] {
  return buildCapitalStablecoinSignals(
    { state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' },
    asOf
  )
}

/**
 * 这一路的生产者：问卡片正在画的那份快照，不自己去拉源。
 *
 * 与卡片读同一份快照，是「牌子、提醒、AI 闸门读同一个数」这句话的实现方式：
 * 另开一条读源路径，就会出现「卡片说 −0.6%、信号说 −0.4%」这种没人能解释的差。
 */
export function createCapitalStablecoinSignalQuery(deps: Readonly<{
  readSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
}>): ModuleSignalProducer {
  return {
    async query(input): Promise<readonly SignalWithWindow[]> {
      // `try` 只包**读**这一步：读炸了是「读不到」，该出三条 `unavailable`；
      // 组装炸了是我们的程序错误，让它抛出去、由上层的按腿兜底记日志——
      // 把编程错误伪装成「这一路读不到」，等于以后再也查不出它。
      let result: CapitalConditionsSnapshotResult | undefined
      try {
        result = await deps.readSnapshot({ asOf: input.asOf })
      } catch {
        result = undefined
      }
      const signals = result === undefined
        ? capitalStablecoinUnavailableSignals(input.asOf)
        : buildCapitalStablecoinSignals(result, input.asOf)
      return signals.flatMap((signal) => {
        const days = capitalRuleWindowDays(signal.ruleId)
        return days === undefined ? [] : withRuleWindow([signal], days)
      })
    }
  }
}

/** 判定只跑一次：三条规则读同一份快照，各判各的。 */
function hitsFor(result: Extract<CapitalConditionsSnapshotResult, { state: 'available' }>, rows: readonly StablecoinSeriesRow[]): readonly StablecoinTriggerHit[] {
  const core = result.coreStablecoins
  const fiveDay = fiveDayCumulative(rows)
  return decideStablecoinTriggers({
    currentUsd: core.currentUsd,
    ...(core.change1dUsd === undefined ? {} : { change1dUsd: core.change1dUsd }),
    ...(core.change1dPercent === undefined ? {} : { change1dPercent: core.change1dPercent }),
    ...(core.change7dUsd === undefined ? {} : { change7dUsd: core.change7dUsd }),
    ...(core.change7dPercent === undefined ? {} : { change7dPercent: core.change7dPercent }),
    ...(fiveDay === undefined ? {} : { fiveDay })
  })
}

/**
 * 5 日累计：当天用整段序列算，前一天把最后一根切掉再算。
 *
 * 两次都走 `netFlowForWindow`——这里**不出现任何求和**。窗口不够时两边都返回 `undefined`，
 * 于是判定函数拿不到 5 日读数，翻转那条自然不判（而不是拿一个 0 去冒充）。
 */
function fiveDayCumulative(rows: readonly StablecoinSeriesRow[]): StablecoinFiveDayCumulative | undefined {
  const current = netFlowForWindow(rows, 5)
  const previous = netFlowForWindow(rows.slice(0, -1), 5)
  if (current === undefined || previous === undefined) return undefined
  return Object.freeze({
    netFlowUsd: current.netFlowUsd,
    percent: current.percent,
    previousNetFlowUsd: previous.netFlowUsd
  })
}

function availableValues(rule: CapitalStablecoinRule, hit: StablecoinTriggerHit): Readonly<Record<string, number>> {
  const thresholds = thresholdsFor(rule.ruleId, hit.direction)
  return Object.freeze({
    // 命中就意味着窗口在（读数是从这条序列派生的），覆盖按分母写满。
    coveredDays: rule.requiredDays,
    requiredDays: rule.requiredDays,
    currentUsd: hit.readings.currentUsd,
    // 方向只有两个取值，用 ±1 记：账本与复核要看「往哪边」，而契约的 values 只收数字。
    direction: hit.direction === 'inflow' ? 1 : -1,
    ...(hit.readings.netFlowUsd === undefined ? {} : { netFlowUsd: hit.readings.netFlowUsd }),
    ...(hit.readings.percent === undefined ? {} : { percent: hit.readings.percent }),
    // 判定那一刻用的是哪把尺、当时的读数是多少。阈值会变，事后要能念「−1.8% 超过 −1.5%」，
    // 就得把它写在这一行里；读侧现取 policy 会把今天的答案印在昨天的行上。
    // 键名自带单位与方向（`Pct` 是百分点、`Usd` 是美元，符号表示流出为负），
    // 因为 values 是一张扁平数字表，`-1` 不带后缀时读者分不清是哪一种。
    // **成对写**：没有对应的读数就不写那把尺——半对（有阈值没实测）会被念成「比 0」，
    // 而翻转那条本来就不设美元门槛（文档 §3.2 R4），`observedUsd` 落单同样没有意义。
    ...(thresholds?.pct !== undefined && hit.readings.percent !== undefined
      ? { thresholdPct: thresholds.pct, observedPct: hit.readings.percent }
      : {}),
    ...(thresholds?.usd !== undefined && hit.readings.netFlowUsd !== undefined
      ? { thresholdUsd: thresholds.usd, observedUsd: hit.readings.netFlowUsd }
      : {})
  })
}

/**
 * 这条规则、这个方向，当时用的是哪把尺。**只读 policy**——在调用处写字面量就是第二份阈值。
 *
 * 翻转那条只返回到百分点：它的判据是「符号翻转 **且** 幅度 ≥ 1%」，**不设绝对兜底**
 * （文档 §3.2 R4）。所以这里不给 `usd`：写一个 0 或一个数，都会被念成「有一个美元门槛」。
 */
function thresholdsFor(
  ruleId: StablecoinTriggerRuleId,
  direction: StablecoinTriggerHit['direction']
): Readonly<{ pct: number; usd?: number }> | undefined {
  const { dailyJump, flow7d, directionFlip } = stablecoinTriggerPolicy
  const outflow = direction === 'outflow'
  if (ruleId === 'stablecoin-daily-jump') {
    return { pct: outflow ? dailyJump.outflowPercent : dailyJump.inflowPercent, usd: outflow ? dailyJump.outflowUsd : dailyJump.inflowUsd }
  }
  if (ruleId === 'stablecoin-flow-7d') {
    return { pct: outflow ? flow7d.outflowPercent : flow7d.inflowPercent, usd: outflow ? flow7d.outflowUsd : flow7d.inflowUsd }
  }
  if (ruleId === 'stablecoin-direction-flip') {
    // 幅度是正数；按方向取符号，才能与 `observedPct` 直接比大小（−2.6 ≤ −1）。
    const magnitude = directionFlip.minimumMagnitudePercent
    return { pct: outflow ? -magnitude : magnitude }
  }
  return undefined
}

function buildSignal(input: Readonly<{
  rule: CapitalStablecoinRule
  observedAt: string
  severity: SignalSeverity
  readiness: 'available' | 'unavailable'
  values: Readonly<Record<string, number>>
}>): ModuleSignal | undefined {
  const dedupeKey = buildSignalDedupeKey({
    moduleId: capitalStablecoinSignalPolicy.moduleId,
    ruleId: input.rule.ruleId,
    // 稳定币是全场读数，没有单只资产：`null` 是事实，不是「没填」。
    asset: null,
    observedAt: input.observedAt,
    cadence: capitalStablecoinSignalPolicy.cadence
  })
  if (dedupeKey === undefined) return undefined
  const signal = Object.freeze({
    version: moduleSignalPolicy.version,
    moduleId: capitalStablecoinSignalPolicy.moduleId,
    ruleId: input.rule.ruleId,
    asset: null,
    severity: input.severity,
    observedAt: input.observedAt,
    cadence: capitalStablecoinSignalPolicy.cadence,
    values: input.values,
    dedupeKey,
    readiness: input.readiness,
    triggerOwner: 'module-signal'
  }) satisfies ModuleSignal
  // 出门前过一遍契约检查：拼错一个形状，牌子会空着，而没有任何地方会红。
  return isModuleSignal(signal) ? signal : undefined
}

/**
 * 信号说的是**数据所属的那一天**，不是这一轮采集的时刻。
 *
 * 一根柱可能在深夜 23:58Z 才落库，它描述的仍是那天；拿抓取时刻当桶，同一份数据会在两个桶里
 * 各叫一次分析。没有数据日时（读不到、序列空）才退回查询时刻——那一条本来就不是「某天的读数」，
 * 它说的是「这一轮没读到」。
 */
function signalInstant(rows: readonly StablecoinSeriesRow[], asOf: string): string | undefined {
  let latest: string | undefined
  for (const row of rows) {
    if (!tradingDatePattern.test(row.tradingDate)) continue
    if (latest === undefined || row.tradingDate > latest) latest = row.tradingDate
  }
  if (latest !== undefined) return canonicalDayInstant(latest)
  return isCanonicalSignalInstant(asOf) ? asOf : undefined
}

const tradingDatePattern = /^\d{4}-\d{2}-\d{2}$/

function canonicalDayInstant(tradingDate: string): string | undefined {
  if (!tradingDatePattern.test(tradingDate)) return undefined
  const instant = `${tradingDate}T00:00:00.000Z`
  return new Date(instant).toISOString() === instant ? instant : undefined
}

function isCanonicalSignalInstant(value: string): boolean {
  if (!moduleSignalPolicy.canonicalUtcMillisPattern.test(value)) return false
  return new Date(value).toISOString() === value
}
