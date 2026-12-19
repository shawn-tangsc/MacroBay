import type { AgentFact } from '@capabilities/briefing/browser'
import { readableAnalysisFactValue } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'

/**
 * 读数里那个数字怎么写成字：与正文同一份格式化（百分比带 %、大数说「亿美元」）。
 *
 * 原样拼会把 `-0.31859433124031833 percent` 塞进题面（真机样本里就是），模型于是照抄一串浮点到正文里。
 * 这里**只决定数字长什么样**：行的结构与「上一期 / 变动」怎么算，全在 `newsReadingBaselineLineOf` 一处。
 *
 * 从 `newsInterpretationRoundsRun` 抽出（2026-12-20）：那个文件贴着 500 行上限。
 */
export function readingValueText(
  fact: AgentFact,
  value: number | string | null,
  unit: string | null,
  language: 'zh-CN' | 'en-US',
  vocabulary: MarketAnalysisReadableNames = emptyAnalysisModelVocabulary
): string {
  // 资金费率这类百分数是 0.0028% 量级：按读者侧那两位小数舍成 0% 就没法核对了
  // （真机 `mi-ar-18dfa9ad`：现值 0.002755% 印成「0%」）。题面里按量级多给几位。
  if (typeof value === 'number' && (unit === 'percent' || unit === 'relative-percent')) {
    const magnitude = Math.abs(value)
    const digits = magnitude >= 1 ? 2 : magnitude >= 0.01 ? 3 : 4
    const rounded = Number(value.toFixed(digits))
    return `${rounded > 0 ? '+' : ''}${rounded}%`
  }
  // 其余（美元大数、状态词）走与正文同一份格式化；非数值读数也在这里翻，别让题面印内部码。
  return readableAnalysisFactValue(
    vocabulary, String(fact.metric ?? ''), value, unit, language
  ) ?? String(value ?? '')
}
