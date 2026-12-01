// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { NewsSentimentItemView, NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import type { NewsSentimentSettingsView } from '../../../../service/intelligence/schema/newsSentiment'
import { productText } from '../../../shared/i18n/productText'
import type { NewsSentimentClient } from '../../../shared/ipc/newsSentimentClient'
import { NewsSentimentCard } from './NewsSentimentCard'
import { NewsSentimentDrawer } from './NewsSentimentDrawer'

/**
 * 规则判定的界面显性化（用户 2026-12-01 提，界面设计同日原型）。
 *
 * 判据**只有一个**：`engine === 'rules'`。不按 reasonCode、不按有没有归并键、不按强度——
 * 4 档既可能是模型判的也可能是规则判的，读者现在误判的正是这一条。
 *
 * 「不会推送手机」只能这么写：手机那条路（`sentiment.alert`）第一道就判 `engine !== 'model'`，
 * 而桌面提醒（`news.item-arrived`）不认 engine，规则判定仍可能弹桌面。
 */
const text = productText['zh-CN'].pages.intelligence.portal.newsSentiment

function item(overrides: Partial<NewsSentimentItemView> = {}): NewsSentimentItemView {
  return {
    itemId: 'item-rules',
    title: 'Binance Will Delist XYZ Perpetual',
    sourceId: 'binance-announcements',
    sourceName: 'Binance Announcements',
    publishedAt: '2026-12-01T02:00:00.000Z',
    scoredAt: '2026-12-01T02:05:00.000Z',
    polarity: 'bearish',
    strength: 4,
    confidence: 75,
    symbols: [],
    reasonCode: 'news.delisting.v1',
    engine: 'rules',
    caveats: [],
    ...overrides
  }
}

const MODEL_ITEM = item({ itemId: 'item-model', engine: 'model', reasonCode: 'etf-approval', strength: 4 })
const RULES_ITEM = item()

function view(items: NewsSentimentItemView[]): NewsSentimentView {
  return {
    state: 'available',
    asOf: '2026-12-01T03:00:00.000Z',
    generatedAt: '2026-12-01T03:00:00.000Z',
    window: '24h',
    items,
    caveats: []
  }
}

const SETTINGS: NewsSentimentSettingsView = {
  settings: { modelScoringEnabled: true, providerId: '', modelId: '', updatedAt: '2026-12-01T03:00:00.000Z' },
  resolution: { source: 'platform-fast', defaultModelState: 'ready', providerId: 'p', modelId: 'm' },
  defaultFastModel: { providerId: 'p', modelId: 'm', name: 'Provider · Fast' }
}

function client(active?: NewsSentimentItemView): NewsSentimentClient {
  return {
    query: vi.fn(async () => view(active ? [active] : [])),
    getItem: vi.fn(async (input: { asOf: string }) => (active ? { ...active, bodyExcerpt: 'body', asOf: input.asOf } : undefined)),
    getSettings: vi.fn(async () => SETTINGS),
    saveSettings: vi.fn(async () => SETTINGS),
    rescore: vi.fn(async () => ({ queued: true })),
    rebuild: vi.fn(async () => ({ queued: true })),
    translateBody: vi.fn(async () => ({ state: 'translated' as const, body: '译文正文', title: '译文标题' }))
  }
}

let root: Root | undefined
let container: HTMLElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  // 抽屉经 portal 挂到 body 上，容器里是空的：断言一律查 body，清理也一并清。
  if (container) document.body.removeChild(container)
  container = undefined
  document.body.innerHTML = ''
})

async function mount(element: React.ReactElement): Promise<HTMLElement> {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => { root!.render(element) })
  await act(async () => {})
  return container
}

function card(items: NewsSentimentItemView[]): Promise<HTMLElement> {
  return mount(
    <NewsSentimentCard
      failed={false}
      loading={false}
      onIncludeNeutralChange={() => undefined}
      onRefresh={() => undefined}
      onSelectItem={() => undefined}
      onWidenWindow={() => undefined}
      text={text}
      view={view(items)}
    />
  )
}

function drawer(active?: NewsSentimentItemView): Promise<HTMLElement> {
  return mount(
    <NewsSentimentDrawer
      client={client(active)}
      failed={false}
      filters={{ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true }}
      loading={false}
      onClose={() => undefined}
      onFilters={() => undefined}
      onRefresh={() => undefined}
      onWindowChange={() => undefined}
      open
      resolveStateText={key => key}
      text={text}
      view={view(active ? [active] : [])}
      window="24h"
    />
  )
}

describe('规则判定在列表与详情里显性化', () => {
  it('marks a rules-judged row and tells the reader it is not pushed to the phone', async () => {
    const host = await card([RULES_ITEM])
    const chip = host.querySelector('.mi-news-sentiment__rules-chip')
    expect(chip?.textContent).toBe(text.engine.rulesBadge)
    // 角标放不下「不会推送手机」，这半句由可访问名承担。
    expect(chip?.getAttribute('aria-label')).toBe(text.engine.rulesBadgeAria)
    // 整行是按钮，`aria-label` 覆盖行内文字：不推送这半句必须进整行名，否则读屏读者听不到。
    const row = host.querySelector<HTMLButtonElement>('.mi-news-sentiment__drivers button')
    expect(row?.getAttribute('aria-label')).toBe(text.openItemWithRules.replace('{title}', RULES_ITEM.title))
  })

  it('leaves a model-judged row without the badge, and keeps the plain accessible name', async () => {
    const host = await card([MODEL_ITEM])
    expect(host.querySelector('.mi-news-sentiment__rules-chip')).toBeNull()
    const row = host.querySelector<HTMLButtonElement>('.mi-news-sentiment__drivers button')
    expect(row?.getAttribute('aria-label')).toBe(text.openItem.replace('{title}', MODEL_ITEM.title))
  })

  it('keeps the badge in the title line, not in the layer hidden at 360px', async () => {
    // 窄档（≤360）隐藏的是 `.mi-news-sentiment__driver-meta-facts` 那一层（newsSentiment.css）。
    // happy-dom 没有排版引擎、量不到像素，所以钉的是**结构**：角标在标题行里、不在被隐藏的层里。
    const host = await card([RULES_ITEM])
    const chip = host.querySelector('.mi-news-sentiment__rules-chip')
    expect(chip).not.toBeNull()
    expect(chip?.closest('.mi-news-sentiment__driver-line')).not.toBeNull()
    expect(chip?.closest('.mi-news-sentiment__driver-meta-facts')).toBeNull()
  })

  it('marks the drawer row too, next to the direction pill', async () => {
    await drawer(RULES_ITEM)
    const chip = document.body.querySelector('.mi-news-drawer__row-top .mi-news-sentiment__rules-chip')
    expect(chip?.textContent).toBe(text.engine.rulesBadge)
    const row = document.body.querySelector<HTMLButtonElement>('.mi-news-drawer__row-open')
    expect(row?.getAttribute('aria-label')).toBe(text.openItemWithRules.replace('{title}', RULES_ITEM.title))
  })

  it('names the basis in the detail, next to the strength, and says it is not pushed to the phone', async () => {
    await drawer(RULES_ITEM)
    const engine = document.body.querySelector('.mi-news-drawer__badges .mi-news-engine')
    expect(engine?.textContent).toContain(text.engine.basis)
    expect(engine?.querySelector('.mi-news-engine__value')?.textContent).toBe(text.engine.rulesBadge)
    // 2026-12-01：那句说明从正文挪进 title——正文说明句门禁只放行 ⓘ / aria / title，
    // 屏幕上留「规则判断」这个状态词，解释悬停才出（用户 2026-11-10 定的正文口径）。
    expect(engine?.getAttribute('title')).toBe(text.engine.rulesFallbackNote)
    // 同屏两处说同一件事：判据来源不再留在元信息行里（旧的「引擎：规则」已搬走）。
    const meta = document.body.querySelector('.mi-news-drawer__meta')
    expect(meta?.textContent).not.toContain(text.engine.basis)
    expect(meta?.textContent).not.toContain(text.engine.rulesBadge)
  })

  it('shows the basis for a model judgment without the not-pushed note', async () => {
    await drawer(MODEL_ITEM)
    const engine = document.body.querySelector('.mi-news-drawer__badges .mi-news-engine')
    expect(engine?.querySelector('.mi-news-engine__value')?.textContent).toBe(text.engine.model)
    expect(engine?.querySelector('.mi-news-engine__no-push')).toBeNull()
  })
})
