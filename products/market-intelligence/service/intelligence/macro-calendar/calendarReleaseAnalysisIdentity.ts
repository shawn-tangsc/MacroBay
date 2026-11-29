import { buildSignalDedupeKey } from '../../../contracts/moduleSignal'
import type { MarketCalendarAnalysisPhase } from './marketCalendarAnalysisDueTable'

/**
 * 日历发布分析的**运行身份**：写入口（入队）与读入口（回问「跑成没成」）共用的唯一一份算法。
 *
 * 为什么必须共用：扫描要按同一个去重键回问账本；两处各拼一遍参数，改一处忘一处时
 * 键就对不上——表现为「跑成了却永远查不到」，而那正是这一条缺陷的形态（首份永远不是 done）。
 *
 * 口径（§3.6）：
 * - 规则名按阶段分：首份与复盘是同一场发布的两份分析，混成一个规则名会让账本分不清买的是哪份；
 * - 去重键用合同里那一个 `buildSignalDedupeKey`，时刻桶由 cadence 决定；
 * - `observedAt` 取**到点时刻**（dueAt），不取「现在」——信号描述的是这件事什么时候该发生。
 */
export const calendarReleaseAnalysisRuleIdByPhase = Object.freeze({
  initial: 'release-initial', review: 'release-review'
} as const)

export const calendarReleaseAnalysisTriggerKeyByPhase = Object.freeze({
  initial: 'signal.macro-calendar.release-initial', review: 'signal.macro-calendar.release-review'
} as const)

/** 与待跑表的 `due_at` 偏移同一份数字：写在这里只是为了让账本那行自解释。 */
export const calendarReleaseAnalysisDueOffsetMinutesByPhase = Object.freeze({ initial: 15, review: 60 } as const)

const BUCKET_MS = 15 * 60 * 1_000

/** 这一份运行的信号去重键；时刻形状不对时返回 `undefined`（调用方据此拒收，不静默丢）。 */
export function calendarReleaseAnalysisDedupeKey(input: Readonly<{
  phase: MarketCalendarAnalysisPhase
  dueAt: string
}>): string | undefined {
  return buildSignalDedupeKey({
    moduleId: 'macro-calendar',
    ruleId: calendarReleaseAnalysisRuleIdByPhase[input.phase],
    // 一场发布不属于某个币：`asset: null` 是合法值，条目路径才有资产。
    asset: null,
    observedAt: input.dueAt,
    cadence: Object.freeze({ kind: 'intraday' as const, bucketMs: BUCKET_MS })
  })
}
