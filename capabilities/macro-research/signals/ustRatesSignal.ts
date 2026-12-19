import {
  buildSignalDedupeKey, isCanonicalSignalTime, moduleSignalContract, withRuleWindow,
  type ModuleSignal, type ModuleSignalProducer, type SignalCadence, type SignalSeverity
} from '@capabilities/shared-contracts'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import type { PolicyPathContextRead } from '../policy-path/policyPathQueryService'
import {
  decideCurveShift, decidePolicyPathRepricing, ustRatesTriggerPolicy,
  type UstRatesCurveArm, type UstRatesCurveReading, type UstRatesDecision, type UstRatesPair, type UstRatesPathReading, type UstRatesRuleId
} from '../analysis/ustRatesTriggerPolicy'
import { tradingSessionsBehind } from '@capabilities/event-watch/browser'

/**
 * 国债曲线与利率路径这两条腿的生产者：把**现成的读数**排成 0–2 条模块信号。
 *
 * 三件事分得很清，位置也都是有理由的：
 *
 * - **阈值与严重度**只住在 `analysis/ustRatesTriggerPolicy.ts`。这个文件一个阈值数字都不出现。
 * - **读数**来自产品已经在读的两个口：`queryMacroRatesSnapshot`（市场状态那块画的日频曲线，含
 *   10Y−2Y 利差）与 `queryPolicyPath`（政策路径卡的盘口概率）。另开一条读源就会让牌子和卡片各说
 *   一个数。
 * - **去重**走契约的 `buildSignalDedupeKey`，桶是「读数所属的那一天」：曲线按交易日、路径按观测
 *   所属的 UTC 日。所以同一天多扫一次不产出第二份，休市没有新收盘也天然不产出——不需要调用方
 *   再挡一次。
 *
 * 两条规则共用一个模块 id（`ust-rates`，用户 2026-12-06 拍板不拆模块），规则 id 分开：
 * `signal.ust-rates.curve-shift` / `signal.ust-rates.policy-path-repricing`。读者仍看得出这次是
 * 曲线还是路径，而额度、徽记、账本分组仍是一份。
 */
export type UstRatesRule = Readonly<{
  ruleId: UstRatesRuleId
  cadence: SignalCadence
}>

export const ustRatesSignalPolicy = Object.freeze({
  moduleId: ustRatesTriggerPolicy.moduleId,
  rules: Object.freeze([
    /** 曲线是交易所交易日的官方收盘：一个交易日一个桶，周末与假期没有新行也就没有新桶。 */
    Object.freeze({ ruleId: 'curve-shift' as const, cadence: Object.freeze({ kind: 'trading-day' } as const) }),
    /**
     * 路径是盘口观测（一天多次）：桶按观测所属的那个 UTC 日。判的是滚动 24 小时，不是日历日
     * ——周一比上周五在盘口上是一个假的三天变动（阈值口径）。
     */
    Object.freeze({ ruleId: 'policy-path-repricing' as const, cadence: Object.freeze({ kind: 'calendar-day' } as const) })
  ]) satisfies readonly UstRatesRule[]
})

/** `seriesId` 是 FRED 的代码：快照按它指认曲线上的档位，品种名在存储里是另一套。 */
const CURVE_SERIES = Object.freeze({ '2y': 'DGS2', '10y': 'DGS10', 'real-10y': 'DFII10' } as const)
/** 快照里算好的那一条利差（10Y−2Y）。这里只读，不再自己减一遍。 */
const CURVE_SPREAD_KEY = 'us10y-minus-us2y'

/**
 * 曲线这一路的读数：快照 → 四支「最近两日」。
 *
 * 一条腿的窗口只有一天时 `previous` 缺席，判定那边会说 `no-baseline`——那正是「读到了但没法比」。
 */
export function curveReadingOf(snapshot: MacroRatesSnapshot | undefined, asOf: string): UstRatesCurveReading | { state: 'read-failed' } | { state: 'no-new-reading' } {
  if (snapshot === undefined) return { state: 'read-failed' }
  if (snapshot.state === 'unavailable') return { state: 'read-failed' }
  const arms: Partial<Record<UstRatesCurveArm, UstRatesPair>> = {}
  for (const [arm, seriesId] of Object.entries(CURVE_SERIES) as readonly [UstRatesCurveArm, string][]) {
    const reading = snapshot.readings.find((candidate) => candidate.seriesId === seriesId)
    const pair = reading ? lastPair(reading.window) : undefined
    if (pair) arms[arm] = pair
  }
  const spread = snapshot.spreads.find((candidate) => candidate.key === CURVE_SPREAD_KEY)
  const spreadPair = spread ? lastPair(spread.window) : undefined
  if (spreadPair) arms.spread = spreadPair
  if (Object.keys(arms).length === 0) return { state: 'no-new-reading' }
  /**
   * 源滞后要**具名**，不许静默（2026-12-08 用户问「利率应该比 CPI 早啊」的真答案：不是规则没跑，
   * 是 FRED 自己的日收盘还没发到那一天）。
   *
   * 判据用交易日，不用自然日：FRED 的日收盘是 **T+1** 发布，所以「最新一条落后一个交易日」是正常的
   * （周末与假期也落在这里）；落后**两个及以上**才是它没按自己的节拍发。这样既不会每逢周末误报，
   * 也不会在一周不更新时一声不吭。
   */
  const behind = tradingSessionsBehind(`${newestDay({ arms })}T00:00:00.000Z`, asOf)
  if (behind !== undefined && behind >= 2) return { state: 'no-new-reading' }
  return { arms }
}

/**
 * 路径这一路的读数：政策路径卡那份读数 → 判定要的那几个数。
 *
 * `disabled` 与 `unavailable` 分开（读口已经分好）：读者自己关掉的源不出信号，也不该被当成缺口。
 */
export function pathReadingOf(read: PolicyPathContextRead):
  | Readonly<{ state: 'available'; reading: UstRatesPathReading }>
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'unavailable' }> {
  if (read.state === 'disabled') return { state: 'disabled' }
  if (read.state !== 'available') return { state: 'unavailable' }
  const probability = read.reading.probability
  if (probability === undefined) return { state: 'unavailable' }
  return {
    state: 'available',
    reading: {
      observedAt: probability.asOf,
      leading: { outcome: probability.outcome, probability: probability.value },
      ...(probability.changeInPp24h === undefined ? {} : { changeInPp24h: probability.changeInPp24h }),
      ...(probability.expectationChange24hBp === undefined ? {} : { expectationChange24hBp: probability.expectationChange24hBp }),
      ...(probability.comparison?.day === undefined ? {} : { baselineDistribution: probability.comparison.day })
    }
  }
}

/**
 * 两份读数 → 0–2 条模块信号。
 *
 * 一条规则最多一条：判定本来就是「三条合成一条」，返回数组里同一个 `ruleId` 出现两次就是 bug。
 */
export function buildUstRatesSignals(input: Readonly<{
  curve: UstRatesCurveReading | Readonly<{ state: 'read-failed' | 'no-new-reading' }>
  path: Readonly<{ state: 'available'; reading: UstRatesPathReading }> | Readonly<{ state: 'disabled' | 'unavailable' }>
}>, asOf: string): readonly ModuleSignal<'ust-rates'>[] {
  const signals: ModuleSignal<'ust-rates'>[] = []
  // 局部常量而不是反复访问 `input.path`：联合类型要在同一个标识符上收窄，属性链上的收窄在这里不可靠。
  const curve = input.curve
  const path = input.path

  const curveDecision: UstRatesDecision = 'arms' in curve
    ? decideCurveShift(curve)
    : { state: 'unavailable', reason: curve.state, values: { covered: 0, required: 4 } }
  // 曲线的观测日就是它描述的那一天：桶键按交易日去重，同一天再扫一次不该出第二份。
  const curveDay = 'arms' in curve ? newestDay(curve) : undefined
  const curveInstant = curveDay === undefined ? undefined : `${curveDay}T00:00:00.000Z`
  push(signals, curveDecision, 'curve-shift', curveInstant ?? canonicalOrUndefined(asOf))

  const pathDecision: UstRatesDecision = path.state === 'available'
    ? decidePolicyPathRepricing(path.reading)
    : path.state === 'disabled'
      ? { state: 'not-applicable', reason: 'source-disabled' }
      : { state: 'unavailable', reason: 'read-failed', values: { covered: 0, required: 2 } }
  const pathInstant = path.state === 'available' ? canonicalOrUndefined(path.reading.observedAt) : undefined
  push(signals, pathDecision, 'policy-path-repricing', pathInstant ?? canonicalOrUndefined(asOf))

  return Object.freeze(signals)
}

/**
 * 这一路的生产者，读的就是面板上的那两个读数。
 *
 * `try` 只包**读**这一步：读炸了是「读不到」，该出一条 `unavailable`；组装炸了是程序错误，让它抛
 * 出去、由上层的按腿兜底记日志——把编程错误伪装成「读不到」，以后就再也查不出来。
 */
export function createUstRatesSignalQuery(deps: Readonly<{
  readRates: () => MacroRatesSnapshot | undefined
  readPolicyPath: (input: Readonly<{ asOf: string }>) => Promise<PolicyPathContextRead>
}>): ModuleSignalProducer<'ust-rates'> {
  return {
    async query(input) {
      let snapshot: MacroRatesSnapshot | undefined
      try {
        snapshot = deps.readRates()
      } catch {
        snapshot = undefined
      }
      let pathRead: PolicyPathContextRead
      try {
        pathRead = await deps.readPolicyPath({ asOf: input.asOf })
      } catch {
        pathRead = { state: 'unavailable' }
      }
      const signals = buildUstRatesSignals({
        curve: curveReadingOf(snapshot, input.asOf),
        path: pathReadingOf(pathRead)
      }, input.asOf)
      return withRuleWindow(signals, 1)
    }
  }
}

function push(
  signals: ModuleSignal<'ust-rates'>[],
  decision: UstRatesDecision,
  ruleId: UstRatesRuleId,
  observedAt: string | undefined
): void {
  if (decision.state === 'quiet' || decision.state === 'not-applicable') return
  if (observedAt === undefined) return
  if (decision.state === 'hit') {
    const signal = buildSignal(ruleId, observedAt, decision.hit.severity, 'available', decision.hit.values)
    if (signal) signals.push(signal)
    return
  }
  const signal = buildSignal(ruleId, observedAt, 'low', 'unavailable', decision.values)
  if (signal) signals.push(signal)
}

function buildSignal(
  ruleId: UstRatesRuleId,
  observedAt: string,
  severity: SignalSeverity,
  readiness: 'available' | 'unavailable',
  values: Readonly<Record<string, number>>
): ModuleSignal<'ust-rates'> | undefined {
  const rule = ustRatesSignalPolicy.rules.find((candidate) => candidate.ruleId === ruleId)
  if (rule === undefined) return undefined
  const dedupeKey = buildSignalDedupeKey({
    moduleId: ustRatesSignalPolicy.moduleId,
    ruleId,
    // 曲线与路径都是全场读数：不是哪一只币，也不是哪一家交易所。
    asset: null,
    observedAt,
    cadence: rule.cadence
  })
  if (dedupeKey === undefined) return undefined
  return Object.freeze({
    version: moduleSignalContract.version,
    moduleId: ustRatesSignalPolicy.moduleId,
    ruleId,
    asset: null,
    severity,
    observedAt,
    cadence: rule.cadence,
    values,
    dedupeKey,
    readiness,
    triggerOwner: 'module-signal'
  }) satisfies ModuleSignal<'ust-rates'>
}

/** 窗口里最后两个有值观测（老→新）。只有一天时 `previous` 缺席。 */
function lastPair(window: readonly Readonly<{ period: string; value: number }>[]): UstRatesPair | undefined {
  const latest = window[window.length - 1]
  if (latest === undefined) return undefined
  const previous = window[window.length - 2]
  return {
    latest: { day: latest.period, value: latest.value },
    ...(previous === undefined ? {} : { previous: { day: previous.period, value: previous.value } })
  }
}

/** 这几支里最新的那个观测日：信号描述的是哪一天，就去重到哪一天。 */
function newestDay(reading: UstRatesCurveReading): string | undefined {
  const days = Object.values(reading.arms)
    .map((pair) => pair?.latest.day)
    .filter((day): day is string => typeof day === 'string')
  return days.length === 0 ? undefined : days.sort().at(-1)
}

/** 读不到时退回查询时刻：那一条本来就不是「某天的读数」，它说的是「这一轮没读到」。 */
function canonicalOrUndefined(value: string): string | undefined {
  return isCanonicalSignalTime(value) ? value : undefined
}
