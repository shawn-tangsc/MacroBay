import type { NewsSentimentAutoAnalysisView } from '../../../../service/intelligence/news-sentiment/newsSentimentAutoAnalysis'

/**
 * 卡片上那句「未触发：原因」。
 *
 * 码不上屏：查不到句子就落 `reasonUnknown`，这是兜底、不该是常态。只有 `not-triggered` 出句子——
 * 已排上（`pending`）和已经跑过（`published`）不解释「为什么没跑」，它们本来就在跑或跑过了。
 */
export type NewsSentimentAutoAnalysisCopy = Readonly<{
  label: string
  separator: string
  reasonUnknown: string
  reasons: Readonly<Record<string, string>>
}>

export function newsSentimentAutoAnalysisSentence(
  copy: NewsSentimentAutoAnalysisCopy,
  view: NewsSentimentAutoAnalysisView | undefined
): string | undefined {
  if (view === undefined || view.state !== 'not-triggered') return undefined
  const reason = view.reasonCode === undefined ? undefined : copy.reasons[view.reasonCode]
  return `${copy.label}${copy.separator}${reason ?? copy.reasonUnknown}`
}