import { describe, expect, it } from 'vitest'

import { triggerLineOf } from '@capabilities/market-watch/browser'
import { marketStateRuleNames } from '@capabilities/market-watch/browser'
import { composeNarrativePushBody as platformComposeNarrativePushBody, type NarrativePushInput } from '@platform/ai/analysis-run/run/conclusionPushNarrativeBody'
import { composePushTriggerSentence, conclusionPushReadableNames, conclusionPushTriggerLineOf } from '../../../notifications/analysisConclusionPushTriggerCopy'

/**
 * 推送那句「刚刚触发」不许漏内部字段（用户 2026-12-14 真机截图）：
 *
 * ```
 * 刚刚触发：规则未记录在 2026-12-14 那天命中，returnPercent 1.068%，thresholdPercent 0.75%。
 * ```
 *
 * 两个根因各一条守卫：**规则名**要能在两份现有名字表里查到（子鼠 12 个在 `marketStateRuleNames`），
 * **读数名**要能在服务侧唯一那份 `triggerReadingNameOf` 里查到。查不到时不许回落到
 * 「规则未记录」，也不许把键名印给读者——宁可不念那个数。
 */
const readings = [
  { key: 'returnPercent', value: 1.0682 },
  { key: 'thresholdPercent', value: 0.75 },
  { key: 'excessPercent', value: 0.3182 }
]

const composeNarrativePushBody = (input: Readonly<{ language: 'zh-CN' | 'en-US'; term: string }> & NarrativePushInput): string | undefined =>
  platformComposeNarrativePushBody({
    ...input,
    readableNames: conclusionPushReadableNames,
    triggerLineOf: conclusionPushTriggerLineOf
  })

const sentenceOf = (ruleId: string) =>
  composeNarrativePushBody({
    language: 'zh-CN', term: '偏多', narrativeSections: ['一段正文。'],
    trigger: { ruleId, dataDay: '2026-12-14', readings }
  }) ?? ''

describe('推送触发句不漏内部字段', () => {
  it('says what happened, with no internal id or key', () => {
    // 子鼠那几类走「发生了什么」那唯一实现：读者看到的是「纳指 15 分钟动了 1.07%」。
    const sentence = sentenceOf('sharp-move-nasdaq')
    expect(sentence).toContain('纳指')
    expect(sentence).toContain('1.07%')
    for (const token of ['sharp-move-nasdaq', 'returnPercent', 'thresholdPercent', 'excessPercent', '规则未记录']) {
      expect(sentence, token).not.toContain(token)
    }
  })

  it('keeps reader names on the rule-name path used by every other rule', () => {
    // 老路径（其余规则走的那条）：规则名取子鼠那份名字表，读数名取服务侧唯一那份。
    const sentence = composePushTriggerSentence({ language: 'zh-CN', ruleId: 'sharp-move-nasdaq', dataDay: '2026-12-14', readings })!
    expect(sentence).toContain('纳指急动')
    expect(sentence).toContain('15 分钟收益')
    expect(sentence).toContain('阈值')
    expect(sentence).toContain('超出阈值')
    for (const token of ['returnPercent', 'thresholdPercent', 'excessPercent', '规则未记录']) {
      expect(sentence, token).not.toContain(token)
    }
  })

  it('uses the same sentence the single implementation produces', () => {
    // 推送先走 `triggerLineOf`（2026-12-10 定的唯一实现），与详情/时间轴同一份文案对象。
    const sameReadings = [{ key: 'returnPercent', value: -0.92 }]
    const body = composeNarrativePushBody({
      language: 'zh-CN', term: '偏多', narrativeSections: ['一段正文。'],
      trigger: { ruleId: 'sharp-move-btc', dataDay: '2026-12-14', readings: sameReadings }
    })!
    expect(body).toContain(triggerLineOf({ ruleId: 'sharp-move-btc', readings: sameReadings }, 'zh-CN')!)
  })

  it('still writes a complete sentence when a rule name is missing', () => {
    // 名字表漏了某个 id：句子照样读得通，只是不点规则名；绝不拼「规则未记录」。
    const sentence = sentenceOf('mystery-rule')
    expect(sentence).toContain('有一条规则命中')
    expect(sentence).not.toContain('规则未记录')
    expect(sentence).not.toContain('mystery-rule')
  })
})

describe('会进账本的规则与读数都必须有读者名', () => {
  it('covers all twelve market-state rule ids', () => {
    const ids = Object.keys(marketStateRuleNames)
    expect(ids).toHaveLength(12)
    for (const id of ids) {
      const sentence = composePushTriggerSentence({ language: 'zh-CN', ruleId: id, dataDay: '2026-12-14', readings })
      expect(sentence, id).toBeDefined()
      expect(sentence, id).not.toContain('规则未记录')
      expect(sentence, id).not.toContain(id)
    }
  })

  it('covers the three readings of this run in both languages', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      const sentence = composePushTriggerSentence({ language, ruleId: 'sharp-move-dxy', dataDay: '2026-12-14', readings })!
      expect(sentence).not.toContain('returnPercent')
      expect(sentence).not.toContain('thresholdPercent')
      expect(sentence).not.toContain('excessPercent')
    }
  })
})
