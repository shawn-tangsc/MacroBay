import { isUsEquityTradingDay } from '../macro-calendar/tradingDayCalendar'

import type { CapitalWorkGap, CapitalWorkGapReason, CapitalWorkLeg } from '../store/capitalWorkRecordStore'

/**
 * 缺口：把「这条腿这次为什么没有数」判成**固定枚举**，而不是一句措辞。
 *
 * 用户 2026-12-09 点名的那条：**「ETF 周末没有数」与「ETF 读不到」必须是两个 reason**。
 * 前者是**确实没有**（那个区间本来就没有美股交易日），后者是**读不到**（不知道有没有）。
 * 判据因此不许用「行数 = 0」反推——行数为 0 两种情形都成立，必须问交易日历。
 *
 * 这个文件是纯函数：不读库、不取当前时间、不发请求；日历由调用方注入（默认就是平台那份
 * `isUsEquityTradingDay`），所以在用例里可以造周末、造假期，不用等真实日期。
 */

type LegState = 'available' | 'unavailable' | 'source-disabled'

export type CapitalGapInput = Readonly<{
  stablecoin: Readonly<{
    state: LegState
    /** `dailyFlows` 的条数（已结算日）。 */
    coveredDays: number
    /** 要几天才算窗口齐全（1/7/30 取决于正文要讲哪几格；写最大的那个）。 */
    requiredDays: number
  }>
  etf: Readonly<{
    state: LegState
    /**
     * 这一段要覆盖的日历区间（含两端，`YYYY-MM-DD`）。
     * 只有它能让 `no-sessions` 成立：区间里一个美股交易日都没有。
     */
    window?: Readonly<{ from: string; to: string }>
    coveredSessions: number
    requiredSessions: number
  }>
}>

export type CapitalGapCalendar = (day: string) => boolean

/**
 * 判出缺口清单。三条腿各自独立——一条腿读不到**不许**连坐另一条。
 *
 * 顺序即优先级：读不到/未启用先报（那是状态，不是量的比较），再报「区间没有交易日」，
 * 最后才是「窗口没凑齐」。同一条腿只报它最先成立的那一条，避免一次缺口写出三句同义话。
 */
export function capitalWorkGaps(
  input: CapitalGapInput,
  isTradingDay: CapitalGapCalendar = isUsEquityTradingDay
): readonly CapitalWorkGap[] {
  const gaps: CapitalWorkGap[] = []

  const stablecoin = stablecoinGap(input)
  if (stablecoin !== undefined) gaps.push(stablecoin)

  const etf = etfGap(input, isTradingDay)
  gaps.push(...etf)

  return Object.freeze(gaps)
}

function stablecoinGap(input: CapitalGapInput): CapitalWorkGap | undefined {
  const leg: CapitalWorkLeg = 'stablecoin'
  if (input.stablecoin.state === 'source-disabled') return gap(leg, 'source-disabled')
  if (input.stablecoin.state === 'unavailable') return gap(leg, 'source-unreadable')
  if (input.stablecoin.coveredDays < input.stablecoin.requiredDays) {
    return gap(leg, 'not-yet', `${input.stablecoin.coveredDays}/${input.stablecoin.requiredDays}`)
  }
  return undefined
}

function etfGap(input: CapitalGapInput, isTradingDay: CapitalGapCalendar): readonly CapitalWorkGap[] {
  const { etf } = input
  if (etf.state === 'source-disabled') return [gap('etf-btc', 'source-disabled'), gap('etf-eth', 'source-disabled')]
  if (etf.state === 'unavailable') return [gap('etf-btc', 'source-unreadable'), gap('etf-eth', 'source-unreadable')]
  // **确实没有**：区间里一个交易日都没有。必须有窗口才敢这么判，没有窗口就退回「窗口不够」。
  if (etf.window !== undefined && tradingDaysIn(etf.window, isTradingDay) === 0) {
    return [gap('etf-btc', 'no-sessions', `${etf.window.from}..${etf.window.to}`), gap('etf-eth', 'no-sessions', `${etf.window.from}..${etf.window.to}`)]
  }
  if (etf.coveredSessions < etf.requiredSessions) {
    const detail = `${etf.coveredSessions}/${etf.requiredSessions}`
    return [gap('etf-btc', 'not-yet', detail), gap('etf-eth', 'not-yet', detail)]
  }
  return []
}

/** 闭区间里有多少个美股交易日。区间不合法（缺端点/倒序）时返回 -1，调用方据此不判 `no-sessions`。 */
export function tradingDaysIn(window: Readonly<{ from: string; to: string }>, isTradingDay: CapitalGapCalendar): number {
  const from = Date.parse(`${window.from}T00:00:00.000Z`)
  const to = Date.parse(`${window.to}T00:00:00.000Z`)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return -1
  const dayMs = 24 * 60 * 60 * 1_000
  // 最多算 400 天：再长的区间不是这个模块的窗口，多半是调用方传错了端点。
  if ((to - from) / dayMs > 400) return -1
  let count = 0
  for (let at = from; at <= to; at += dayMs) {
    if (isTradingDay(new Date(at).toISOString().slice(0, 10))) count += 1
  }
  return count
}

function gap(leg: CapitalWorkLeg, reason: CapitalWorkGapReason, detail?: string): CapitalWorkGap {
  return Object.freeze({ leg, reason, ...(detail === undefined ? {} : { detail }) })
}
