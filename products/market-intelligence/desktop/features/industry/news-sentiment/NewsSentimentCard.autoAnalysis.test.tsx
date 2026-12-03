// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { NewsSentimentItemView, NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import { productText } from '../../../shared/i18n/productText'
import { NewsSentimentCard } from './NewsSentimentCard'

const text = productText['zh-CN'].pages.intelligence.portal.newsSentiment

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
      <NewsSentimentCard
        failed={false}
        loading={false}
        onIncludeNeutralChange={() => undefined}
        onRefresh={() => undefined}
        onSelectItem={() => undefined}
        onWidenWindow={() => undefined}
        text={text}
        view={sentimentView}
      />
    )
  })
  await act(async () => {})
  return container
}

describe('news card auto analysis line', () => {
  it('says not triggered and why, on the row itself', async () => {
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-strength' } }
    ]))
    const line = container.querySelector('[data-news-sentiment-auto-analysis]')
    expect(line?.textContent).toContain('未触发')
    expect(line?.textContent).toContain('重要性不到高强度')
    // 句前不加 `·`（界面设计 2026-11-27）：句子以「未触发：」开头就够起分隔作用。
    expect(line?.textContent?.startsWith('未触发：')).toBe(true)
    // 码不上屏。
    expect(container.textContent).not.toContain('sentiment-below-strength')
  })

  it('says nothing when the state is pending, published, or unknown', async () => {
    // 「已经排上」「跑过了」「没有记录」都不该出现「未触发」：前两个不是拒绝，第三个是不知道。
    for (const autoAnalysis of [
      { state: 'pending' as const },
      { state: 'published' as const },
      undefined
    ]) {
      const container = await mountCard(view([{ ...base, ...(autoAnalysis === undefined ? {} : { autoAnalysis }) }]))
      expect(container.querySelector('[data-news-sentiment-auto-analysis]')).toBeNull()
      expect(container.textContent).not.toContain('未触发')
    }
  })

  it('keeps the reason outside the layer that narrow cards hide', async () => {
    // 窄档（≤360）只隐藏 `driver-meta-facts`（来源/时间/强度）。原因必须留在这一层之外，
    // 否则卡片 340–360 宽时这条新闻「为什么没分析」的唯一出口会整个消失。
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-strength' } }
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
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-below-strength' } }
    ]))
    const row = container.querySelector<HTMLButtonElement>('.mi-news-sentiment__drivers button')
    expect(row?.getAttribute('aria-label')).toContain('未触发：重要性不到高强度')
  })

  it('falls back to a real sentence when the recorded code has no copy', async () => {
    const container = await mountCard(view([
      { ...base, autoAnalysis: { state: 'not-triggered', reasonCode: 'sentiment-some-new-code' } }
    ]))
    expect(container.querySelector('[data-news-sentiment-auto-analysis]')?.textContent).toContain('原因没记录')
  })
})