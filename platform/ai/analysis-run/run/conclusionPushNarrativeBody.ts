import type { AnalysisReadableNames } from '../contracts/hooks'
import { composePushTriggerSentence, type AnalysisPushLanguage } from './conclusionPushTriggerCopy'

/**
 * 推送正文的**四段版**（用户 2026-12-08）：与时间轴同一份 `narrativeSections`。
 *
 * 没给四段（旧记录）返回 `undefined`，调用方退回「结论 + 建议/避免 + 方向」那套老模板。
 */
/** 推送正文里「四段 + 触发句」这两样：构造器、正文函数、通知对象共用一份形状。 */
export type NarrativePushInput = Readonly<{
  /** 四段（结论/论据/判断/操作建议），与时间轴同一份；旧记录没有就不给。 */
  narrativeSections?: readonly string[]
  /** 读数触发那句的依据。 */
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
}>

export type NarrativePushBindings = Readonly<{
  /** 能力可读名词表（规则名/读数名）；触发句只从这里查名字。 */
  readableNames: AnalysisReadableNames
  /** 能力给的触发句（例如市场状态那几条有结构化的「发生了什么」句子）；返回 undefined 时走通用触发句。 */
  triggerLineOf?: (
    input: Readonly<{ ruleId: string; dataDay?: string; readings: readonly Readonly<{ key: string; value: number }>[] }>,
    language: AnalysisPushLanguage
  ) => string | undefined
}>

export function composeNarrativePushBody(input: Readonly<{
  language: AnalysisPushLanguage
  /** 方向词（已按语言本地化）；保留入参兼容，正文不再印方向。 */
  term: string
}> & NarrativePushInput & NarrativePushBindings): string | undefined {
  const sections = input.narrativeSections
  if (sections === undefined || sections.length === 0) return undefined
  /**
   * 触发句：先走能力给的唯一实现（市场状态等结构化句），没有就用通用触发句。
   */
  const plain = input.trigger === undefined
    ? undefined
    : input.triggerLineOf?.(
        {
          ruleId: input.trigger.ruleId,
          readings: input.trigger.readings,
          ...(input.trigger.dataDay === undefined ? {} : { dataDay: input.trigger.dataDay })
        },
        input.language
      )
  const triggerLine = plain ?? (input.trigger === undefined
    ? undefined
    : composePushTriggerSentence({ language: input.language, ...input.trigger }, { readableNames: input.readableNames }))
  return [
    ...(triggerLine === undefined ? [] : [triggerLine]),
    ...sections
  ].join('\n\n')
}

/**
 * 完整版的两段动作（「建议：」「避免：」各一行）：**空的整行省略**，连标签一起。
 */
export function composePlanLines(
  sessionPlan: Readonly<{ avoid: string; suggested: string }> | undefined,
  language: AnalysisPushLanguage
): readonly string[] {
  if (sessionPlan === undefined) return []
  const copy = language === 'zh-CN' ? { suggested: '建议：', avoid: '避免：' } : { suggested: 'Do: ', avoid: 'Avoid: ' }
  return [
    ...(sessionPlan.suggested.trim() === '' ? [] : [`${copy.suggested}${sessionPlan.suggested.trim()}`]),
    ...(sessionPlan.avoid.trim() === '' ? [] : [`${copy.avoid}${sessionPlan.avoid.trim()}`])
  ]
}
