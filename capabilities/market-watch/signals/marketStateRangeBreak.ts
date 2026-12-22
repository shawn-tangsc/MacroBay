import { isModuleSignal, moduleSignalPolicy } from '@capabilities/briefing/browser'
import { buildSignalDedupeKey, withRuleWindow } from '@capabilities/shared-contracts'
import type { ModuleSignal, ModuleSignalQuery } from './marketStateSignalContracts'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { crossAssetObservationPolicy } from '../cross-asset/crossAssetAnalytics'
import { sharpMoveLegs, sharpMoveTickBucketStart, type SharpMoveIndexSource, type SharpMoveLeg } from './marketStateSharpMove'

/**
 * §3 第 2 行「区间突破」：价格现在站在过去三个完整日的区间之外了吗。
 *
 * 它和「急动」是两件不同的事：急动看十五分钟里动了多少，区间突破看**现在站在什么位置**。
 * 判据纯函数 + 信号产出都在这里，只到形状：不建码、不写账本、不接挂载。
 *
 * 五条口径，别处不许再写一份：
 *
 * 1. **区间取盘中高低**，不取收盘：破位是「碰到的那个瞬间」，只收回盘会漏掉戳出去又收回来这一天。
 * 2. **当日不算**。把今天的高低算进区间，上限就跟着价格一起涨——今天创新高，上限也创新高，
 *    永远差一点点，这条规则就永远不触发。
 * 3. **日历分腿**：BTC/ETH 按自然日（UTC 日界，24/7）；纳指、美元、黄金按交易日——它们周末没有价格，
 *    按自然日算会让周五的区间到周一过期。交易日一律走 `macro-calendar/tradingDayCalendar.ts`
 *    那一套（与日报同源），这里不另写一套休市表。
 * 4. **阈值只有绝对一条**：收盘越过边界、且越界幅度 ≥ 一个典型波动（档里的式子 `flatPercent / √12`，
 *    从带子的唯一 owner 派生，不新造第二个常量）。不设相对阈值——区间宽度本身就是标尺。
 * 5. **比不了就不判**：完整日不足三个、这一拍没有收盘、上一拍缺失或漏拍，都不是「没破位」。
 */

/** 区间取几个完整日。档里定的是三个。 */
export const rangeBreakWindowDays = 3

/** 一条腿的一个日桶。`complete` 为 `false` 的是今天（还在走的那一天），判定不许用它。 */
export type RangeBreakDay = Readonly<{
  /** UTC 日历日 `YYYY-MM-DD`（交易日同样用这个键，休市表只决定哪些日子算数）。 */
  day: string
  /** 这一天出现过的最高价；`null` = 这一天一根 K 都没有（缺口，不是 0）。 */
  high: number | null
  /** 这一天出现过的最低价；同上。 */
  low: number | null
  complete: boolean
}>

export type RangeBreakLegInput = Readonly<{
  /** 这一拍闭合 5 分钟 K 的收盘；没有就是 `null`（不是 0）。 */
  close: number | null
  /** 按日升序的日桶；其中 `complete: true` 的才是区间来源。 */
  days: readonly RangeBreakDay[]
  /**
   * 这条腿这一拍根本给不出区间的原因。与「没破位」是两件事，所以单独带出来：
   * `read-failed` 去查数据；`no-intraday-high-low` 是这条腿的源没有盘中高低（宏观序列只有单点读数）。
   */
  unavailable?: 'read-failed' | 'no-intraday-high-low'
}>

export type RangeBreakTickReading = Readonly<{
  /**
   * 上一拍每条腿**是否还在区间外**（`decision === 'passed'`）。
   *
   * 状态机靠它区分「刚穿出去」（新突破，要报）与「一直待在外面」（不报）。缺省＝没有上一拍信息，
   * 此时按「见到即新」处理——老调用方与回放脚本不必改，行为与以前一致。
   */
  previousPassed?: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  tickBucketStart: string
  previousTickBucketStart: string | null
  indexSource: SharpMoveIndexSource
  legs: Readonly<Partial<Record<SharpMoveLeg, RangeBreakLegInput>>>
}>

export type RangeBreakDecision = 'passed' | 'quiet' | 'unreadable' | 'window-discontinuous'

export type RangeBreakReason =
  | 'no-previous-tick'
  | 'tick-gap'
  | 'index-real'
  | 'missing-close'
  | 'invalid-close'
  /** 完整日不足三个（还没攒够）：等数据，不是「没破位」。 */
  | 'window-insufficient'
  /** 三个完整日里有某一天一根 K 都没有：缺口，不许拿更早的一天补。 */
  | 'window-gap'
  /** 这条腿的源没有盘中高低（宏观序列只有单点读数）：拿读数当高低就是编一个区间。 */
  | 'no-intraday-high-low'
  /** 这一拍这一腿的读取失败。 */
  | 'read-failed'

export type RangeBreakBoundary = 'upper' | 'lower'

export type RangeBreakLegResult = Readonly<{
  leg: SharpMoveLeg
  decision: RangeBreakDecision
  boundary?: RangeBreakBoundary
  /** 这一拍判出来的区间（只用完整日）。 */
  rangeHigh?: number
  rangeLow?: number
  /** 越过边界多少个百分点（>= 0 表示越界，< 0 表示还在区间内）。绝对值，两侧同一个符号。 */
  excessPercent?: number
  /** 这一拍的**带符号**读数：正 = 上破、负 = 下破。分析详情念的是这一个数。 */
  observedPercent?: number
  /** 生效的缓冲：一个典型波动（至少 0.8% 地板）。 */
  bufferPercent?: number
  /**
   * **这一次是不是「新突破」**（2026-12-10 状态机）。
   *
   * `decision === 'passed'` 说的是「这一拍还在区间外」——它可能已经持续几小时。真正值得唤起分析的
   * 只有**从区间内穿出去的那一下**：给了上一拍状态时，只有 `!previousPassed` 才算新突破；
   * 没给（老调用方、回放）就按「见到即新」处理，行为与以前一致。
   */
  breakout?: boolean
  reason?: RangeBreakReason
}>

export const rangeBreakLegs = sharpMoveLegs
export type RangeBreakLeg = SharpMoveLeg

export const rangeBreakRuleIds = Object.freeze({
  index: 'range-break-nasdaq',
  btc: 'range-break-btc',
  eth: 'range-break-eth',
  dxy: 'range-break-dxy',
  gold: 'range-break-gold'
} as const satisfies Readonly<Record<SharpMoveLeg, string>>)

/**
 * 每条腿按哪种日历分日。
 *
 * 一条腿判「三天」用的是**它自己真有过价格的那些天**：BTC/ETH 周末照样交易，按交易日算等于
 * 扔掉两天的真实波动、把区间收窄成更容易假破位的窄带；纳指、美元、黄金周末没有价格，
 * 按自然日算会让周五的区间在周一过期（那三天的区间其实是四五天前的东西）。
 */
export function rangeBreakCalendarOf(leg: SharpMoveLeg): 'natural-day' | 'trading-day' {
  return leg === 'btc' || leg === 'eth' ? 'natural-day' : 'trading-day'
}

const PERCENT_DECIMALS = 4
const PERCENT_SCALE = 10 ** PERCENT_DECIMALS

function roundPercent(value: number): number {
  return Math.round(value * PERCENT_SCALE) / PERCENT_SCALE
}

/** 缓冲按读者的一拍算：60 分钟 ÷ 15 分钟 = 4 拍。 */
const HOUR_MINUTES = 60
const RANGE_BREAK_WINDOW_MINUTES = 15

/**
 * 一个典型波动的缓冲，按百分比。
 *
 * 缩放**只许走契约的「√窗口小时」**（`flatPercent` 是 1 小时带子），不许在这里凭手感挑一档：
 * 15 分钟 = 1 小时 / 4 拍 → × √(1/4) = ÷ 2。判定单位是闭合 5 分钟 K，只说明我们拿哪根收盘去比，
 * 不代表缓冲要取 5 分钟那一档——缓冲管的是「越过边界还得多走一步」，那一步按读者的一拍算。
 */
/**
 * 区间突破的政策表：**只有缓冲地板一条**，只在这里定义一次。
 *
 * 为什么阈值要抬：0.15% 对 BTC 15 分钟几乎等于没动，价格在区间上沿附近抖一下就算「突破」——
 * 2026-12-10 那天三小时响了 11 次（16:39…19:35 UTC），几乎每 15 分钟一次。所以加一条**地板**，
 * 不再只看「一个典型波动」。
 *
 * **「连续 2 拍」与「60 分钟唤起去重」曾经写在这张表里，但从来没被任何生产代码读过**（2026-12-15
 * 架构师核出、Chief 拍板删除）：真正管「只冒一下不算」的是**状态机**（`cross_asset_meta` 的
 * `market-state.range-break.outside`，必须回区间内再穿出才算下一次），真正管时间窗的是
 * `signalWakeCooldownPolicy`（`requestSignalAnalysis.ts`），而 range-break 是状态机唤醒键、
 * 被明确排除在时间窗外——两套名字相近的实现摆在旁边，已经有人照着把死配置写成了「现行规则」。
 * 要接上「连续 2 拍」是新增行为，得用户点头；在那之前不放常量。
 */
export const rangeBreakPolicy = Object.freeze({
  /** 缓冲地板（%）：越界幅度不到这个数，一律不算突破。 */
  minimumBufferPercent: 0.8
} as const)

export function rangeBreakBufferPercent(leg: SharpMoveLeg): number {
  const typical = roundPercent(
    crossAssetObservationPolicy.flatPercent[leg] * Math.sqrt(RANGE_BREAK_WINDOW_MINUTES / HOUR_MINUTES)
  )
  // 取「典型波动」与「地板」里更大的那个：地板是这次收住频繁触发的那一条，典型波动仍按契约缩放。
  return Math.max(typical, rangeBreakPolicy.minimumBufferPercent)
}

function windowReason(input: RangeBreakTickReading): RangeBreakReason | undefined {
  if (input.previousTickBucketStart === null) return 'no-previous-tick'
  const current = sharpMoveTickBucketStart(input.tickBucketStart)
  const previous = sharpMoveTickBucketStart(input.previousTickBucketStart)
  if (current === undefined || previous === undefined) return 'no-previous-tick'
  return Date.parse(current) - Date.parse(previous) === analysisSchedulePolicy.tickIntervalMs ? undefined : 'tick-gap'
}

function unreadable(leg: SharpMoveLeg, reason: RangeBreakReason): RangeBreakLegResult {
  return Object.freeze({ leg, decision: 'unreadable' as const, reason })
}

/**
 * 只用完整日，取最后三个。
 *
 * 两种「凑不齐」是两件事：一天都没有（还没攒够，`undefined`）与**某一天是缺口**（`gap`）——
 * 后者不许拿更早的一天补，那读出来的是「过去四天里的三天」，区间变宽、破位被吞掉且没有痕迹。
 */
function completedRange(days: readonly RangeBreakDay[]):
  | Readonly<{ state: 'range'; high: number; low: number }>
  | Readonly<{ state: 'insufficient' }>
  | Readonly<{ state: 'gap' }> {
  const completed = days.filter(day => day.complete)
  if (completed.length < rangeBreakWindowDays) return Object.freeze({ state: 'insufficient' as const })
  const window = completed.slice(-rangeBreakWindowDays)
  if (window.some(day => day.high === null || day.low === null ||
    !Number.isFinite(day.high) || !Number.isFinite(day.low))) {
    return Object.freeze({ state: 'gap' as const })
  }
  return Object.freeze({
    state: 'range' as const,
    high: Math.max(...window.map(day => day.high as number)),
    low: Math.min(...window.map(day => day.low as number))
  })
}

function judgeLeg(leg: SharpMoveLeg, input: RangeBreakTickReading): RangeBreakLegResult {
  // 纳指走真实指数时不判：它是十五分钟才取一次，5 分钟网格有缺口，日高低会缺边。
  if (leg === 'index' && input.indexSource === 'real') return unreadable(leg, 'index-real')
  if (leg === 'index' && input.indexSource === 'unavailable') return unreadable(leg, 'missing-close')
  const reading = input.legs[leg]
  // 这条腿给不出区间的原因先判：它比「收盘缺了」更具体，读者该做的事也不同。
  if (reading?.unavailable === 'read-failed') return unreadable(leg, 'read-failed')
  if (reading?.unavailable === 'no-intraday-high-low') return unreadable(leg, 'no-intraday-high-low')
  if (reading === undefined || reading.close === null) return unreadable(leg, 'missing-close')
  if (!Number.isFinite(reading.close) || reading.close <= 0) return unreadable(leg, 'invalid-close')
  const assessed = completedRange(reading.days)
  if (assessed.state === 'insufficient') return unreadable(leg, 'window-insufficient')
  if (assessed.state === 'gap') return unreadable(leg, 'window-gap')
  const range = assessed
  const bufferPercent = rangeBreakBufferPercent(leg)
  const upPercent = roundPercent((reading.close / range.high - 1) * 100)
  const downPercent = roundPercent((range.low / reading.close - 1) * 100)
  const upExcess = roundPercent(upPercent - bufferPercent)
  const downExcess = roundPercent(downPercent - bufferPercent)
  const boundary: RangeBreakBoundary = upExcess >= downExcess ? 'upper' : 'lower'
  const excessPercent = Math.max(upExcess, downExcess)
  const passed = excessPercent >= 0
  return Object.freeze({
    leg,
    decision: passed ? 'passed' as const : 'quiet' as const,
    boundary,
    rangeHigh: range.high,
    rangeLow: range.low,
    excessPercent,
    // 带符号：上破取正、下破取负。判定时算一次，写进证据的就是这一个数。
    observedPercent: boundary === 'upper' ? upPercent : -downPercent,
    bufferPercent,
    // 状态机：只有「这一拍在外面、上一拍不在外面」才算新突破；上一拍状态缺省时按新突破处理。
    breakout: passed && input.previousPassed?.[leg] !== true
  })
}

export function evaluateRangeBreak(input: RangeBreakTickReading): readonly RangeBreakLegResult[] {
  const window = windowReason(input)
  if (window !== undefined) {
    return Object.freeze(rangeBreakLegs.map(leg => Object.freeze({
      leg,
      decision: 'window-discontinuous' as const,
      reason: window
    })))
  }
  return Object.freeze(rangeBreakLegs.map(leg => judgeLeg(leg, input)))
}

/**
 * 这一拍的信号：过了产 `available`，判不了产 `unavailable`，安静不产，窗口不连续一条都不产
 * （判不了不等于没数据）。理由码不在这里建——码与生产者同笔落，这一片只到形状。
 */
export function rangeBreakSignals(
  reading: RangeBreakTickReading,
  /**
   * 判定函数。默认就是本文件那一个；参数化只有一个用途——用例要能让「判定时的阈值」与今天的常量不同，
   * 从而证明写进证据的是**判定当时那个数**，不是读侧拿今天的常量再算一遍。
   */
  judge: (input: RangeBreakTickReading) => readonly RangeBreakLegResult[] = evaluateRangeBreak
): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(reading.tickBucketStart)
  if (observedAt === undefined) return Object.freeze([])
  const results = judge({ ...reading, tickBucketStart: observedAt })
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: analysisSchedulePolicy.tickIntervalMs })
  const signals: ModuleSignal[] = []
  for (const result of results) {
    if (result.decision === 'quiet' || result.decision === 'window-discontinuous') continue
    /**
     * **状态机**（2026-12-10）：只有「新突破」才唤起分析。价格一直待在区间外时，
     * `decision` 每一拍都是 `passed`，但 `breakout` 只有穿出去那一下是 true——
     * 今天三小时 11 次里有 10 次属于「一直待在外面」，不该再报。
     */
    if (result.decision === 'passed' && result.breakout === false) continue
    const passed = result.decision === 'passed'
    const ruleId = rangeBreakRuleIds[result.leg]
    const dedupeKey = buildSignalDedupeKey({
      moduleId: 'market-state',
      ruleId,
      asset: null,
      observedAt,
      cadence
    })
    if (dedupeKey === undefined) continue
    const signal: ModuleSignal = {
      version: moduleSignalPolicy.version,
      moduleId: 'market-state',
      ruleId,
      asset: null,
      // 与急动同一条理由：升到 high 的倍数还没定，先全 medium，不在这里加暗线。
      severity: 'medium',
      observedAt,
      cadence,
      values: passed
        ? Object.freeze({
          close: reading.legs[result.leg]!.close!,
          rangeHigh: result.rangeHigh!,
          rangeLow: result.rangeLow!,
          // 阈值与读数都属于「当时的事实」：分析详情要念「读数 −0.92%，超过当时生效的 0.75% 阈值」，
          // 阈值若留给读侧拿今天的常量算，就是拿今天的尺子量昨天的读数。
          thresholdPercent: result.bufferPercent!,
          observedPercent: result.observedPercent!,
          excessPercent: result.excessPercent!
        })
        : Object.freeze({}),
      dedupeKey,
      readiness: passed ? 'available' : 'unavailable',
      triggerOwner: 'module-signal'
    }
    if (isModuleSignal(signal)) signals.push(signal)
  }
  return Object.freeze(signals)
}

/**
 * 读这一拍整个失败：五条腿都记读不到。
 *
 * 与「市场很安静」是两件事——空列表在牌子上就是「什么都没发生」。
 */
export function rangeBreakUnavailableSignals(asOf: string): readonly ModuleSignal[] {
  const observedAt = sharpMoveTickBucketStart(asOf)
  if (observedAt === undefined) return Object.freeze([])
  const cadence = Object.freeze({ kind: 'intraday' as const, bucketMs: analysisSchedulePolicy.tickIntervalMs })
  const signals: ModuleSignal[] = []
  for (const leg of rangeBreakLegs) {
    const dedupeKey = buildSignalDedupeKey({
      moduleId: 'market-state',
      ruleId: rangeBreakRuleIds[leg],
      asset: null,
      observedAt,
      cadence
    })
    if (dedupeKey === undefined) continue
    const signal: ModuleSignal = {
      version: moduleSignalPolicy.version,
      moduleId: 'market-state',
      ruleId: rangeBreakRuleIds[leg],
      asset: null,
      severity: 'medium',
      observedAt,
      cadence,
      values: Object.freeze({}),
      dedupeKey,
      readiness: 'unavailable',
      triggerOwner: 'module-signal'
    }
    if (isModuleSignal(signal)) signals.push(signal)
  }
  return Object.freeze(signals)
}

/**
 * 给挂载点用的那条腿，形状与急动那条一样：给一拍时刻，返回这一拍的信号批次。
 *
 * 挂载与理由码都不在这一片：先让它成为一个装得上、问得动的读口。
 */
export function createRangeBreakSignalsQuery(deps: Readonly<{
  readTick: (input: Readonly<{ asOf: string }>) => Promise<RangeBreakTickReading>
  /**
   * 这一拍判完之后**把每条腿「是否仍在区间外」写回去**（2026-12-10 状态机）。
   *
   * 写回必须持久（wiring 落在 `cross_asset_meta`）：只放内存，重启后第一拍会把「一直在外面」
   * 误判成新突破。写回失败不许影响这一拍的产出——状态机退化一次（多报一次），
   * 比把这一拍整条吞掉好。
   */
  onEvaluated?: (input: Readonly<{
    tick: RangeBreakTickReading
    outside: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
  }>) => void | Promise<void>
}>): ModuleSignalQuery {
  return {
    async query(input) {
      try {
        const tick = await deps.readTick({ asOf: input.asOf })
        if (deps.onEvaluated !== undefined) {
          const outside: Partial<Record<SharpMoveLeg, boolean>> = {}
          for (const result of evaluateRangeBreak(tick)) outside[result.leg] = result.decision === 'passed'
          try { await deps.onEvaluated({ tick, outside: Object.freeze(outside) }) } catch { /* 见上方注释：退化一次，不吞这一拍 */ }
        }
        return withRuleWindow(rangeBreakSignals(tick), 1)
      } catch {
        // 读抛错不是安静：五条腿都记读不到，读者至少知道去查数据。
        return withRuleWindow(rangeBreakUnavailableSignals(input.asOf), 1)
      }
    }
  }
}
