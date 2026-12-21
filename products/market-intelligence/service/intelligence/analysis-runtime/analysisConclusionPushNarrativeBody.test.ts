import { describe, expect, it } from 'vitest'

import { productText } from '../../../desktop/shared/i18n/productText'
import { buildAnalysisConclusionBody } from '../../../notifications/analysisConclusionPush'
import { composeNarrativePushBody as platformComposeNarrativePushBody, type NarrativePushInput } from '@platform/ai/analysis-run/run/conclusionPushNarrativeBody'
import {
  analysisConclusionPushTriggerCopy,
  composePushTriggerSentence,
  conclusionPushReadableNames,
  conclusionPushTriggerLineOf
} from '../../../notifications/analysisConclusionPushTriggerCopy'

const composeNarrativePushBody = (input: Readonly<{ language: 'zh-CN' | 'en-US'; term: string }> & NarrativePushInput): string | undefined =>
  platformComposeNarrativePushBody({
    ...input,
    readableNames: conclusionPushReadableNames,
    triggerLineOf: conclusionPushTriggerLineOf
  })

/**
 * 推送正文（用户 2026-12-08，真机 14:05 `mi-ar-2254e596…`）：
 *
 * 1. **空的内容不许印标签**：短版 `sessionPlan` 是空串，推送照样印出「建议：」「避免：」两行空壳；
 * 2. **推送与时间轴同源**：用 `narrativeSections`（四段、段间空行、不带标签），不再用老模板；
 * 3. 读数触发时最前面是「刚刚触发」那句；
 * 4. 短版 `action` 的答案就是第四段，不能因为 `sessionPlan` 为空就丢掉。
 */
const SECTIONS = [
  '稳定币总量转为净流入：总供给 2785.99 亿美元，最近一个完整 24 小时净增 4.62 亿美元。',
  '三个窗口的方向并不一致：7 日仍是净流出，30 日累计净流出更多。ETF 那条腿这次没读到。',
  '这是存量回补而不是新资金推动；7 日转正这条判断先不改。',
  '先不动，等下一轮 7 日累计方向出来再决定。'
]

describe('推送正文：四段', () => {
  it('短版（sessionPlan 为空）：不出现「建议」「避免」字样', () => {
    const body = buildAnalysisConclusionBody({
      summary: SECTIONS[0]!, direction: 'range',
      sessionPlan: { suggested: '', avoid: '' },
      narrativeSections: SECTIONS
    })
    expect(body.text).not.toContain('建议')
    expect(body.text).not.toContain('避免')
    // 四段全在，且动作段（第四段）没被丢。
    for (const section of SECTIONS) expect(body.text).toContain(section)
  })

  it('四段之间空一行、不带标签；不再挂方向芯片', () => {
    const text = composeNarrativePushBody({ language: 'zh-CN', term: '震荡', narrativeSections: SECTIONS })!
    // 四段 = 四块；方向那一块已删（用户 2026-12-13）。
    expect(text.split('\n\n')).toHaveLength(4)
    expect(text).not.toContain('【')
    expect(text).not.toContain('震荡')
    for (const label of ['结论：', '论据：', '判断：', '操作建议：']) expect(text).not.toContain(label)
  })

  it('五种方向各跑一次：四段版正文里不许出现方向标记', () => {
    // 两个正文生成器都要守住：这条管 narrative 版，`analysisConclusionPush.test.ts` 管老模板。
    for (const [term, marks] of [['偏多', ['偏多', '【']], ['偏空', ['偏空', '【']], ['震荡', ['震荡', '【']],
      ['暂不判断', ['暂不判断', '【']], ['信号冲突', ['信号冲突', '【']]] as const) {
      const text = composeNarrativePushBody({ language: 'zh-CN', term, narrativeSections: SECTIONS })!
      for (const mark of marks) expect(text, term).not.toContain(mark)
    }
  })

  it('读数触发：最前面多一句「刚刚触发」，含规则名与数据日', () => {
    const text = composeNarrativePushBody({
      language: 'zh-CN', term: '震荡', narrativeSections: SECTIONS,
      trigger: { ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [{ key: 'netFlowUsd', value: -480_000_000 }] }
    })!
    expect(text.startsWith('刚刚触发：ETF 净流异常在 2026-12-04 那天命中')).toBe(true)
  })

  it('老模板路径（没有四段）上，空的 sessionPlan 也不许印空标签', () => {
    // 真机 14:05 那种记录：短版没有 plan 那一问，`sessionPlan` 是空串；
    // 老模板照样把「建议：」「避免：」印了出来——这一条钉的就是它。
    const body = buildAnalysisConclusionBody({
      summary: '稳定币总量转为净流入。', direction: 'range',
      sessionPlan: { suggested: '', avoid: '' }
    })
    expect(body.text).not.toContain('建议')
    expect(body.text).not.toContain('避免')
  })

  it('长版（sessionPlan 有值）：动作两行照旧出现', () => {
    const body = buildAnalysisConclusionBody({
      summary: '这一盘偏震荡。', direction: 'range',
      sessionPlan: { suggested: '分批', avoid: '满仓' }
    })
    expect(body.text).toContain('建议：分批')
    expect(body.text).toContain('避免：满仓')
  })

  it('规则名/读数名与渲染层文案逐字一致（这份表只是搬运，不是第二份命名权）', () => {
    const triggerOrigin = (locale: 'zh-CN' | 'en-US') =>
      productText[locale].pages.intelligence.portal.analysisWorkspace.triggerOrigin as unknown as Readonly<{
        rule: Record<string, string>
        value: Record<string, string>
        ruleUnnamed: string
      }>
    const zh = triggerOrigin('zh-CN')
    const en = triggerOrigin('en-US')
    for (const [ruleId, name] of Object.entries(analysisConclusionPushTriggerCopy.rule['zh-CN'])) {
      expect(zh.rule[ruleId], ruleId).toBe(name)
      expect(en.rule[ruleId], ruleId).toBe(analysisConclusionPushTriggerCopy.rule['en-US'][ruleId])
    }
    for (const [key, name] of Object.entries(analysisConclusionPushTriggerCopy.value['zh-CN'])) {
      expect(zh.value[key], key).toBe(name)
    }
    expect(analysisConclusionPushTriggerCopy.ruleUnnamed['zh-CN']).toBe(zh.ruleUnnamed)
  })

  it('修订与补跑各有各的句子', () => {
    expect(composePushTriggerSentence({
      language: 'zh-CN', ruleId: 'etf-flow-anomaly', dataDay: '2026-12-04', readings: [],
      revision: { key: 'netFlowUsd', previous: -480_000_000, current: -1_060_000_000 }
    })).toContain('数据修订')
    expect(composePushTriggerSentence({
      language: 'zh-CN', ruleId: 'stablecoin-daily-arrival', dataDay: '2026-12-07', readings: [], retry: true
    })).toContain('补跑')
  })
})
