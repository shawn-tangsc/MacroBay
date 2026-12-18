import { describe, expect, it } from 'vitest'

import {
  FILE_EXEMPTIONS,
  baselineReasonProblems,
  compareWithBaseline,
  isExcludedVocabularyFile,
  isProductVocabulary,
  productVocabularyLine,
  vocabularyOffendersOf
} from './check-product-vocabulary.mts'

/**
 * 两个方向都要红：
 * - **新增**：有人把产品概念又写进平台侧 —— 这是这条规则要防的全部；
 * - **过期**：清单里的文件已经清干净却没删掉 —— 不清就变成「只增不减」的假账，
 *   和文件体积基线一个道理。
 */

describe('产品词守卫', () => {
  it('认得产品概念：事件 id、产品包名、模块名、资产缩写', () => {
    expect(isProductVocabulary("import { x } from '@products/market-intelligence/product.manifest'")).toBe(true)
    expect(isProductVocabulary("import { x } from '@products/index'")).toBe(true)
    expect(isProductVocabulary("import { x } from '../../products/whatever'")).toBe(true)
    expect(isProductVocabulary("eventTypeId: 'market-intelligence.briefing.failed'")).toBe(true)
    expect(isProductVocabulary("moduleId: 'OI'")).toBe(true)
    expect(isProductVocabulary("const asset = 'ETF'")).toBe(true)
    expect(isProductVocabulary('const handler = getBriefingPoster')).toBe(true)
    expect(isProductVocabulary('const scope = newsSentiment')).toBe(true)
    expect(isProductVocabulary('const rows = etfFlows')).toBe(true)
    expect(isProductVocabulary('const product = marketIntelligence')).toBe(true)
  })

  it('不误伤通用词：platform 前缀、普通英文、缩写只在独立成词时算', () => {
    expect(isProductVocabulary("eventTypeId: 'platform.job.failed-terminal'")).toBe(false)
    expect(isProductVocabulary('const taskName = user name value')).toBe(false)
    // `VOID` / `OFFER` 里的 OI / ET 不该被当成资产缩写。
    expect(isProductVocabulary('const VOIDED = OFFERING')).toBe(false)
    expect(isProductVocabulary('const market = 1')).toBe(false)
    expect(isProductVocabulary('const oil = pointOf')).toBe(false)
  })

  it('新增命中即红', () => {
    expect(compareWithBaseline(['platform/a.ts', 'platform/b.ts'], ['platform/a.ts'])).toEqual({
      added: ['platform/b.ts'],
      stale: []
    })
  })

  it('清干净却没删清单也要红', () => {
    expect(compareWithBaseline(['platform/a.ts'], ['platform/a.ts', 'platform/c.ts'])).toEqual({
      added: [],
      stale: ['platform/c.ts']
    })
  })

  it('生成接缝按行豁免：只剔除 @products/generated/<路径>，其他 @products/ 与相对路径照旧红', () => {
    expect(productVocabularyLine("import { x } from '@products/generated/shellRegistry'")).toBe(false)
    expect(productVocabularyLine("import { x } from '@products/generated/productServiceRoutes'")).toBe(false)
    expect(productVocabularyLine("import { x } from '@products/index'")).toBe(true)
    expect(productVocabularyLine("import { x } from '@products/market-intelligence/product.manifest'")).toBe(true)
    expect(productVocabularyLine("const p = '../../products/market-intelligence'")).toBe(true)
    expect(productVocabularyLine("const p = '../../products/whatever'")).toBe(true)
    // 同一行里生成接缝 + 别的产品词仍红。
    expect(productVocabularyLine("import { x } from '@products/generated/shellRegistry'; const n = 'briefing'")).toBe(true)
  })

  it('同一文件一行生成 import + 一行产品词仍红；只有生成 import 的绿', () => {
    const offenders = vocabularyOffendersOf([
      {
        path: 'platform/ok.ts',
        source: "import { x } from '@products/generated/shellRegistry'\nexport const value = x\n"
      },
      {
        path: 'platform/bad.ts',
        source: "import { x } from '@products/generated/shellRegistry'\nexport const name = 'market-intelligence'\n"
      }
    ])
    expect(offenders).toEqual(['platform/bad.ts'])
  })

  it('测试、夹具、JSON 数据件整类退出扫描；生产 .ts 写同样的词立刻红', () => {
    const word = "export const name = 'market-intelligence'\n"
    expect(isExcludedVocabularyFile('platform/a.test.ts')).toBe(true)
    expect(isExcludedVocabularyFile('apps/desktop-shell/src/a.test.tsx')).toBe(true)
    expect(isExcludedVocabularyFile('platform/a.spec.ts')).toBe(true)
    expect(isExcludedVocabularyFile('platform/__fixtures__/a.ts')).toBe(true)
    expect(isExcludedVocabularyFile('platform/fixtures/a.ts')).toBe(true)
    expect(isExcludedVocabularyFile('platform/data.json')).toBe(true)
    expect(isExcludedVocabularyFile('platform/a.ts')).toBe(false)
    expect(vocabularyOffendersOf([
      { path: 'platform/a.test.ts', source: word },
      { path: 'platform/__fixtures__/a.ts', source: word },
      { path: 'platform/data.json', source: word },
      { path: 'platform/a.ts', source: word }
    ])).toEqual(['platform/a.ts'])
  })

  it('扫描器自身是唯一文件级永久豁免', () => {
    expect(FILE_EXEMPTIONS).toEqual(['platform/product-registry/boundaryScan.ts'])
    expect(vocabularyOffendersOf([
      { path: 'platform/product-registry/boundaryScan.ts', source: "const s = '@products/'\n" },
      { path: 'platform/other.ts', source: "const s = '@products/'\n" }
    ])).toEqual(['platform/other.ts'])
  })

  it('每条基线欠账必须带非空理由', () => {
    expect(baselineReasonProblems(['platform/a.ts', 'platform/b.ts'], { 'platform/a.ts': '归属 · 原因 · 到期' }))
      .toEqual(['platform/b.ts'])
    expect(baselineReasonProblems(['platform/a.ts'], { 'platform/a.ts': '  ' })).toEqual(['platform/a.ts'])
    expect(baselineReasonProblems(['platform/a.ts'], { 'platform/a.ts': '归属 · 原因 · 到期' })).toEqual([])
  })
})
