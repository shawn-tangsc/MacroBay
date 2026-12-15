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
  /** 芯片模板：只有方向（置信度已从读者可见处去掉）。 */
  chipTemplates: Readonly<{ directionOnly: string }>
}>

/**
 * 读数触发才有的那句「触发：…」；手动/盘口没有。
 *
 * 优先读**与详情同一列**（`entry.triggerBasis`，服务端按运行自己的账本证据算出来的）；
 * `triggerStatus.signalBasis` 只作旧行回退——两条路拼出来的句子曾经「详情有、行上没有」。
 */
function triggerNoteOf(input: TimelineRowBodyProps): string | undefined {
  const basis = input.entry.triggerBasis ?? input.entry.triggerStatus?.signalBasis
  const names = input.triggerOrigin as typeof input.triggerOrigin & Readonly<{
    ruleMissing?: string
    triggerWhat?: Readonly<{
      legBtc: string; legEth: string; legNasdaq: string; legDxy: string; legGold: string
    }>
  }>
  if (basis === undefined || names?.triggerSentence === undefined) return undefined
  return composeTriggerNote(basis, ({
    ...names,
    triggerSentence: names.triggerSentence,
    triggerSentenceNoReadings: names.triggerSentenceNoReadings ?? names.triggerSentence,
    // 子鼠那 12 条规则的名字与「发生了什么」的句式来自同一份词条（服务侧表 + productText），
    // 时间轴这一行与详情用同一句，不各拼一套。
    ...(names.ruleMissing === undefined || names.triggerWhat === undefined
      ? {}
      : {
          ruleMissing: names.ruleMissing,
          triggerWhat: names.triggerWhat,
          legNames: {
            btc: names.triggerWhat.legBtc, eth: names.triggerWhat.legEth, nasdaq: names.triggerWhat.legNasdaq,
            dxy: names.triggerWhat.legDxy, gold: names.triggerWhat.legGold
          }
        })
  } as unknown) as import('./AnalysisConclusionSessionNarrative').TriggerNoteNames, input.language)
}

/**
 * 方向**只做牌**，不做句子（用户 2026-12-07：「偏空偏多的 tag 呢？？？」，以及「｜置信度：中 我不关注」）。
 *
 * 以前这里是拿模板拼一行文字（`{direction}｜置信度：{confidence}`），于是带颜色的牌退化成一串字。
 * 现在一律用 `.mi-analysis-timeline__direction` 那颗牌（与结论卡、旧行同一套色 token），
 * 置信度不再出现在读者能看到的地方。
 */
function chipOf(input: TimelineRowBodyProps): string | undefined {
  return input.directionText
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
        <p className="mi-analysis-timeline__narrative-paragraph" data-narrative-paragraph={index} key={`narrative-${index}`}>
          {/* 方向牌内联在**首段开头**（用户 2026-12-07：牌子本来就在头上，和正文不是割裂的）。 */}
          {index !== 0 || chip === undefined
            ? null
            : <span className="mi-analysis-timeline__direction" data-direction={entry.direction ?? undefined}>{chip}</span>}
          {section}
        </p>
      ))}
    </span>
  )
}
