import { describe, expect, it } from 'vitest'
import { productText } from './productText'

const RULE_TRIGGER_KEY = 'pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger'

/** 殿上按 `set(titleKey, params)` 取句子：这里照同一条键路走一遍，不另抄模板。 */
function templateOf(language: 'zh-CN' | 'en-US'): string {
  const words = RULE_TRIGGER_KEY.split('.')
  let node: unknown = productText[language]
  for (const word of words) {
    if (typeof node !== 'object' || node === null) return ''
    node = (node as Record<string, unknown>)[word]
  }
  return typeof node === 'string' ? node : ''
}

function render(language: 'zh-CN' | 'en-US', object: string): string {
  return templateOf(language).replaceAll('{object}', object)
}

/**
 * 「对象写进库里、模板里没有占位，殿上还是裸类型」——这是 2026-12-11 那一行的真病：
 * 写侧补了 `titleParams.object`，模板仍是「子鼠 · 行情观察台 · 规则触发」，多出来的参数没人印。
 */
describe('子鼠规则触发那一行：殿上读得出对象', () => {
  it('标题模板带 {object}，填真对象后整句读得出来', () => {
    expect(templateOf('zh-CN')).toContain('{object}')
    expect(render('zh-CN', 'BTC 突破近三日区间')).toBe('行情观察台 · BTC 突破近三日区间')
    expect(templateOf('en-US')).toContain('{object}')
    expect(render('en-US', 'BTC broke its 3-day range')).toBe('Market state · BTC broke its 3-day range')
  })

  it('中英两种语言同一处占位，不各写一套', () => {
    expect(templateOf('zh-CN').match(/\{object\}/g)).toHaveLength(1)
    expect(templateOf('en-US').match(/\{object\}/g)).toHaveLength(1)
  })
})
