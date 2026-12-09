import { capitalWorkGaps, type CapitalGapInput } from './capitalWorkGaps'
import type { CapitalWorkRecord } from '../store/capitalWorkRecordStore'

/**
 * 把一次资金面分析落成一行工作记录，顺带打一行可统计的日志。
 *
 * **这不是闸门**（用户 2026-12-09 的原则）：写记录失败只记日志、继续跑；记录里的字段缺了就留空，
 * 绝不去改分析结果、不丢段、不判运行失败。读者能看的结论比台账重要。
 *
 * 数据从**这次运行的冻结快照事实**里取（`facts` 一律是 `metric + value` 的数），不从正文里回读——
 * 正文是模型写的，台账要记的是它当时看到的那几个数。
 */
export type CapitalWorkCompletion = Readonly<{
  runId: string
  profileId: string
  triggerKey: string
  asOf: string
  /** 这次运行花了几次模型调用（IO 记录数）。 */
  modelCalls: number
  facts: readonly Readonly<{ metric: string; value: number | null; observedAt?: string }>[]
  narrative?: Readonly<{ direction?: string; confidence?: string }> | null
}>

export type CapitalWorkWriterDeps = Readonly<{
  append: (record: CapitalWorkRecord) => void
  /** 台账写法：一行一条 JSON，`marker` 固定，方便 grep。 */
  log?: (line: Readonly<Record<string, unknown>>) => void
  /** 同一数据日上一条（用来串 `previous_run_id`）。 */
  previousRunOf?: (stablecoinDataDay: string | null) => string | null
  now?: () => string
}>

/** 资金面的两档：只有它们才写这份记录。 */
export function isCapitalWorkProfile(profileId: string): boolean {
  return profileId === 'capital' || profileId === 'capital-quiet'
}

export function createCapitalWorkWriter(deps: CapitalWorkWriterDeps) {
  return (input: CapitalWorkCompletion): void => {
    if (!isCapitalWorkProfile(input.profileId)) return
    try {
      const record = capitalWorkRecordOf(input, deps)
      deps.append(record)
      deps.log?.({
        marker: 'mi-capital-work-record',
        runId: input.runId,
        profile: record.profile,
        triggerKey: input.triggerKey,
        status: 'recorded',
        modelCalls: input.modelCalls,
        stablecoinDataDay: record.stablecoinDataDay,
        etfTradingDay: record.etfTradingDay,
        gapReasons: record.gaps.map((gap) => `${gap.leg}:${gap.reason}`)
      })
    } catch (error) {
      // 台账写不进去不许影响读者：只留一行 warn，运行照常结束。
      deps.log?.({
        marker: 'mi-capital-work-record-failed',
        runId: input.runId,
        profile: input.profileId,
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
}

/** 纯映射：快照事实 → 一行记录。缺口在这里按事实的在场与否判定。 */
export function capitalWorkRecordOf(input: CapitalWorkCompletion, deps: Pick<CapitalWorkWriterDeps, 'previousRunOf' | 'now'>): CapitalWorkRecord {
  const read = (metric: string): number | null => {
    const fact = input.facts.find((entry) => entry.metric === metric && typeof entry.value === 'number')
    return fact === undefined || typeof fact.value !== 'number' ? null : fact.value
  }
  const stablecoinDataDay = dayOf(input.facts.find((entry) => entry.metric === 'current-usd')?.observedAt)
  const etfTradingDay = etfTradingDayOf(input.facts)
  const gaps = capitalWorkGaps(gapInputOf(input))
  return Object.freeze({
    runId: input.runId,
    profile: input.profileId === 'capital-quiet' ? 'capital-quiet' as const : 'capital' as const,
    stablecoinDataDay,
    stablecoinTotalUsd: read('current-usd'),
    stablecoinChange1dUsd: read('change-1d-usd'),
    stablecoinChange7dUsd: read('change-7d-usd'),
    stablecoinChange30dUsd: read('change-30d-usd'),
    // 百分比不在分析快照的事实里（只有美元金额）；这里如实留空，正文也不许自己除。
    stablecoinChange1dPercent: null,
    stablecoinChange7dPercent: null,
    stablecoinChange30dPercent: null,
    stablecoinTodayTotalUsd: null,
    stablecoinCoveredDays: null,
    etfTradingDay,
    etfBtcNetFlowUsd: read('etf-net-flow-usd'),
    etfEthNetFlowUsd: null,
    etfWindow3dUsd: read('etf-net-flow-3d-usd'),
    etfWindow5dUsd: read('etf-net-flow-5d-usd'),
    etfWindow20dUsd: read('etf-net-flow-20d-usd'),
    etfCoveredSessions: null,
    etfRequiredSessions: null,
    etfSourceId: null,
    asOf: input.asOf,
    gaps,
    trigger: Object.freeze({ triggerKey: input.triggerKey, dataDay: stablecoinDataDay ?? etfTradingDay }),
    sections: Object.freeze({
      ...(input.narrative?.direction === undefined ? {} : { direction: input.narrative.direction }),
      ...(input.narrative?.confidence === undefined ? {} : { confidence: input.narrative.confidence })
    }),
    previousRunId: deps.previousRunOf?.(stablecoinDataDay) ?? null,
    createdAt: deps.now?.() ?? new Date().toISOString()
  })
}

/** 两条腿各自的状态：事实一条都没有就是「读不到」，有事实但窗口不够就是「窗口没凑齐」。 */
function gapInputOf(input: CapitalWorkCompletion): CapitalGapInput {
  const stablecoinFacts = input.facts.filter((entry) => entry.metric === 'current-usd' || entry.metric.startsWith('change-'))
  const etfFacts = input.facts.filter((entry) => entry.metric.startsWith('etf-net-flow'))
  return {
    stablecoin: {
      state: stablecoinFacts.length === 0 ? 'unavailable' : 'available',
      // 分析快照不给我们「有多少根柱」；有 7 日那条就按窗口齐全算，否则按缺一天。
      coveredDays: input.facts.some((entry) => entry.metric === 'change-7d-usd') ? 7 : 1,
      requiredDays: 7
    },
    etf: {
      state: etfFacts.length === 0 ? 'unavailable' : 'available',
      coveredSessions: input.facts.some((entry) => entry.metric === 'etf-net-flow-5d-usd') ? 5 : 1,
      requiredSessions: 5
    }
  }
}

function dayOf(instant: string | undefined): string | null {
  return typeof instant === 'string' && /^\d{4}-\d{2}-\d{2}/.test(instant) ? instant.slice(0, 10) : null
}

/** ETF 的交易日：快照事实里带 `observedAt` 的那条就是它所属交易日。 */
function etfTradingDayOf(facts: CapitalWorkCompletion['facts']): string | null {
  const fact = facts.find((entry) => entry.metric.startsWith('etf-net-flow'))
  return dayOf(fact?.observedAt)
}
