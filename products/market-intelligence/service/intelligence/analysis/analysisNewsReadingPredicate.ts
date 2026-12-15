import type { AgentFact } from '../../../contracts/marketAnalysisContracts'
import { MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS } from '../../../contracts/marketAnalysisContracts'

/**
 * 新闻线「什么算盘面读数」「什么算日历事实」：**唯一一份**（2026-12-07）。
 *
 * 提示词按它挑要发给模型的读数，校验按它判「这条 check 引的是不是市场事实」——两处各写一份，
 * 就是「模型按提示词选、校验按另一套拒」：改了次数没改口径，整条解读会被自己拒掉。
 */
const MARKET_DOMAINS: ReadonlySet<string> = new Set(['capital', 'funding', 'cross-asset', 'macro'])

export function isMarketReading(fact: Pick<AgentFact, 'domain' | 'metric'>): boolean {
  return MARKET_DOMAINS.has(fact.domain) && fact.metric !== 'news-sentiment' && fact.metric !== 'event-excerpt'
}

export function isCalendarFact(fact: Pick<AgentFact, 'metric'>): boolean {
  return Object.values(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS).includes(fact.metric as never)
}
