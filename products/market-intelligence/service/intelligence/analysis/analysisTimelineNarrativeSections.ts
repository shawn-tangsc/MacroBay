import type { AnalysisSummary } from '../../../contracts/marketAnalysisContracts'

/**
 * 时间轴条目里的**正文四段**（结论 / 论据 / 判断 / 操作建议），只取非空段。
 *
 * 从 `analysisTimelineService` 抽出来：那份文件贴着 500 行门禁，而这一段自身语义完整——
 * 行里读到的顺序与详情同一份 `sessionNarrative`，只是不带标签（用户 2026-12-07：
 * 「就像正常人在给我说话」）。哪一段被丢掉由记录层的 `dataGaps` 点名。
 */
export type TimelineNarrative = Readonly<{
  narrativeSections?: readonly string[]
  /** 芯片的置信度（方向在 `direction` 上）：单独一行，不与正文同段。 */
  narrativeConfidence?: '高' | '中' | '低'
}>

export function narrativeSectionsOf(summary: AnalysisSummary | undefined): TimelineNarrative {
  const narrative = summary?.sessionNarrative
  if (narrative === undefined) return {}
  const sections = [narrative.previous, narrative.judgement, narrative.expectation, narrative.plan]
    .map(section => (typeof section === 'string' ? section.trim() : ''))
    .filter(section => section !== '')
  if (sections.length === 0) return {}
  const confidence = narrative.confidence
  return {
    narrativeSections: sections,
    ...(confidence === '高' || confidence === '中' || confidence === '低' ? { narrativeConfidence: confidence } : {})
  }
}
