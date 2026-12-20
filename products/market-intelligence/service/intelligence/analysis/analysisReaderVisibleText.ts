import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import {
  readerVisibleTextDefect as platformReaderVisibleTextDefect,
  readerVisibleTextRuleOf as platformReaderVisibleTextRuleOf,
  type ReaderVisibleTextDefect
} from '@platform/ai/analysis-run/validation/readerVisibleText'

/**
 * 读者可见正文里**不许出现**的三类机器写法（用户 2026-12-05 真机）：HTML 标签 / 原始机器时刻 /
 * 内部原因码。判据骨架（标签形态、时刻形态、连字符 token 闭集匹配）在平台；
 * 本文件只提供**内部原因码闭集**（数据源查询契约的 `*-query-unavailable` 与上下文缺口码）。
 */
export type { ReaderVisibleTextDefect } from '@platform/ai/analysis-run/validation/readerVisibleText'

export const analysisInternalReasonCodes: readonly string[] = Object.freeze([
  'calendar-query-unavailable',
  'capital-conditions-query-unavailable',
  'fear-greed-query-unavailable',
  'footprint-density-query-unavailable',
  'dvol-query-unavailable',
  'btc-price-query-unavailable',
  'liquidation-map-reference-query-unavailable',
  'long-short-ratio-query-unavailable',
  'vix-query-unavailable',
  'funding-rate-history-query-unavailable',
  'market-divergence-query-unavailable',
  'open-interest-history-query-unavailable',
  'option-skew-query-unavailable',
  ...Object.values(MARKET_ANALYSIS_CONTEXT_CAVEATS)
])

export function readerVisibleTextDefect(value: unknown): ReaderVisibleTextDefect | undefined {
  return platformReaderVisibleTextDefect(value, analysisInternalReasonCodes)
}

export function readerVisibleTextRuleOf(
  value: unknown
): 'analysis-markup-in-body' | 'analysis-raw-instant-in-body' | 'analysis-internal-code-in-body' | undefined {
  return platformReaderVisibleTextRuleOf(value, analysisInternalReasonCodes)
}
