import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { productText } from './newsSentimentCopyFixture'

const BASE = join(process.cwd(), 'capabilities/intelligence/ui/news-sentiment')
const ROOT = process.cwd()
const DELETED_FILES = [
  'NewsSentimentDrawer.tsx',
  'NewsSentimentDrawerFilters.tsx',
  'NewsSentimentDrawerList.tsx',
  'NewsSentimentDrawerToolbar.tsx',
  'NewsSentimentInterpretation.tsx',
  'HotTopicsPatrolPanel.tsx',
  'HotTopicsPatrolPanel.test.tsx',
  'newsSentimentDrawerModel.ts',
  'newsSentimentDrawerModel.test.ts',
  'newsSentimentInterpretationMenu.ts',
  'useNewsInterpretationRead.ts',
  'useNewsInterpretationView.ts',
  'newsSentimentTimeout.ts',
  'newsSentimentTimeout.test.ts',
  'newsSentimentHotTopicsStyles.test.ts'
] as const

describe('旧舆情抽屉整块下线（2026-12-25）', () => {
  it('抽屉专用文件与测试已删除', () => {
    for (const file of DELETED_FILES) {
      expect(existsSync(join(BASE, file)), file).toBe(false)
    }
  })

  it('生产源码不再 import/导出/挂载旧抽屉与已删 helper', () => {
    for (const file of ['NewsSentimentFeature.tsx', 'NewsSentimentCard.tsx', 'newsSentimentIconText.ts', 'index.ts']) {
      const source = readFileSync(join(BASE, file), 'utf8')
      for (const gone of [
        'NewsSentimentDrawer',
        'newsSentimentTimeout',
        'HotTopicsPatrolPanel',
        'NewsSentimentInterpretation',
        'useNewsInterpretationView',
        'newsSentimentInterpretationMenu',
        'newsSentimentDrawerModel'
      ]) {
        expect(source, `${file}:${gone}`).not.toContain(gone)
      }
    }
    const uiIndex = readFileSync(join(process.cwd(), 'capabilities/intelligence/ui/index.ts'), 'utf8')
    for (const gone of [
      'NewsSentimentDrawer',
      'NEWS_INTERPRETATION_POLL_MS',
      'NEWS_INTERPRETATION_WAIT_MS',
      'NEWS_SENTIMENT_BACKOFF_REASON_CODE'
    ]) {
      expect(uiIndex, gone).not.toContain(gone)
    }
    const feature = readFileSync(join(BASE, 'NewsSentimentFeature.tsx'), 'utf8')
    expect(feature).not.toContain('onSelectContext')
    expect(feature).not.toContain('NewsSentimentCard.NewsSentimentDrawer')
  })

  it('卡片行不再是按钮/可点入口；保留卡片本体', () => {
    const card = readFileSync(join(BASE, 'NewsSentimentCard.tsx'), 'utf8')
    expect(card).not.toContain('onSelectItem')
    expect(card).not.toContain('mi-news-sentiment__drivers button')
    expect(card).toContain('mi-news-sentiment__row')
    expect(card).toContain('data-news-sentiment-card')
  })

  it('UI client/contract 删除只被抽屉/按钮用的方法；getPatrol 仍保留（bazaar 用）', () => {
    for (const file of [
      'capabilities/intelligence/ui/read/newsSentimentClient.ts',
      'capabilities/intelligence/contracts/newsSentimentUiContracts.ts'
    ]) {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      for (const gone of ['rescore:', 'rebuild:', 'getSettings:', 'saveSettings:']) {
        expect(source, `${file}:${gone}`).not.toContain(gone)
      }
      expect(source).toContain('getPatrol:')
    }
  })

  it('productText 中英删除抽屉/巡榜/设置弹窗专用键，保留卡片键', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const ns = productText[locale].pages.intelligence.portal.newsSentiment as unknown as Record<string, unknown>
      for (const gone of [
        'hotTopics', 'settingsModal', 'windowAll', 'loading', 'unavailable', 'openItem',
        'openItemWithAnalysis', 'labels', 'engine', 'settings'
      ]) {
        expect(Object.keys(ns), `${locale}:${gone}`).not.toContain(gone)
      }
      expect(Object.keys(ns.drawer as Record<string, unknown>)).toEqual(['emptyFiltered'])
      expect(ns.title).toBeTruthy()
      expect(ns.retry).toBeTruthy()
      expect(ns.refresh).toBeTruthy()
      expect(ns.availability).toBeTruthy()
      expect(ns.autoAnalysis).toBeTruthy()
    }
  })
})

describe('旧抽屉删除后的死代码清理（2026-12-25）', () => {
  it('旧 AI 解读结果文案映射与零消费者类型已删除，后端读口形状保留', () => {
    expect(existsSync(join(ROOT, 'capabilities/intelligence/i18n/newsInterpretationResultCopy.ts'))).toBe(false)
    const i18nIndex = readFileSync(join(ROOT, 'capabilities/intelligence/i18n/index.ts'), 'utf8')
    expect(i18nIndex).not.toContain('newsInterpretationResultCopy')
    for (const file of [
      'capabilities/intelligence/contracts/newsSentimentUiContracts.ts',
      'capabilities/intelligence/index.ts',
      'capabilities/intelligence/ui/index.ts'
    ]) {
      const source = readFileSync(join(ROOT, file), 'utf8')
      for (const gone of [
        'NewsInterpretationCopy',
        'NewsInterpretationPort',
        'NewsInterpretationRequestView',
        'NewsInterpretationSectionProps',
        'NewsInterpretationReadView'
      ]) {
        expect(source, `${file}:${gone}`).not.toContain(gone)
      }
    }
    const contracts = readFileSync(join(ROOT, 'capabilities/intelligence/contracts/newsSentimentUiContracts.ts'), 'utf8')
    for (const kept of ['NewsInterpretationReadResult', 'NewsInterpretationLastRun', 'NewsInterpretationEvidenceScope']) {
      expect(contracts, kept).toContain(kept)
    }
  })

  it('夹具不再保留 AI 解读小节适配器', () => {
    const fixture = readFileSync(join(BASE, 'newsSentimentCopyFixture.ts'), 'utf8')
    expect(fixture).not.toContain('AiInterpretationSection')
    expect(fixture).not.toContain('aiInterpretation')
  })

  it('卡片/工作台/测试无未使用残留', () => {
    const card = readFileSync(join(BASE, 'NewsSentimentCard.tsx'), 'utf8')
    expect(card).not.toContain('NewsSentimentItemView')
    const test = readFileSync(join(BASE, 'newsSentiment.test.tsx'), 'utf8')
    expect(test).not.toContain('NewsSentimentSettingsView')
    expect(test).not.toContain('text.settings')
    expect(test).not.toContain('SETTINGS')
  })

  it('卡片 CSS 只保留仍在渲染的类，死类已删除', () => {
    const css = readFileSync(join(BASE, 'newsSentiment.css'), 'utf8')
    for (const gone of [
      'mi-news-sentiment__window',
      'mi-news-sentiment__summary',
      'mi-news-sentiment__breakdown',
      'mi-news-sentiment__rules-chip'
    ]) {
      expect(css, gone).not.toContain(gone)
    }
    for (const kept of [
      'mi-news-sentiment__header',
      'mi-news-sentiment__drivers',
      'mi-news-sentiment__row',
      'mi-news-sentiment__title',
      'mi-news-sentiment__updated',
      'mi-news-sentiment__state'
    ]) {
      expect(css, kept).toContain(kept)
    }
  })
})

describe('旧 AI 解读文案清理（2026-12-25）', () => {
  it('旧 AI 解读文案模块、结果文案模块与对应测试已删除', () => {
    for (const file of [
      'capabilities/intelligence/i18n/aiInterpretationCopy.ts',
      'capabilities/intelligence/i18n/analysisNewsInterpretationResult.ts',
      'capabilities/intelligence/i18n/analysisNewsInterpretationResult.copy.test.ts'
    ]) {
      expect(existsSync(join(ROOT, file)), file).toBe(false)
    }
    const i18nIndex = readFileSync(join(ROOT, 'capabilities/intelligence/i18n/index.ts'), 'utf8')
    expect(i18nIndex).not.toContain('aiInterpretationCopy')
    expect(i18nIndex).not.toContain('analysisNewsInterpretationResult')
    expect(i18nIndex).toContain('newsSentimentCopy')
  })

  it('夹具中英已删 mi.aiInterpretation 与 dashboard.newsInterpretationResult，邻键保留', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const mi = productText[locale].mi as unknown as Record<string, unknown>
      expect(Object.keys(mi), locale).not.toContain('aiInterpretation')
      expect(mi.newsSentiment, locale).toBeTruthy()
      const dashboard = productText[locale].pages.intelligence.portal.dashboard as unknown as Record<string, unknown>
      expect(Object.keys(dashboard), locale).not.toContain('newsInterpretationResult')
      expect(dashboard.workLog, locale).toBeTruthy()
    }
  })
})
