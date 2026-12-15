import { crossAssetContractPolicy } from '../../../contracts/crossAssetObservationContracts'
import { analysisSchedulePolicy } from '../analysis/analysisSchedulePolicy'
import { crossAssetObservationPolicy } from '../cross-asset/crossAssetAnalytics'
import { crossAssetPolicy } from '../cross-asset/crossAssetPolicy'

/**
 * §3 第 1 行「急动」的判据：这一拍里，某条腿的 15 分钟收益有没有越过它自己的线。
 *
 * 这是一个**纯判据**，只回答「过没过、哪条线生效、越界多少」。它不建码、不写账本、不接扫描：
 * `2700504d2` 刚删掉过两个「有码没生产者」的空码，所以码与生产者要等接线点确认后同一笔落。
 *
 * 三条口径写死在这里，别处不许再写一份：
 *
 * 1. **15 分钟收益 = 本拍那根闭合 5 分钟 K 收盘 ÷ 上一拍那根**。不取「最新读数」，也不碰未闭合的桶：
 *    未闭合的桶会把一次没走完的波动当成事实。
 * 2. **绝对与相对取更严**：绝对值门槛对所有腿是同一个数；相对门槛是「该腿 1 小时典型波动 × 倍数」，
 *    带子取自 `crossAssetObservationPolicy.flatPercent`（唯一 owner），**不换算到 15 分钟**——
 *    换算会把同一个数在两张表里差 2 倍。两条线里更严的那条生效，两条都过才算过。
 * 3. **读不到、漏拍、不判都不是「安静」**。安静是「算出来了，没到线」；前三种各有自己的名字，
 *    因为读者该做的事完全不同（等下一拍 / 查数据 / 什么都不用做）。
 */

/**
 * 五条腿的闭集**只有契约一份**：渲染层的图线与这里都从 `crossAssetContractPolicy.chartLines` 派生
 * （观潮项目总架构师 2026-11-29 签）。各写一份时，图上多一条腿、规则少一条腿不会有任何地方报错。
 */
export const sharpMoveLegs = crossAssetContractPolicy.chartLines
export type SharpMoveLeg = typeof sharpMoveLegs[number]

export const sharpMovePolicy = Object.freeze({
  /** 绝对值门槛，按百分比；涨跌同一条线（±）。 */
  absolutePercent: 0.75,
  /**
   * 相对门槛的倍数。乘的是**1 小时**典型波动，不是 15 分钟：门槛要有量级差（美元 0.3%、ETH 2%），
   * 而窗口换算的责任在判读那边（判读把带子按 √窗口缩放），不在这条规则里。
   */
  relativeBandMultiple: 5
})

/**
 * 百分比一律先收到这一位再比门槛。
 *
 * 收盘价是浮点数，`100.75 / 100 - 1` 落在 `0.007499999999999951` 这种地方；不比这一步，
 * 「正好压线」会被最后一位决定，同一份数据在两台机器上能给出两种结论。
 */
const PERCENT_DECIMALS = 4
const PERCENT_SCALE = 10 ** PERCENT_DECIMALS

function roundPercent(value: number): number {
  return Math.round(value * PERCENT_SCALE) / PERCENT_SCALE
}

/** 纳指这条行有两种来源；走真实指数时不判（见 `evaluateSharpMove` 里的说明）。 */
export type SharpMoveIndexSource = 'real' | 'proxy' | 'unavailable'

/** 一条腿在这一拍的两个读数。`previousClose` 为 `null` = 上一拍这根 K 没有读数（不是 0）。 */
export type SharpMoveLegInput = Readonly<{
  close: number
  previousClose: number | null
}>

export type SharpMoveInput = Readonly<{
  /**
   * 这一拍那根闭合 5 分钟 K 的**桶起点**（规范 UTC）。要的是「拍」，不是 job 触发的那一刻：
   * 十五分钟一拍正好是三个 5 分钟桶，比的是桶起点之间的差。
   */
  tickBucketStart: string
  /**
   * 上一拍那根 K 的桶起点；`null` = 这一拍没有可比的前一拍。
   *
   * 即使调用方把带毫秒抖动的触发时刻传进来也不会误判：两个时刻都先落到 5 分钟桶起点再比
   * （见 `windowReason`）。抖动不许决定一条规则判不判——否则 job 每次晚几百毫秒，规则就天天
   * 记「窗口不连续」，而且是静默失效。
   */
  previousTickBucketStart: string | null
  indexSource: SharpMoveIndexSource
  legs: Readonly<Partial<Record<SharpMoveLeg, SharpMoveLegInput>>>
  /**
   * 上一拍每条腿**是否已经超阈**（2026-12-10 状态机）。
   *
   * 缺省＝没有上一拍信息，判据按「见到即新」处理（老装配、回放脚本行为不变）。
   * 这一份必须**持久**：只放内存，重启后第一拍会把「一直在超阈」误判成新穿出，又报一次。
   */
  previousExceeded?: Readonly<Partial<Record<SharpMoveLeg, boolean>>>
}>

/** 四种结局，各自对应读者要做的一件不同的事。 */
export type SharpMoveDecision = 'passed' | 'quiet' | 'unreadable' | 'window-discontinuous'

export type SharpMoveReason =
  /** 这一拍根本没有上一拍（刚启动或扫描停了很久）。 */
  | 'no-previous-tick'
  /** 有上一拍，但两拍之间不止一拍的距离：漏拍。照更长的间隔判，就是拿 30 分钟当 15 分钟。 */
  | 'tick-gap'
  /** 这条腿这一拍没有读数。 */
  | 'missing-close'
  /** 这条腿上一拍那根 K 没有读数。 */
  | 'missing-previous-close'
  /** 收盘不可用（非有限数或 ≤0）：拿它算收益会把坏数据算成一个数字。 */
  | 'invalid-close'
  /** 纳指走真实指数：15 分钟才取一次，5 分钟网格有缺口，拿缺口能算出一个假收益。 */
  | 'index-real'

export type SharpMoveBinding = 'absolute' | 'relative'

export type SharpMoveLegResult = Readonly<{
  leg: SharpMoveLeg
  decision: SharpMoveDecision
  /** 这一拍的收益，带符号（跌是负的）。读不到/不连续时没有：不许用 0 代替。 */
  returnPercent?: number
  /** 生效的是哪条线（两条里更严的那条）。 */
  binding?: SharpMoveBinding
  /** 生效那条线的百分比幅度。 */
  thresholdPercent?: number
  /** 越界幅度 = |收益| − 生效阈值；没到线时为负。 */
  excessPercent?: number
  /**
   * **这一次是不是「刚穿出阈值」**（2026-12-10 状态机，与区间突破同一套语义）。
   *
   * `decision === 'passed'` 是「这一拍还在阈值外」的状态；只有「上一拍没超、这一拍超了」
   * 才值得唤起分析。之后一直超着就不再报，回落到阈值内再超出去才算下一次。
   */
  breakout?: boolean
  reason?: SharpMoveReason
}>

/**
 * 每条腿的两条线，以及哪条生效。相等时记 `absolute`：两条线重合时，读者先问的是那条对所有腿
 * 都成立的底线。
 */
export function sharpMoveThresholdPercent(leg: SharpMoveLeg): Readonly<{
  absolutePercent: number
  relativePercent: number
  binding: SharpMoveBinding
}> {
  const absolutePercent = sharpMovePolicy.absolutePercent
  const relativePercent = roundPercent(crossAssetObservationPolicy.flatPercent[leg] * sharpMovePolicy.relativeBandMultiple)
  return Object.freeze({
    absolutePercent,
    relativePercent,
    binding: relativePercent > absolutePercent ? 'relative' as const : 'absolute' as const
  })
}

/**
 * 一个时刻落到它所在 5 分钟桶的起点（规范 UTC）；读不出来就是 `undefined`（不猜）。
 *
 * 导出是给生产者用的：信号上的 `observedAt` 与去重键必须是**同一拍**，两处各自落桶迟早会分叉。
 */
export function sharpMoveTickBucketStart(instant: string): string | undefined {
  const ms = Date.parse(instant)
  if (!Number.isFinite(ms)) return undefined
  return new Date(Math.floor(ms / crossAssetPolicy.intervalMs) * crossAssetPolicy.intervalMs).toISOString()
}

function bucketStartMs(instant: string): number | undefined {
  const floored = sharpMoveTickBucketStart(instant)
  return floored === undefined ? undefined : Date.parse(floored)
}

/**
 * 这一拍能不能判：先问有没有上一拍，再问两拍之间是不是正好一拍。
 *
 * 顺序不是随意的——没有上一拍时算间隔毫无意义。间隔用的是扫描自己的 tick
 * （`analysisSchedulePolicy.tickIntervalMs`），不是这里另写一个 15 分钟。
 *
 * **比的是数据拍，不是墙钟**：两个时刻各自落到 5 分钟桶起点再比。job 触发晚了几百毫秒时，
 * 「一格」仍然是 15 分钟；照触发时刻直接相减会得到 899.7 秒，规则会天天记「窗口不连续」而
 * 静默失效。抖动超过一个 5 分钟桶时，那已经不是同一拍，照旧记 `tick-gap`。
 */
function windowReason(input: SharpMoveInput): SharpMoveReason | undefined {
  if (input.previousTickBucketStart === null) return 'no-previous-tick'
  const nowMs = bucketStartMs(input.tickBucketStart)
  const previousMs = bucketStartMs(input.previousTickBucketStart)
  if (nowMs === undefined || previousMs === undefined) return 'no-previous-tick'
  return nowMs - previousMs === analysisSchedulePolicy.tickIntervalMs ? undefined : 'tick-gap'
}

function unreadable(leg: SharpMoveLeg, reason: SharpMoveReason): SharpMoveLegResult {
  return Object.freeze({ leg, decision: 'unreadable' as const, reason })
}

export function evaluateSharpMove(input: SharpMoveInput): readonly SharpMoveLegResult[] {
  const window = windowReason(input)
  if (window !== undefined) {
    return Object.freeze(sharpMoveLegs.map(leg => Object.freeze({
      leg,
      decision: 'window-discontinuous' as const,
      reason: window
    })))
  }
  return Object.freeze(sharpMoveLegs.map(leg => judgeLeg(leg, input)))
}

function judgeLeg(leg: SharpMoveLeg, input: SharpMoveInput): SharpMoveLegResult {
  // 纳指走真实指数时不判：先判这一条，再判有没有读数。真实纳指十五分钟才取一次，这一拍本来
  // 就可能没有那根 K；先判「有没有读数」会把它报成「读不到」，那是在说数据源的事说错了。
  if (leg === 'index' && input.indexSource === 'real') return unreadable(leg, 'index-real')
  const reading = input.legs[leg]
  if (reading === undefined) return unreadable(leg, 'missing-close')
  if (leg === 'index' && input.indexSource === 'unavailable') return unreadable(leg, 'missing-close')
  if (reading.previousClose === null) return unreadable(leg, 'missing-previous-close')
  if (!Number.isFinite(reading.close) || !Number.isFinite(reading.previousClose)) return unreadable(leg, 'invalid-close')
  if (reading.close <= 0 || reading.previousClose <= 0) return unreadable(leg, 'invalid-close')

  const returnPercent = roundPercent((reading.close / reading.previousClose - 1) * 100)
  if (!Number.isFinite(returnPercent)) return unreadable(leg, 'invalid-close')

  const { binding, relativePercent, absolutePercent } = sharpMoveThresholdPercent(leg)
  const thresholdPercent = binding === 'relative' ? relativePercent : absolutePercent
  const excessPercent = roundPercent(Math.abs(returnPercent) - thresholdPercent)
  const passed = excessPercent >= 0
  return Object.freeze({
    leg,
    decision: passed ? 'passed' as const : 'quiet' as const,
    returnPercent,
    binding,
    thresholdPercent,
    excessPercent,
    // 状态机：只有「这一拍超了、上一拍没超」才算新命中；缺上一拍信息时按新命中处理。
    breakout: passed && input.previousExceeded?.[leg] !== true
  })
}
