/**
 * 推送正文里那句「刚刚触发」的**文案与规则名**（服务端一份，推送专用）。
 *
 * 为什么服务端要有一份：推送正文在服务端拼（`buildAnalysisConclusionBody`），那里拿不到渲染层的
 * `productText`（主进程不许 import 渲染层代码）。这和推送现有的 `建议/避免` 文案同一个先例：
 * **只服务推送**的一小份双语文案。
 *
 * 两处必须一致：规则人名与读数名必须和 `productText` 的 `triggerOrigin.rule` / `.value` 逐字相同，
 * 否则读者在推送里看到的名字和详情里不一样。守卫 `analysisConclusionPushTriggerCopy.test.ts`
 * 逐条比对，缺一个或写错一个字都红——这份表只是**搬运**，不是第二份命名权。
 */
import { marketStateRuleNames } from '@capabilities/market-watch/browser'
import { triggerReadingNameOf } from '@platform/ai/analysis-run/prompt/triggerBrief'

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

export const analysisConclusionPushTriggerCopy: Readonly<{
  sentences: Readonly<Record<AnalysisPushLanguage, PushTriggerSentences>>
  rule: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>>
  value: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>>
  ruleUnnamed: Readonly<Record<AnalysisPushLanguage, string>>
}> = Object.freeze({
  sentences: Object.freeze({
    'zh-CN': Object.freeze({
      hit: '刚刚触发：{rule}在 {day} 那天命中{readings}。',
      hitNoReadings: '刚刚触发：{rule}在 {day} 那天命中。',
      revision: '刚刚触发：{rule}在 {day} 那天有数据修订，{label}从 {from} 修到 {to}。',
      retry: '刚刚触发：{rule}在 {day} 那天的分析上次没跑成，这次补跑。',
      /**
       * 认不出规则名时**说完整的话**，不拼「规则未记录」的半成品（2026-12-09 定的口径）。
       * 这条只在名字表真的漏了某个 id 时出现，守卫会把漏的 id 逐个点出来。
       */
      hitUnnamed: '刚刚触发：{day} 那天有一条规则命中{readings}。'
    }),
    'en-US': Object.freeze({
      hit: 'Just triggered: {rule} hit on {day}{readings}.',
      hitNoReadings: 'Just triggered: {rule} hit on {day}.',
      revision: 'Just triggered: {rule} had a data revision on {day}; {label} was revised from {from} to {to}.',
      retry: 'Just triggered: the analysis for {rule} on {day} did not finish last time; this is the retry.',
      hitUnnamed: 'Just triggered: a rule fired on {day}{readings}.'
    })
  }),
  // 与 productText 的 `triggerOrigin.rule` 逐字一致（守卫比对）。
  rule: Object.freeze({
    'zh-CN': Object.freeze({
      'etf-flow-anomaly': 'ETF 净流异常',
      'funding-sign-flip': '费率符号反转',
      'macro-surprise': '日历发布偏离',
      'oi-liquidation-proxy': '持仓骤降（强平嫌疑）',
      'oi-short-liquidation-proxy': '空头强平嫌疑',
      'stablecoin-daily-jump': '稳定币单日跳变',
      'stablecoin-direction-flip': '稳定币流向翻转',
      'stablecoin-flow-7d': '稳定币 7 日净流',
      'stablecoin-daily-arrival': '稳定币新数据日到货'
    }),
    'en-US': Object.freeze({
      'etf-flow-anomaly': 'ETF flow anomaly',
      'funding-sign-flip': 'Funding rate sign flip',
      'macro-surprise': 'Calendar release surprise',
      'oi-liquidation-proxy': 'Open interest slide (liquidation proxy)',
      'oi-short-liquidation-proxy': 'Short liquidation proxy',
      'stablecoin-daily-jump': 'Stablecoin one-day jump',
      'stablecoin-direction-flip': 'Stablecoin flow reversal',
      'stablecoin-flow-7d': 'Stablecoin 7-day net flow',
      'stablecoin-daily-arrival': 'Stablecoin data-day arrival'
    })
  }),
  // 与 productText 的 `triggerOrigin.value` 一致（只列推送会念到的那几个）。
  value: Object.freeze({
    'zh-CN': Object.freeze({ netFlowUsd: '净流出', thresholdPct: '阈值' }),
    'en-US': Object.freeze({ netFlowUsd: 'Net flow', thresholdPct: 'Threshold' })
  }),
  ruleUnnamed: Object.freeze({ 'zh-CN': '规则未记录', 'en-US': 'Rule not recorded' })
})

/** 拼一句「刚刚触发」；读不到规则名就用「规则未记录」，绝不印内部 id。 */
export function composePushTriggerSentence(input: Readonly<{
  language: AnalysisPushLanguage
  ruleId: string
  dataDay?: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  revision?: Readonly<{ key: string; previous: number; current: number }>
  retry?: boolean
}>): string | undefined {
  const { language } = input
  if (input.dataDay === undefined) return undefined
  /**
   * 规则名只从**两处现有名字表**取：子鼠那 12 个由产出线维护（`marketStateRuleNames`），
   * 其余九条是这份搬运表。**不再回落到「规则未记录」**——那是半句话，读者看不懂。
   */
  const rule = marketStateRuleNames[input.ruleId]?.[language === 'zh-CN' ? 'zh' : 'en']
    ?? analysisConclusionPushTriggerCopy.rule[language][input.ruleId]
  const sentences = analysisConclusionPushTriggerCopy.sentences[language]
  const format = (value: number, percent: boolean): string => `${value.toLocaleString()}${percent ? '%' : ''}`
  /**
   * 读数名：先查服务侧唯一那份（`triggerReadingNameOf`，与触发摘要同源），再查这份搬运表。
   * **查不到就返回 `undefined`**，由调用处跳过这一条——原样印 `returnPercent` 就是这次的事故。
   */
  const valueName = (key: string): string | undefined =>
    triggerReadingNameOf(key, language) ?? analysisConclusionPushTriggerCopy.value[language][key]
  const readings = input.readings.flatMap((reading) => {
    const label = valueName(reading.key)
    if (label === undefined) return []
    const percent = /pct|percent/iu.test(reading.key)
    return [`${label} ${format(reading.value, percent)}`]
  })
  /** 规则名缺失时用完整句（不拼「规则未记录」）：句子照样读通，缺的那一格由守卫点出来。 */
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
