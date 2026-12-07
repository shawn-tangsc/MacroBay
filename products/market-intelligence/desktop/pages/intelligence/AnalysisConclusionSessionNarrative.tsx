import type { ReactElement } from 'react'

import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineViews'
import type { SessionNarrativeTitles } from './analysisConclusionNarrativeTitles'

/**
 * 结论正文的「人话四段」（外加读数触发时最前面那句「刚刚发生了什么」）。
 *
 * 从 `AnalysisConclusionDetail` 抽出来：那份文件已到 500 行体积门禁，而这一段自身语义完整——
 * 一段一段读的顺序（触发 → 结论 → 依据 → 判断 → 操作建议）只在这一处。
 *
 * 两条规矩写死在这里，不再靠各处记得：
 * - **读数触发**才有开头那句（手动触发一个字都不写，尤其不写「手动发起」）；
 * - **短版也是四段**（用户 2026-12-07：手动/自动都一样），动作段一句话。
 *
 * 动作两行的渲染留在详情组件里：那两行带 `data-session-line`，是推送与详情共用的同一份排版。
 */
type Narrative = NonNullable<MarketAnalysisTimelineDetail['summary']>['sessionNarrative']

/** 触发句要用的名字表：规则名、读数名与两条模板（与时间轴那行同一份账本、同一份文案）。 */
export type TriggerNoteNames = Readonly<{
  ruleUnnamed: string
  triggerSentence: string
  triggerSentenceNoReadings: string
  rule: Readonly<Record<string, string>>
  value: Readonly<Record<string, string>>
}>

/**
 * 正文最开头那句「刚刚发生了什么」：**读数触发才有**。
 *
 * 数据日必须出现（ETF 是交易日、稳定币是 UTC 数据日），不许写「刚刚」；读数只念账本里真有的，
 * 一个都没有就只写规则名 + 数据日，不补数。
 */
export function composeTriggerNote(
  trigger: NonNullable<Narrative>['trigger'],
  names: TriggerNoteNames,
  locale: string
): string | undefined {
  if (trigger === undefined || trigger.dataDay === undefined) return undefined
  const rule = names.rule[trigger.ruleId] ?? names.ruleUnnamed
  const readings = trigger.readings.map((reading) => {
    const label = names.value[reading.key] ?? reading.key
    const percent = /pct|percent/iu.test(reading.key)
    return `${label} ${reading.value.toLocaleString(locale)}${percent ? '%' : ''}`
  })
  const template = readings.length === 0 ? names.triggerSentenceNoReadings : names.triggerSentence
  return template
    .replace('{rule}', rule)
    .replace('{day}', trigger.dataDay)
    .replace('{readings}', readings.length === 0 ? '' : `，${readings.join('，')}`)
}

export function AnalysisConclusionSessionNarrative(input: Readonly<{
  narrative: NonNullable<Narrative>
  titles: SessionNarrativeTitles
  quiet: boolean
  /** 读数触发时那句「刚刚触发：…」；手动触发是 undefined。 */
  triggerNote: string | undefined
  /** 段标题 + 正文的渲染（`DetailGroup` 在详情组件里，这里只收一个渲染函数）。 */
  renderSection: (id: string, title: string, value: string | undefined) => ReactElement
  /** 完整版的动作两行（带 `data-session-line`，由详情组件渲染）；短版不印。 */
  renderPlan: () => ReactElement
}>): ReactElement {
  const { narrative, titles, quiet, triggerNote, renderSection, renderPlan } = input
  return (
    <>
      {/* 读数触发：正文最开头单独一句「刚刚发生了什么」（用户 2026-12-07）；手动没有。 */}
      {triggerNote === undefined ? null : <p className="mi-analysis-timeline__trigger-note">{triggerNote}</p>}
      {renderSection('session-past', titles.previous, narrative.previous)}
      {quiet
        // 短版四段：结论 → 依据 → 判断 → 操作建议（手动/自动都一样）。
        ? <>
          {renderSection('session-cause', titles.judgement, narrative.judgement)}
          {renderSection('session-expectation', titles.expectation, narrative.expectation)}
          {renderSection('session-plan', titles.plan, narrative.plan)}
        </>
        : narrative.kind === 'calendar-event' || narrative.kind === 'market-state'
          || narrative.kind === 'fear-greed' || narrative.kind === 'positioning'
          ? <>
            {renderSection('session-cause', titles.judgement, narrative.judgement)}
            {renderSection('session-expectation', titles.expectation, narrative.expectation)}
            {renderPlan()}
          </>
          : <>
            {renderSection('session-expectation', titles.expectation, narrative.expectation)}
            {renderSection('session-cause', titles.judgement, narrative.judgement)}
            {renderPlan()}
          </>}
    </>
  )
}
