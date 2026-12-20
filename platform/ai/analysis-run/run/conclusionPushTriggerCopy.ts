import type { AnalysisReadableNames } from '../contracts/hooks'
import { triggerReadingNameOf } from '../prompt/triggerBrief'

export type AnalysisPushLanguage = 'zh-CN' | 'en-US'

export type PushTriggerSentences = Readonly<{
  /** 规则命中且带读数。 */
  hit: string
  /** 规则命中但证据里没有读数：只写规则名 + 数据日，一个数都不补。 */
  hitNoReadings: string
  /** 数据修订（同一天的数被改了）。 */
  revision: string
  /** 补跑（上次没跑成）。 */
  retry: string
  /** 认不出规则名时的**完整句**：不拼「规则未记录」这种半句话。 */
  hitUnnamed: string
}>

/** 推送专用的一组「刚刚触发」句子模板；规则名与读数名由能力可读名词表（`readableNames`）给出。 */
export const analysisConclusionPushTriggerSentences: Readonly<Record<AnalysisPushLanguage, PushTriggerSentences>> = Object.freeze({
  'zh-CN': Object.freeze({
    hit: '刚刚触发：{rule}在 {day} 那天命中{readings}。',
    hitNoReadings: '刚刚触发：{rule}在 {day} 那天命中。',
    revision: '刚刚触发：{rule}在 {day} 那天有数据修订，{label}从 {from} 修到 {to}。',
    retry: '刚刚触发：{rule}在 {day} 那天的分析上次没跑成，这次补跑。',
    hitUnnamed: '刚刚触发：{day} 那天有一条规则命中{readings}。'
  }),
  'en-US': Object.freeze({
    hit: 'Just triggered: {rule} hit on {day}{readings}.',
    hitNoReadings: 'Just triggered: {rule} hit on {day}.',
    revision: 'Just triggered: {rule} had a data revision on {day}; {label} was revised from {from} to {to}.',
    retry: 'Just triggered: the analysis for {rule} on {day} did not finish last time; this is the retry.',
    hitUnnamed: 'Just triggered: a rule fired on {day}{readings}.'
  })
})

export type PushTriggerCopyBindings = Readonly<{
  /**
   * 能力可读名词表（`hooks.readableNames` 形状）：`rule` 类别是触发规则 id → 语言 → 读者名，
   * `value` 类别是账本读数键 → 语言 → 读者名。平台不认识任何具体词条。
   */
  readableNames: AnalysisReadableNames
}>

function readableNameOf(
  readableNames: AnalysisReadableNames,
  category: 'rule' | 'value',
  key: string,
  language: AnalysisPushLanguage
): string | undefined {
  return readableNames[category]?.[key]?.[language]
}

/** 拼一句「刚刚触发」；规则名与读数名只查注入的能力可读名词表，查不到就不编名字。 */
export function composePushTriggerSentence(input: Readonly<{
  language: AnalysisPushLanguage
  ruleId: string
  dataDay?: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  revision?: Readonly<{ key: string; previous: number; current: number }>
  retry?: boolean
}>, bindings: PushTriggerCopyBindings): string | undefined {
  const { language } = input
  if (input.dataDay === undefined) return undefined
  const rule = readableNameOf(bindings.readableNames, 'rule', input.ruleId, language)
  const sentences = analysisConclusionPushTriggerSentences[language]
  const format = (value: number, percent: boolean): string => `${value.toLocaleString()}${percent ? '%' : ''}`
  /**
   * 读数名：先查平台 `triggerReadingNameOf`（触发摘要同一份），再查能力可读名词表的 `value` 类别。
   * **查不到就跳过这一条**——原样印内部键就是事故。
   */
  const valueName = (key: string): string | undefined =>
    triggerReadingNameOf(key, language) ?? readableNameOf(bindings.readableNames, 'value', key, language)
  const readings = input.readings.flatMap((reading) => {
    const label = valueName(reading.key)
    if (label === undefined) return []
    const percent = /pct|percent/iu.test(reading.key)
    return [`${label} ${format(reading.value, percent)}`]
  })
  /** 规则名缺失时用完整句（不拼「规则未记录」）：句子照样读通。 */
  if (rule === undefined) {
    const named = readings.length === 0 ? '' : `，${readings.join('，')}`
    return sentences.hitUnnamed.replace('{day}', input.dataDay).replace('{readings}', named)
  }
  if (input.retry === true) return sentences.retry.replace('{rule}', rule).replace('{day}', input.dataDay)
  if (input.revision !== undefined) {
    const percent = /pct|percent/iu.test(input.revision.key)
    const label = valueName(input.revision.key)
    if (label !== undefined) {
      return sentences.revision
        .replace('{rule}', rule)
        .replace('{day}', input.dataDay)
        .replace('{label}', label)
        .replace('{from}', format(input.revision.previous, percent))
        .replace('{to}', format(input.revision.current, percent))
    }
  }
  const template = readings.length === 0 ? sentences.hitNoReadings : sentences.hit
  return template
    .replace('{rule}', rule)
    .replace('{day}', input.dataDay)
    .replace('{readings}', readings.length === 0 ? '' : `，${readings.join('，')}`)
}
