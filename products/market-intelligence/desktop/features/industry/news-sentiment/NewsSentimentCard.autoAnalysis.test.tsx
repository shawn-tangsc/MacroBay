// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { NewsSentimentItemView, NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import {
  NewsSentimentCard,
  NewsSentimentUiProvider,
  type NewsSentimentUiRuntime
} from '@capabilities/intelligence/ui'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'

const runtime: NewsSentimentUiRuntime = {
  text: (key, params) => resolveProductTextKey('zh-CN', key, params),
  sentimentClient: {
    query: async () => ({ state: 'unavailable', asOf: '', generatedAt: '', window: 'all', items: [], caveats: [] }),
    getItem: async () => undefined,
    getPatrol: async () => ({ rounds: [], dailySummaries: [] }),
    getSettings: async () => ({ settings: { modelScoringEnabled: false, providerId: '', modelId: '', updatedAt: '' }, resolution: { source: 'unavailable' } }),
    saveSettings: async () => ({ settings: { modelScoringEnabled: false, providerId: '', modelId: '', updatedAt: '' }, resolution: { source: 'unavailable' } }),
    rescore: async () => ({ queued: true }),
    rebuild: async () => ({ queued: true })
  },
  interpretationClient: {
    read: async (itemId) => ({ state: 'unreadable', itemId }),
    request: async (itemId) => ({ state: 'unreachable', itemId }),
    readSummary: async () => undefined
  },
  interpretationCopy: () => ({ sentenceKey: '', action: null })
}

function view(items: NewsSentimentView['items']): NewsSentimentView {
  return {
    state: 'available',
    asOf: '2026-11-27T13:00:00.000Z',
    generatedAt: '2026-11-27T13:00:00.000Z',
    window: '24h',
    items,
    caveats: []
  }
}

const base: Omit<NewsSentimentItemView, 'autoAnalysis'> = {
  itemId: 'item-a',
  title: 'Binance Will Delist XYZ Perpetual',
  sourceId: 'binance-announcements',
  sourceName: 'Binance Announcements',
  publishedAt: '2026-11-27T12:00:00.000Z',
  scoredAt: '2026-11-27T12:05:00.000Z',
  polarity: 'bearish' as const,
  strength: 2,
  confidence: 75,
  symbols: [],
  reasonCode: 'news.delisting.v1',
  engine: 'model',
  caveats: []
}

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

async function mountCard(sentimentView: NewsSentimentView): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(
      <NewsSentimentUiProvider runtime={runtime}>
        <NewsSentimentCard
          failed={false}
          loading={false}
          onIncludeNeutralChange={() => undefined}
          onRefresh={() => undefined}
          onSelectItem={() => undefined}
          onWidenWindow={() => undefined}
          view={sentimentView}
        />
      </NewsSentimentUiProvider>
    )
  })
  await act(async () => {})
  return container
}

describe('news card auto analysis line', () => {
  it('says not triggered and why, on the row itself', async () => {
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-magnitude' } }
    ]))
    const line = container.querySelector('[data-news-sentiment-auto-analysis]')
    expect(line?.textContent).toContain('未触发')
    expect(line?.textContent).toContain('量级不到进列表的门槛')
    // 句前不加 `·`（界面设计 2026-11-27）：句子以「未触发：」开头就够起分隔作用。
    expect(line?.textContent?.startsWith('未触发：')).toBe(true)
    // 码不上屏。
    expect(container.textContent).not.toContain('sentiment-below-magnitude')
  })

  it('names queued, running, published and no-record differently', async () => {
    // 用户口径（2026-12-08）：三种说法分开——已排上队／正在跑／确实没有触发记录；
    // 跑过了不解释「为什么没跑」；读不到（undefined）仍然一个字都不说。
    const lineOf = async (autoAnalysis: { state: string; runStatus?: string } | undefined): Promise<string | null> => {
      const container = await mountCard(view([{ ...base, ...(autoAnalysis === undefined ? {} : { autoAnalysis: autoAnalysis as never }) }]))
      const line = container.querySelector('[data-news-sentiment-auto-analysis]')
      expect(container.textContent).not.toContain('未触发')
      return line?.textContent ?? null
    }
    expect(await lineOf({ state: 'pending' })).toBe('已排上队')
    expect(await lineOf({ state: 'pending', runStatus: 'running' })).toBe('正在分析')
    expect(await lineOf({ state: 'no-record' })).toBe('没有触发记录')
    expect(await lineOf({ state: 'published' })).toBeNull()
    expect(await lineOf(undefined)).toBeNull()
  })

  it('keeps the reason outside the layer that narrow cards hide', async () => {
    // 窄档（≤360）只隐藏 `driver-meta-facts`（来源/时间/强度）。原因必须留在这一层之外，
    // 否则卡片 340–360 宽时这条新闻「为什么没分析」的唯一出口会整个消失。
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-magnitude' } }
    ]))
    const facts = container.querySelector('.mi-news-sentiment__driver-meta-facts')
    expect(facts).not.toBeNull()
    expect(facts?.querySelector('[data-news-sentiment-auto-analysis]')).toBeNull()
    expect(container.querySelector('[data-news-sentiment-auto-analysis]')?.parentElement?.classList)
      .toContain('mi-news-sentiment__driver-meta')
  })

  it('puts the reason in the row button accessible name', async () => {
    // 整行是一个 button，`aria-label` 会覆盖行内文字：不带进可访问名，读屏读者就听不到原因。
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-magnitude' } }
    ]))
    const row = container.querySelector<HTMLButtonElement>('.mi-news-sentiment__drivers button')
    expect(row?.getAttribute('aria-label')).toContain('未触发：量级不到进列表的门槛')
  })

  it('falls back to a real sentence when the recorded code has no copy', async () => {
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-some-new-code' } }
    ]))
    expect(container.querySelector('[data-news-sentiment-auto-analysis]')?.textContent).toContain('原因没记录')
  })
})
describe('行尾那句与事实段之间的分隔（界面设计 2026-12-09 复核的必改项）', () => {
  it('样式表给这句话留了左分隔——这是棘轮，视觉上仍要真机看', () => {
    // 棘轮：只防这条规则被悄悄删掉，不证明像素上真的分开了（真机看「短来源那几行行尾是否贴着『高』」）。
    const css = readFileSync(join(
      process.cwd(), 'capabilities/intelligence/ui/news-sentiment/newsSentiment.css'
    ), 'utf8')
    expect(css).toMatch(/\.mi-news-sentiment__driver-meta-facts\s*\{[^}]*margin-right:\s*6px/)
  })
})

describe('强度条已整体退役（用户 2026-12-15）', () => {
  it('卡片正文不再出现 N/5，也没有强度条组件', async () => {
    const container = await mountCard(view([{ ...base }]))
    expect(container.textContent).not.toMatch(/\/5/)
    expect(container.querySelector('.mi-news-strength')).toBeNull()
  })

  it('组件文件与样式都不在了（守卫：删干净，不是只不显示）', () => {
    const base = join(process.cwd(), 'capabilities/intelligence/ui/news-sentiment')
    expect(existsSync(join(base, 'NewsSentimentStrength.tsx'))).toBe(false)
    const css = readFileSync(join(base, 'newsSentiment.css'), 'utf8')
    expect(css).not.toContain('.mi-news-strength')
  })
})
