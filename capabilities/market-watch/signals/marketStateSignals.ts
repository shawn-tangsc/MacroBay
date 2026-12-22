import { isModuleSignal, moduleSignalPolicy } from '@capabilities/briefing/browser'
import { buildSignalDedupeKey, withRuleWindow } from '@capabilities/shared-contracts'
import type { ModuleSignal, ModuleSignalQuery } from './marketStateSignalContracts'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import {
  evaluateSharpMove,
  sharpMoveLegs,
  sharpMoveTickBucketStart,
  type SharpMoveIndexSource,
  type SharpMoveLeg,
  type SharpMoveLegInput
} from './marketStateSharpMove'
import type { MarketStateLegRead } from './marketStateLegRecovery'

/**
 * 急动这条腿的信号产出（§3 第 1 行）：把判据的结果说成 `ModuleSignal`。
 *
 * 它不建理由码、不写账本、不接扫描——这一片只到「能产出形状正确的信号」为止。判据仍然只有
 * `marketStateSharpMove.ts` 一份，这里只做映射与去重键。
 *
 * **为什么每条腿一个 ruleId**：去重键是 `moduleId:ruleId:asset:<桶>`，而契约里 `asset` 只有
 * `btc | eth | null`。五条腿都属于 market-wide（`asset: null`），如果共用一个 ruleId，同一拍里
 * 五条腿会撞成同一个键、只留下一条，而且不会报错。腿名进 ruleId 是唯一不用扩公共形状的做法。
 */

export const marketStateModuleId = 'market-state' as const

export const marketStateSharpMoveRuleIds = Object.freeze({
  index: 'sharp-move-nasdaq',
  btc: 'sharp-move-btc',
  eth: 'sharp-move-eth',
  dxy: 'sharp-move-dxy',
  gold: 'sharp-move-gold'
} as const satisfies Readonly<Record<SharpMoveLeg, string>>)

/** 一拍的两个桶起点，加上这一拍读到的五条腿。 */
export type MarketStateTickReading = Readonly<{
  tickBucketStart: string
  previousTickBucketStart: string | null
  indexSource: SharpMoveIndexSource
  legs: Readonly<Partial<Record<SharpMoveLeg, SharpMoveLegInput>>>
  /**
   * 上一拍每条腿**是否已经超阈**（2026-12-10 状态机）。缺省＝没有上一拍信息，按「见到即新」处理。
   * 与区间突破同一套语义，但**各用各的持久键**。
   */
  previousExceeded?: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  /**
   * 这一拍**每条腿读到没有**，缺的两种原因分开（`gap` 那一刻没交易 / `failed` 这次读取失败）。
   *
   * 它就是缺腿恢复判据（`judgeMarketStateLegRecovery`）的输入之一：判据要回答「哪条腿缺、为什么缺、
   * 什么时候回来的」，答案只能从读取口给，不许在通知那一层再猜一遍。`legs` 只带读到的腿，
   * 这一项才有缺的那几条——两者不是同一份数据的两写，一个是读数、一个是可读性。
   */
  legStates: Readonly<Partial<Record<SharpMoveLeg, MarketStateLegRead>>>
}>

/**
 * 这一拍判一次就是这条规则的粒度：连着两拍之间互相不可比（窗口是「本拍对上一拍」）。
 *
 * 桶宽用扫描自己的 tick，不另写一个 15 分钟：桶宽与 tick 分叉时，去重键会把两拍算成一拍。
 */
const sharpMoveCadence = Object.freeze({ kind: 'intraday' as const, bucketMs: analysisSchedulePolicy.tickIntervalMs })

function sharpMoveSignal(leg: SharpMoveLeg, observedAt: string, values: Readonly<Record<string, number>>, readiness: 'available' | 'unavailable'): ModuleSignal | undefined {
  const ruleId = marketStateSharpMoveRuleIds[leg]
  const dedupeKey = buildSignalDedupeKey({
    moduleId: marketStateModuleId,
    ruleId,
    // market-wide：腿名在 ruleId 与 values 里，`asset` 闭集不动。
    asset: null,
    observedAt,
    cadence: sharpMoveCadence
  })
  if (dedupeKey === undefined) return undefined
  const candidate: ModuleSignal = {
    version: moduleSignalPolicy.version,
    moduleId: marketStateModuleId,
    ruleId,
    asset: null,
    // 升到 high 的倍数还没定（§3 表没有这一列），先全部 medium：不许在这里悄悄加一条升级线。
    severity: 'medium',
    observedAt,
    cadence: sharpMoveCadence,
    values,
    dedupeKey,
    readiness,
    triggerOwner: 'module-signal'
  }
  // 过不了契约校验就当场丢掉，而不是让它到读口那层被静默筛掉：这里丢掉还看得见。
  return isModuleSignal(candidate) ? candidate : undefined
}

/**
 * 这一拍的信号。
 *
 * - 安静：不产信号（安静不是「没事发生」以外的任何东西，没有要说的）。
 * - 过了：一条 `available` 信号，带上收益、生效阈值与越界幅度。
 * - 读不到：一条 `unavailable` 信号——没有它，看板与账本都会把「读不到」读成「没动」。
 * - 窗口不连续：**一条都不产**。这一拍判不了，但不是数据缺失；产 `unavailable` 会被读成
 *   五条腿都读不到，那是另一件事。
 */
export function sharpMoveSignals(reading: MarketStateTickReading): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(reading.tickBucketStart)
  // 连拍的时刻都读不出来，就没有一个能去重、能放置的信号。
  if (observedAt === undefined) return Object.freeze([])
  const results = evaluateSharpMove({ ...reading, tickBucketStart: observedAt })
  const signals: ModuleSignal[] = []
  for (const result of results) {
    if (result.decision === 'quiet' || result.decision === 'window-discontinuous') continue
    /**
     * **状态机**（2026-12-10）：只有「刚穿出阈值」才唤起分析。价格一直在阈值外时，
     * `decision` 仍是 `passed`（牌子照旧画「超阈」这个状态），但 `breakout=false`，不再报。
     * 回落到阈值内、再从阈值内超出去，才算下一次。
     */
    if (result.decision === 'passed' && result.breakout === false) continue
    const passed = result.decision === 'passed'
    const signal = sharpMoveSignal(
      result.leg,
      observedAt,
      passed
        ? Object.freeze({
          returnPercent: result.returnPercent!,
          thresholdPercent: result.thresholdPercent!,
          excessPercent: result.excessPercent!
        })
        : Object.freeze({}),
      passed ? 'available' : 'unavailable'
    )
    if (signal !== undefined) signals.push(signal)
  }
  return Object.freeze(signals)
}

/**
 * 这一拍整个读失败：五条腿都读不到。
 *
 * 读失败与「市场很安静」是两件事，所以这里不返回空列表：空列表在看板上就是「什么都没发生」。
 */
export function marketStateUnreadableSignals(asOf: string): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(asOf)
  if (observedAt === undefined) return Object.freeze([])
  return Object.freeze(sharpMoveLegs.flatMap(leg => {
    const signal = sharpMoveSignal(leg, observedAt, Object.freeze({}), 'unavailable')
    return signal === undefined ? [] : [signal]
  }))
}

/**
 * 给挂载点用的那条腿。`readTick` 由接线段提供（跨资产快照里那一拍的五个收盘与 indexSource），
 * 这一片不接挂载，所以这里只定义形状。
 */
export function createMarketStateSharpMoveSignalQuery(deps: Readonly<{
  readTick: (input: Readonly<{ asOf: string }>) => Promise<MarketStateTickReading>
  /**
   * 这一拍判完后把「每条腿是否已超阈」写回去（2026-12-10 状态机）。
   * 必须持久；写回失败不吞这一拍——宁可多报一次，也不让状态机失败影响产出。
   */
  onEvaluated?: (input: Readonly<{
    tick: MarketStateTickReading
    exceeded: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  }>) => void | Promise<void>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const tick = await deps.readTick({ asOf: input.asOf })
        if (deps.onEvaluated !== undefined) {
          const exceeded: Partial<Record<SharpMoveLeg, boolean>> = {}
          for (const result of evaluateSharpMove(tick)) exceeded[result.leg] = result.decision === 'passed'
          try { await deps.onEvaluated({ tick, exceeded: Object.freeze(exceeded) }) } catch { /* 见上 */ }
        }
        return withRuleWindow(sharpMoveSignals(tick), 1)
      } catch {
        // 读抛错不是安静：五条腿都记读不到，读者至少知道该去查数据，而不是以为市场没动。
        return withRuleWindow(marketStateUnreadableSignals(input.asOf), 1)
      }
    }
  }
}
