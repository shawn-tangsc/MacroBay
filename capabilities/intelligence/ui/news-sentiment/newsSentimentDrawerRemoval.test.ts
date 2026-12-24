import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { productText } from './newsSentimentCopyFixture'

const BASE = join(process.cwd(), 'capabilities/intelligence/ui/news-sentiment')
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
