import { describe, expect, it } from 'vitest'

import { resolveSentimentText, sentimentTextKeys, type SentimentTextLanguage } from './tables'

const LOCALES: readonly SentimentTextLanguage[] = ['zh-CN', 'en-US']

describe('sentiment 包内两语码表（fear-greed 设置）', () => {
  it('两语键集完全相等（无多译、无漏译）', () => {
    const zh = [...sentimentTextKeys('zh-CN')].sort()
    const en = [...sentimentTextKeys('en-US')].sort()
    expect(en).toEqual(zh)
  })

  it('每个键在两语都有非空句子', () => {
    for (const locale of LOCALES) {
      for (const key of sentimentTextKeys(locale)) {
        expect(resolveSentimentText(locale, key), `${locale} · ${key}`).not.toBe('')
      }
    }
  })

  it('通用行组件读到的键都在表里', () => {
    for (const key of [
      'settings.intelligenceSources.sourceNames.alternative-fear-greed',
      'settings.intelligenceSources.sourceNames.deribit-options',
      'settings.intelligenceSources.cellEnabled.enable',
      'settings.intelligenceSources.cellEnabled.disable',
      'settings.intelligenceSources.openSourceConfig',
      'settings.intelligenceSources.collectionPolicy.frequency',
      'settings.intelligenceSources.collectionPolicy.collectionPreset',
      'settings.intelligenceSources.collectionPolicy.builtinCadence',
      'settings.intelligenceSources.collectionPolicy.readoutScheduleUnreadable',
      'settings.fearGreed.moduleTitle',
      'settings.fearGreed.cells.index',
      'settings.fearGreed.cells.skew'
    ]) {
      for (const locale of LOCALES) {
        expect(resolveSentimentText(locale, key), `${locale} · ${key}`).not.toBe('')
      }
    }
  })

  it('查不到返回空串；参数占位按调用方给的值替换', () => {
    for (const locale of LOCALES) {
      expect(resolveSentimentText(locale, 'settings.no-such-key')).toBe('')
      expect(resolveSentimentText(locale, 'settings.intelligenceSources.cellEnabled.enable', { cell: 'X' })).toContain('X')
    }
  })
})
