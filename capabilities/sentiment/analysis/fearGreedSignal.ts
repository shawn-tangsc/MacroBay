import type { FearGreedSnapshotBucket } from '../contracts/fearGreedQueryContracts'
import type { SentimentOptionsCardResult } from '../contracts/sentimentOptionsContracts'
import {
  buildSignalDedupeKey, isCanonicalSignalTime, moduleSignalContract, withRuleWindow,
  type ModuleSignal, type ModuleSignalProducer, type SignalCadence, type SignalSeverity, type SignalWithWindow
} from '@capabilities/shared-contracts'
import { decideFearGreedTriggers, fearGreedTriggerPolicy, type FearGreedTriggerHit, type FearGreedTriggerRuleId } from './fearGreedTriggerPolicy'

/**
 * 恐惧与贪婪什么时候叫醒一次分析：把判定函数的结果组装成模块信号。
 *
 * 三件事分得很清：
 *
 * - **阈值**只住在 `analysis/fearGreedTriggerPolicy.ts`。这个文件一个阈值数字都不出现。
 * - **档位**由契约的 `resolveFearGreedSnapshotBucket` 划（卡片读的也是它）；这里只比较档位是否相同。
 * - **去重桶**走契约的 `buildSignalDedupeKey`，桶是「读数所属的那一天」，不是这一轮扫描的时刻：
 *   深夜才落库的一条日读数，仍然是昨天那条。
 *
 * 两条规则各自的三种结局，**不许合并**：
 *
 * - 命中 → `available`，带当时的读数与阈值（全部来自 policy）；
 * - 有读数、但没有前一日可比（或整路读不到）→ `unavailable`，只写覆盖数 0/1，一个读数都不写；
 * - 有前置读数、但没到线 → 什么都不产出（安静不是信号，也不需要一条「我判过」的行）。
 *
 * 本模块的信号不上卡片（今天的口径）：它只走「信号 → 扫描 → 分析」。
 */

export type FearGreedRule = Readonly<{
  ruleId: FearGreedTriggerRuleId
  /** 这条规则要几天的**日差**才算成立：日差需要一个前一日读数，所以是 1。 */
  requiredDays: number
  /** 给账本读回窗口用的天数（与 `requiredDays` 同值，分开写是不让两件事共用一个名字）。 */
  windowDays: number
}>

export const fearGreedSignalPolicy = Object.freeze({
  moduleId: 'fear-greed' as const,
  /**
   * 日历日：指数与偏斜都是**每天一个桶**（周末也有指数的日读数），不是交易所交易日。
   * 用 `trading-day` 会让「前一日」在周末被读成上一个交易日，跨三天却报一天。
   */
  cadence: Object.freeze({ kind: 'calendar-day' }) satisfies SignalCadence,
  /**
   * 只有一条规则：`fear-greed-index-move`。
   *
   * **偏斜也是门**（用户 2026-12-03 翻案，`0767de3d1`；11-28 那版「偏斜不是门」已作废）：偏斜日变化
   * |Δ| ≥ 5 点、或相对前一日走阔 ≥ 20%（前一日 < 1 点不判百分比），也叫醒一次分析——读数由
   * `buildFearGreedSignals` 与指数一起传给 `decideFearGreedTriggers`。
   *
   * 两条**共用这一个触发键**：分成两个键就会同一天出两份解读；同时过线取指数那条（情绪换档解释力
   * 更强），偏斜那条不单独出信号，命中记录里的 `matchedBy` 说明是哪把尺开的口子。
   */
  rules: Object.freeze([
    Object.freeze({ ruleId: 'fear-greed-index-move' as FearGreedTriggerRuleId, requiredDays: 1, windowDays: 1 })
  ]) satisfies readonly FearGreedRule[]
})

/** 一条规则要几天的日差；规则外的 id 返回 `undefined`（不猜默认值）。 */
export function fearGreedRuleWindowDays(ruleId: string): number | undefined {
  return fearGreedSignalPolicy.rules.find((rule) => rule.ruleId === ruleId)?.windowDays
}

/** 一天的前一日读数；`previous` 缺席就是「判不了」，不是「没变」。 */
export type FearGreedIndexDay = Readonly<{
  day: string
  observedAt: string
  score: number
  bucket: FearGreedSnapshotBucket
  previous?: Readonly<{ score: number; bucket: FearGreedSnapshotBucket }>
}>

export type FearGreedSignalReadings = Readonly<{
  index?: FearGreedIndexDay
  /**
   * 偏斜两天的读数（百分点）。用户 2026-12-03 把它从「只作上下文」改成门；
   * 取的是**卡片正在画的那份**（`optionSkew.points`，最新在前），不另开读源。
   */
  skew?: Readonly<{ points: number; previous: Readonly<{ points: number }> }>
}>

/** 一条「这一路判不了」的信号：只写覆盖数，不写读数。 */
function buildUnavailable(rule: FearGreedRule, observedAt: string, coveredDays: number): ModuleSignal<'fear-greed'> | undefined {
  return buildSignal({
    rule,
    observedAt,
    severity: 'low',
    readiness: 'unavailable',
    values: { coveredDays, requiredDays: rule.requiredDays }
  })
}

/**
 * 把两天的读数变成 0–2 条模块信号。
 *
 * `readings === undefined` 表示这一路**读不到**（读炸了），与「读到了但不够两天」是两件事：
 * 前者一条读数都没有，后者有一条——两者的 `coveredDays` 都照实写。
 */
export function buildFearGreedSignals(readings: FearGreedSignalReadings | undefined, asOf: string): readonly ModuleSignal<'fear-greed'>[] {
  const indexInstant = instantOf(readings?.index?.day) ?? canonicalOrUndefined(asOf)
  if (indexInstant === undefined) return Object.freeze([])

  const hits = decideFearGreedTriggers({
    ...(readings?.index?.previous === undefined ? {} : {
      index: {
        score: readings.index.score,
        bucket: readings.index.bucket,
        previousScore: readings.index.previous.score,
        previousBucket: readings.index.previous.bucket
      }
    }),
    // 偏斜也参与判定（用户 2026-12-03）：读数来自同一份舆情快照，两天都有才判。
    ...(readings?.skew?.previous === undefined ? {} : {
      skew: { points: readings.skew.points, previousPoints: readings.skew.previous.points }
    })
  })

  const signals: ModuleSignal<'fear-greed'>[] = []
  for (const rule of fearGreedSignalPolicy.rules) {
    const instant = indexInstant
    const leg = readings?.index
    const hit = hits.find((candidate) => candidate.ruleId === rule.ruleId)
    if (hit !== undefined) {
      const signal = buildSignal({ rule, observedAt: instant, severity: fearGreedTriggerPolicy.severity, readiness: 'available', values: hit.values })
      if (signal) signals.push(signal)
      continue
    }
    // 没有命中：要么判不了（缺读数/缺前一日），要么真的安静——安静不出信号。
    if (leg === undefined || leg.previous === undefined) {
      const signal = buildUnavailable(rule, instant, 0)
      if (signal) signals.push(signal)
    }
  }
  return Object.freeze(signals)
}

/** 整路读不到时的两条 `unavailable`（读炸、卡片整块不可用）：0/1 是如实的覆盖数。 */
export function fearGreedUnavailableSignals(asOf: string): readonly ModuleSignal<'fear-greed'>[] {
  return buildFearGreedSignals(undefined, asOf)
}

/**
 * 卡片结果 → 两条腿的两天读数。
 *
 * 只取卡片已经在画的点（`points` 最新在前的日桶），不另开一条读源路径：另开一条就会出现
 * 「卡片说 29、信号说 27」这种没人能解释的差。
 */
export function fearGreedReadingsFromCard(result: SentimentOptionsCardResult): FearGreedSignalReadings {
  const readings: { index?: FearGreedIndexDay; skew?: Readonly<{ points: number; previous: Readonly<{ points: number }> }> } = {}
  const greed = result.fearGreed
  if (greed.state === 'available' && greed.points.length > 0) {
    const [latest, previous] = greed.points
    if (latest) {
      readings.index = {
        day: latest.day,
        observedAt: latest.observedAt,
        score: latest.score,
        bucket: latest.bucket,
        ...(previous ? { previous: { score: previous.score, bucket: previous.bucket } } : {})
      }
    }
  }
  // 偏斜两天都有才判（与指数同一条：一天一个桶，判的是「今天比昨天」）。
  const skew = result.optionSkew
  if (skew.state === 'available' && skew.points.length >= 2) {
    const [latestSkew, previousSkew] = skew.points
    if (latestSkew !== undefined && previousSkew !== undefined) {
      readings.skew = { points: latestSkew.riskReversal, previous: { points: previousSkew.riskReversal } }
    }
  }
  return Object.freeze(readings)
}

/**
 * 这一路的生产者：问卡片正在画的那份读数，不自己拉源。
 *
 * `try` 只包**读**这一步：读炸了是「读不到」，该出两条 `unavailable`；组装炸了是程序错误，
 * 让它抛出去、由上层的按腿兜底记日志——把编程错误伪装成「读不到」，以后就再也查不出来。
 */
export function createFearGreedSignalQuery(deps: Readonly<{
  readCard: (input: Readonly<{ asOf: string }>) => Promise<SentimentOptionsCardResult>
}>): ModuleSignalProducer<'fear-greed'> {
  return {
    async query(input): Promise<readonly SignalWithWindow<'fear-greed'>[]> {
      let result: SentimentOptionsCardResult | undefined
      try {
        result = await deps.readCard({ asOf: input.asOf })
      } catch {
        result = undefined
      }
      const signals = result === undefined
        ? fearGreedUnavailableSignals(input.asOf)
        : buildFearGreedSignals(fearGreedReadingsFromCard(result), input.asOf)
      return signals.flatMap((signal) => {
        const days = fearGreedRuleWindowDays(signal.ruleId)
        return days === undefined ? [] : withRuleWindow([signal], days)
      })
    }
  }
}

function buildSignal(input: Readonly<{
  rule: FearGreedRule
  observedAt: string
  severity: SignalSeverity
  readiness: 'available' | 'unavailable'
  values: Readonly<Record<string, number>>
}>): ModuleSignal<'fear-greed'> | undefined {
  const dedupeKey = buildSignalDedupeKey({
    moduleId: fearGreedSignalPolicy.moduleId,
    ruleId: input.rule.ruleId,
    // 两个读数都是全场读数（指数是全球加密情绪、偏斜是 BTC 单所期权），没有「哪一只」。
    asset: null,
    observedAt: input.observedAt,
    cadence: fearGreedSignalPolicy.cadence
  })
  if (dedupeKey === undefined) return undefined
  return Object.freeze({
    version: moduleSignalContract.version,
    moduleId: fearGreedSignalPolicy.moduleId,
    ruleId: input.rule.ruleId,
    asset: null,
    severity: input.severity,
    observedAt: input.observedAt,
    cadence: fearGreedSignalPolicy.cadence,
    values: input.values,
    dedupeKey,
    readiness: input.readiness,
    triggerOwner: 'module-signal'
  }) satisfies ModuleSignal<'fear-greed'>
}

/** 读数所属那一天（00:00Z）。日期不合规就是 `undefined`，不猜。 */
function instantOf(day: string | undefined): string | undefined {
  if (day === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined
  const instant = `${day}T00:00:00.000Z`
  const parsed = Date.parse(instant)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== day) return undefined
  return instant
}

/** 读不到时退回查询时刻：那一条本来就不是「某天的读数」，它说的是「这一轮没读到」。 */
function canonicalOrUndefined(value: string): string | undefined {
  return isCanonicalSignalTime(value) ? value : undefined
}

export type { FearGreedTriggerHit }
