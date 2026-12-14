import { triggerLineOf } from '../../../contracts/analysisTriggerLine'
import { composePushTriggerSentence } from './analysisConclusionPushTriggerCopy'

/**
 * 推送正文的**四段版**（用户 2026-12-08）：与时间轴同一份 `narrativeSections`。
 *
 * 从 `analysisConclusionPush` 抽出来：那份文件贴着 500 行门禁，而这一段自身语义完整——
 * 「段间空一行、不带标签、读数触发先来一句刚刚触发、芯片单独一行」只在这里。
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

export function composeNarrativePushBody(input: Readonly<{
  language: 'zh-CN' | 'en-US'
  /** 方向词（已按语言本地化）。 */
  term: string
}> & NarrativePushInput): string | undefined {
  const sections = input.narrativeSections
  if (sections === undefined || sections.length === 0) return undefined
  /**
   * 触发句：**先走唯一的「发生了什么」实现**（`contracts/analysisTriggerLine`，2026-12-10 定）。
   *
   * 那条实现本来要三面共用，可是推送这一面一直没接，仍然自己拼「规则名 + 读数键」——
   * 于是真机上出现了「规则未记录…returnPercent 1.068%, thresholdPercent 0.75%」
   * （用户 2026-12-14 截图）。子鼠那几条规则在这里给得出完整的人话，其余规则由老表兜底。
   */
  const plain = input.trigger === undefined
    ? undefined
    : triggerLineOf({ ruleId: input.trigger.ruleId, readings: input.trigger.readings, ...(input.trigger.dataDay === undefined ? {} : { dataDay: input.trigger.dataDay }) }, input.language)
  const triggerLine = plain ?? (input.trigger === undefined
    ? undefined
    : composePushTriggerSentence({ language: input.language, ...input.trigger }))
  // 方向不再挂进正文（用户 2026-12-13：polarity 只作内部标签，推送里一个方向字符都不许出现）。
  // 四段原样按空行拼；`term` 仍留在入参里给调用方兼容，这一版不再用它。
  return [
    ...(triggerLine === undefined ? [] : [triggerLine]),
    ...sections
  ].join('\n\n')
}

/**
 * 完整版的两段动作（「建议：」「避免：」各一行）：**空的整行省略**，连标签一起。
 *
 * 2026-12-08 真机：平静日短版 `sessionPlan` 是空串，推送照样印出「建议：」「避免：」两行空壳。
 */
export function composePlanLines(
  sessionPlan: Readonly<{ avoid: string; suggested: string }> | undefined,
  language: 'zh-CN' | 'en-US'
): readonly string[] {
  if (sessionPlan === undefined) return []
  const copy = language === 'zh-CN' ? { suggested: '建议：', avoid: '避免：' } : { suggested: 'Do: ', avoid: 'Avoid: ' }
  return [
    ...(sessionPlan.suggested.trim() === '' ? [] : [`${copy.suggested}${sessionPlan.suggested.trim()}`]),
    ...(sessionPlan.avoid.trim() === '' ? [] : [`${copy.avoid}${sessionPlan.avoid.trim()}`])
  ]
}
