import { describe, expect, it } from 'vitest'
import { productText } from './productText'

const RULE_TRIGGER_KEY = 'pages.intelligence.portal.dashboard.workLog.title.dog.ruleTrigger'
const AI_ACTION_KEY = 'pages.intelligence.portal.dashboard.workLog.title.dog.aiAction'

/** 殿上按 `set(titleKey, params)` 取句子：这里照同一条键路走一遍，不另抄模板。 */
function templateOf(key: string, language: 'zh-CN' | 'en-US'): string {
  const words = key.split('.')
  let node: unknown = productText[language]
  for (const word of words) {
    if (typeof node !== 'object' || node === null) return ''
    node = (node as Record<string, unknown>)[word]
  }
  return typeof node === 'string' ? node : ''
}

function render(key: string, language: 'zh-CN' | 'en-US', object: string): string {
  return templateOf(key, language).replaceAll('{object}', object)
}

/**
 * 「对象写进库里、模板里没有占位，殿上还是裸类型」——戌狗那行 2026-12-11 之前一直是
 * 「戌狗 · 合约赌坊 · 规则触发」（2026-12-11 用户把模块改名为「合约赌坊」）。对象的唯一格式是「{品种} {事件词} {数值}」，
 * 品种/事件/数值都不带模块名，所以模块名前缀只在模板里出现一次。
 */
describe('戌狗那两行：殿上读得出对象', () => {
  const object = 'BTC 永续 · 费率反转 -0.021%'

  it('规则触发与动作两种键都带占位，填真对象后整句读得出来', () => {
    expect(render(RULE_TRIGGER_KEY, 'zh-CN', object)).toBe('合约赌坊 · BTC 永续 · 费率反转 -0.021%')
    expect(render(AI_ACTION_KEY, 'zh-CN', 'ETH 永续 · 持仓 21.8 亿美元 +2.9%')).toBe('合约赌坊 · ETH 永续 · 持仓 21.8 亿美元 +2.9%')
  })

  it('中英两种语言同一处占位，不各写一套', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      expect(templateOf(RULE_TRIGGER_KEY, language).match(/\{object\}/g)).toHaveLength(1)
      expect(templateOf(AI_ACTION_KEY, language).match(/\{object\}/g)).toHaveLength(1)
    }
  })

  it('模板里不再有死句', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const key of [RULE_TRIGGER_KEY, AI_ACTION_KEY]) {
        const template = templateOf(key, language)
        expect(template).not.toContain('规则触发')
        expect(template).not.toContain('rule fired')
        expect(template).not.toContain('动作')
        expect(template).not.toContain('action')
      }
    }
  })
})
