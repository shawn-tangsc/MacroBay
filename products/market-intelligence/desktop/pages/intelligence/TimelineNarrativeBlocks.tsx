import type { ReactElement } from 'react'

import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { composeTriggerNote } from './AnalysisConclusionSessionNarrative'
import type { TriggerOriginNames } from './AnalysisTriggerStatusLine'

/**
 * 时间轴那一条的**正文**（用户 2026-12-07：像正常人说话、段间空一行、**不许带标签**）。
 *
 * 从 `MarketAnalysisTimeline` 抽出来：那份文件贴着 500 行门禁，而这一段自身语义完整——
 * 读者读到的顺序（触发 → 结论 → 论据 → 判断 → 操作建议 → 芯片）只在这一处。
 *
 * 两条分支：
 * - 记录里带四段（`narrativeSections`）→ 每段独立成块、段间空行；**正文不出现「结论 / 论据 /
 *   判断 / 操作建议」这几个标签词**，结构靠顺序与空行表达；芯片单独一行；
 * - 旧记录只有一句摘要 → 照旧一行（方向 chip 与摘要同行）。
 *
 * 读数触发时最前面那句「刚刚触发」与「最近一次判定」那行**同一份账本**；手动触发没有它。
 */
export type TimelineRowBodyProps = Readonly<{
  entry: MarketAnalysisTimelineEntry
  /** 已按语言本地化好的方向词（没有方向就是 undefined）。 */
  directionText: string | undefined
  /** 旧记录的摘要（含方向词清洗）；只有 `narrativeSections` 缺席时才用。 */
  rowExcerpt: string | undefined
  /** 旧记录的兜底摘要。 */
  excerptFallback: string | undefined
  /** 规则名/读数名与触发句模板（与详情同一份文案）。 */
  triggerOrigin: TriggerOriginNames | undefined
  language: 'zh-CN' | 'en-US'
  /** 芯片两条模板：「方向｜置信度：中」与只有方向。 */
  chipTemplates: Readonly<{ withConfidence: string; directionOnly: string }>
}>

/** 读数触发才有的那句「刚刚发生了什么」；手动/盘口没有。 */
function triggerNoteOf(input: TimelineRowBodyProps): string | undefined {
  const basis = input.entry.triggerStatus?.signalBasis
  const names = input.triggerOrigin
  if (basis === undefined || names?.triggerSentence === undefined) return undefined
  return composeTriggerNote(basis, {
    ...names,
    triggerSentence: names.triggerSentence,
    triggerSentenceNoReadings: names.triggerSentenceNoReadings ?? names.triggerSentence
  }, input.language)
}

/** 芯片那一行（方向 + 置信度）；没有方向就整行不出现。 */
function chipOf(input: TimelineRowBodyProps): string | undefined {
  const { directionText, entry, chipTemplates } = input
  if (directionText === undefined) return undefined
  const template = entry.narrativeConfidence === undefined ? chipTemplates.directionOnly : chipTemplates.withConfidence
  return template.replace('{direction}', directionText).replace('{confidence}', entry.narrativeConfidence ?? '')
}

export function TimelineRowBody(input: TimelineRowBodyProps): ReactElement | null {
  const { entry, directionText, rowExcerpt, excerptFallback, language } = input
  if (entry.narrativeSections === undefined) {
    if (directionText === undefined && entry.safeExcerpt === null) return null
    return <span className="mi-analysis-timeline__headline">
      {directionText === undefined ? null : <span className="mi-analysis-timeline__direction" data-direction={entry.direction ?? undefined}>{directionText}</span>}
      {entry.safeExcerpt === null ? null : <span className="mi-analysis-timeline__conclusion-line">{rowExcerpt ?? excerptFallback}</span>}
    </span>
  }
  const triggerNote = triggerNoteOf(input)
  const chip = chipOf(input)
  return (
    <span className="mi-analysis-timeline__narrative" lang={language}>
      {triggerNote === undefined
        ? null
        : <p className="mi-analysis-timeline__narrative-trigger" data-narrative-paragraph="trigger">{triggerNote}</p>}
      {entry.narrativeSections.map((section, index) => (
        <p className="mi-analysis-timeline__narrative-paragraph" data-narrative-paragraph={index} key={`narrative-${index}`}>{section}</p>
      ))}
      {chip === undefined
        ? null
        : <p className="mi-analysis-timeline__narrative-chip" data-narrative-paragraph="chip">{chip}</p>}
    </span>
  )
}
