import { describe, expect, it } from 'vitest'

// The renderer i18n registry is imported here on purpose: this is the one place the two
// vocabularies are compared, so a name added for the model cannot silently differ from the name
// the reader sees. Production code never crosses this boundary in either direction.
import { productText } from '../../../desktop/shared/i18n/productText'
import { analysisModelVocabulary, analysisVocabularyRequiredIds } from '../analysis-runtime/analysisModelVocabulary'

const zh = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.readableNames
const en = productText['en-US'].pages.intelligence.portal.analysisWorkspace.readableNames

describe('analysis model vocabulary', () => {
  it('names every identifier the pipeline can hand the model', () => {
    for (const [kind, ids] of Object.entries(analysisVocabularyRequiredIds)) {
      for (const id of ids) {
        expect(analysisModelVocabulary[kind as keyof typeof analysisModelVocabulary][id], `${kind}:${id}`).toBeTruthy()
      }
    }
  })

  it('says the same thing as the reader-facing i18n registry', () => {
    for (const kind of Object.keys(analysisModelVocabulary) as (keyof typeof analysisModelVocabulary)[]) {
      const model = analysisModelVocabulary[kind]
      expect(Object.keys(zh[kind]).sort(), `${kind} (zh-CN)`).toEqual(Object.keys(model).sort())
      // 词表是"标识符 → 读者名"的自由映射：按 string 索引，别让某一类的字面量键收窄成唯一形状。
      const readerNames: Readonly<Record<string, string>> = zh[kind]
      for (const [id, name] of Object.entries(model)) expect(readerNames[id], `${kind}:${id}`).toBe(name)
    }
  })

  it('keeps the English names complete so no identifier falls back to a machine token', () => {
    for (const kind of Object.keys(analysisModelVocabulary) as (keyof typeof analysisModelVocabulary)[]) {
      expect(Object.keys(en[kind]).sort(), `${kind} (en-US)`).toEqual(Object.keys(analysisModelVocabulary[kind]).sort())
      for (const name of Object.values(en[kind])) expect(name.length).toBeGreaterThan(0)
    }
  })

  it('names exactly the identifiers a reader reported as unreadable', () => {
    expect(analysisModelVocabulary.metric['change-1d-usd']).toBe('1 日变化')
    expect(analysisModelVocabulary.metric['current-usd']).toBe('当前值')
    expect(analysisModelVocabulary.domain['cross-asset']).toBe('跨资产')
    expect(analysisModelVocabulary.term.consensus).toBe('市场预期值')
    expect(analysisModelVocabulary.subject.stablecoins).toBe('稳定币')
    expect(zh.metric['change-7d-usd']).toBe('7 日变化')
    expect(en.metric['change-7d-usd']).toBe('7 day change')
  })
})

describe('三条「确实没有 / 没读到」的缺口名', () => {
  // 架构师 2026-12-07：三个码三处名字必须齐全——中文模型名 ＝ 中文读者名**逐字相等**，英文非空。
  // 缺一个，`readableAnalysisName` 就回落到裸码，机器码会直接进模型、再进正文。
  const codes = ['news-sentiment-none-in-window', 'cross-asset-read-failed', 'cross-asset-legs-missing'] as const

  it('names them in the model vocabulary and the reader copy, word for word', () => {
    for (const code of codes) {
      const modelName = (analysisModelVocabulary.caveat as Readonly<Record<string, string>>)[code]
      expect(modelName, `model name missing for ${code}`).toBeTruthy()
      expect(modelName, `model name is the raw code for ${code}`).not.toBe(code)
      // 模型名与读者名同一句：两处各写一份，改一处忘另一处就会「模型说的和屏幕上的不一样」。
      const zh = productText['zh-CN'].pages.intelligence.portal.analysisWorkspace.readableNames.caveat as Record<string, string>
      const en = productText['en-US'].pages.intelligence.portal.analysisWorkspace.readableNames.caveat as Record<string, string>
      expect(zh[code], `zh reader name for ${code}`).toBe(modelName)
      expect(en[code], `en reader name for ${code}`).toBeTruthy()
    }
  })
})
