import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'

/**
 * 读数的人话名（2026-12-12，Chief 派工）：**题面里给模型看的名字，就是核对时用的名字**。
 *
 * 从前题面给的是英文指标 id（`open-interest-change-24h-pct`），模型在正文里把它写成自己的话
 * （「TC 持仓量 24 小时减少 2.11%」），于是读数核对算子一个都对不上，12 个数里 11 个 `unparsed`。
 * 名字只在这里派生一次：题面与算子读同一份，才谈得上「对上」。
 *
 * 名字取自分析词表（`analysisModelVocabulary`：主语 + 指标），查不到就退回标识符本身——
 * 不造第二个名字表，也不为了好看藏起未登记的读数。
 */
export function newsReadingLabelOf(
  fact: Readonly<{ subject?: string | null; metric: string }>,
  vocabulary: MarketAnalysisReadableNames = emptyAnalysisModelVocabulary
): string {
  const subject = (fact.subject ?? '').trim()
  const subjectName = subject === '' ? '' : vocabulary.subject[subject] ?? subject
  const metricName = vocabulary.metric[fact.metric] ?? fact.metric
  const label = `${subjectName} ${metricName}`.trim()
  return label === '' ? fact.metric : label
}
