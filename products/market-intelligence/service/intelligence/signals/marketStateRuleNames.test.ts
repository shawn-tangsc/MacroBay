import { describe, expect, it } from 'vitest'
import { productText } from '../../../desktop/shared/i18n/productText'
import { derivativesText } from '@capabilities/derivatives'
import { marketStateSharpMoveRuleIds } from '@capabilities/market-watch'
import { rangeBreakRuleIds } from '@capabilities/market-watch'
import { readingChangeRuleIds } from '@capabilities/market-watch/browser'
import { marketStateRuleFamilyPhrases, marketStateRuleNames } from '@capabilities/market-watch/browser'

const languages = ['zh-CN', 'en-US'] as const

/**
 * 在读者文案表里按码找那一句 reader 文案：`triggerStatus.reasons` 已随 derivatives 包
 * 搬进 `derivativesText`（T1），产品表里仍保有别处的同名文案，两张都走一遍。
 *
 * 不用固定路径读（`…triggerStatus.reasons`）：路径一挪用例就得跟着改，而这里要守的是
 * 「族名与判定行那四条逐字一致」，与它现在挂在哪一层无关。
 */
function reasonTexts(language: (typeof languages)[number]): Readonly<Record<string, string>> {
  const found: Record<string, string> = {}
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key.startsWith('market-state-') && typeof value === 'string') {
        found[key] ??= value
        continue
      }
      walk(value)
    }
  }
  walk(productText[language])
  walk(derivativesText[language])
  return found
}

/** producer 真正产出的 id，不多不少 12 条。 */
const producedIds = [
  ...Object.values(marketStateSharpMoveRuleIds),
  ...Object.values(rangeBreakRuleIds),
  ...Object.values(readingChangeRuleIds)
]

describe('规则 id 的读者名', () => {
  it('12 条：五条腿的急动、五条腿的区间突破、判读变化两条', () => {
    expect(producedIds).toHaveLength(12)
  })

  it('表里正好是 producer 产出的那 12 个 id，不多一个也不少一个', () => {
    expect(Object.keys(marketStateRuleNames).sort()).toEqual([...producedIds].sort())
  })

  it.each(languages)('%s：每条都有名字，且名字里带着它那条族的族名', language => {
    const key = language === 'zh-CN' ? 'zh' : 'en'
    for (const id of producedIds) {
      const name = marketStateRuleNames[id]
      expect(name, `${id} 没有读者名`).toBeDefined()
      const text = name?.[key] ?? ''
      // 空名等于把 id 顶上屏。
      expect(text.trim(), `${id} 的 ${language} 名字是空的`).not.toBe('')
      // 中文名里出现连字符＝把 kebab 的规则 id 当名字用了（中文名字没有合法的连字符）。
      // 英文侧不查：`three-day range` 这类是正常写法，而英文名若写成 `sharp-move-btc`，
      // 下面的「名字带族名」断言已经会红。
      if (language === 'zh-CN') expect(text, `${id} 的中文名里混进了内部 id`).not.toContain('-')
      // 族名逐字复用：读者在判定行看到「市场急动」，在触发段看到「BTC 急动」。
      expect(text, `${id} 的 ${language} 名字没带族名`).toContain(marketStateRuleFamilyPhrases[name!.reasonCode][key])
    }
  })

  it.each(languages)('%s：族名逐字出现在判定行那四条文案里（判定行与触发段不许两套叫法）', language => {
    const key = language === 'zh-CN' ? 'zh' : 'en'
    const texts = reasonTexts(language)
    for (const [code, phrase] of Object.entries(marketStateRuleFamilyPhrases)) {
      const reason = texts[code]
      expect(reason, `${code} 在 productText 里找不到 ${language} 文案`).toBeDefined()
      expect(reason, `${code} 的 ${language} 文案里没有族名「${phrase[key]}」`).toContain(phrase[key])
    }
  })
})
