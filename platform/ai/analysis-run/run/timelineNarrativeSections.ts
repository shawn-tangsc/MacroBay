/**
 * 时间轴条目里的正文四段（结论 / 论据 / 判断 / 操作建议），只取非空段。
 *
 * 行里读到的顺序与详情同一份 `sessionNarrative`，只是不带标签；哪一段被丢掉由记录层的
 * `dataGaps` 点名。
 */
export type TimelineNarrative = Readonly<{
  narrativeSections?: readonly string[]
  /** 芯片的置信度（方向在 `direction` 上）：单独一行，不与正文同段。 */
  narrativeConfidence?: '高' | '中' | '低'
}>

export type SummaryNarrativeSource = Readonly<{
  sessionNarrative?: Readonly<{
    previous?: unknown
    judgement?: unknown
    expectation?: unknown
    plan?: unknown
    confidence?: unknown
  }>
}>

export function narrativeSectionsOf(summary: SummaryNarrativeSource | undefined): TimelineNarrative {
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
