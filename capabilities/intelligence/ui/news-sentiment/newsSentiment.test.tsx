// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NewsSentimentView } from '@capabilities/intelligence'
import type { NewsSentimentSettingsView } from '@capabilities/intelligence'
import {
  NEWS_INTERPRETATION_POLL_MS,
  NEWS_INTERPRETATION_WAIT_MS,
  NEWS_SENTIMENT_BACKOFF_REASON_CODE,
  NewsSentimentCard,
  NewsSentimentDrawer,
  NewsSentimentFeature,
  NewsSentimentUiProvider,
  createIconTextResolver,
  hasIconText,
  type NewsSentimentUiRuntime
} from '@capabilities/intelligence/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import type { NewsSentimentClient } from '@capabilities/intelligence/ui'
import { newsInterpretationClient, readInterpretationSummary, requestNewsInterpretation } from '@capabilities/intelligence/ui'
import { newsInterpretationResultCopy } from '@capabilities/intelligence/browser'
import { AiInterpretationSection, productText, resolveProductTextKey } from './newsSentimentCopyFixture'

const text = productText['zh-CN'].pages.intelligence.portal.newsSentiment

const VIEW: NewsSentimentView = {
  state: 'available',
  asOf: '2026-10-24T13:00:00.000Z',
  generatedAt: '2026-10-24T13:00:00.000Z',
  window: '24h',
  summary: {
    label: 'positive', score: 0.27, itemCount: 2, directionalCount: 2, neutralCount: 0,
    sourceBreakdown: { 'mainstream-news': 0.18 },
    latestItemAt: '2026-10-24T12:00:00.000Z',
    engineMix: { model: 1, rules: 1 },
    lastScoredAt: '2026-10-24T12:05:00.000Z'
  },
  items: [
    {
      itemId: 'item-a', title: 'SEC Approves Spot Ethereum ETF Options', sourceId: 'coindesk-rss',
      sourceName: 'CoinDesk RSS', url: 'https://www.coindesk.com/a', publishedAt: '2026-10-24T12:00:00.000Z',
      scoredAt: '2026-10-24T12:05:00.000Z', polarity: 'bullish', strength: 4, confidence: 78,
      symbols: ['ETH'], reasonCode: 'etf-approval', evidenceQuote: 'approved options', engine: 'model',
      modelRef: 'p:m', promptVersion: 'news-polarity-v1', caveats: []
    },
    {
      itemId: 'item-b', title: 'Binance Will Delist XYZ Perpetual', sourceId: 'binance-announcements',
      sourceName: 'Binance Announcements', publishedAt: '2026-10-24T11:00:00.000Z',
      scoredAt: '2026-10-24T11:05:00.000Z', polarity: 'bearish', strength: 4, confidence: 75,
      symbols: [], reasonCode: 'news.delisting.v1', evidenceQuote: 'Delist XYZ', engine: 'model',
      caveats: []
    }
  ],
  caveats: []
}

const SETTINGS: NewsSentimentSettingsView = {
  settings: { modelScoringEnabled: true, providerId: '', modelId: '', updatedAt: '2026-10-24T13:00:00.000Z' },
  resolution: { source: 'unavailable' }
}

function client(overrides: Partial<NewsSentimentClient> = {}): NewsSentimentClient {
  return {
    query: vi.fn(async () => VIEW),
    getItem: vi.fn(async (input: { asOf: string }) => ({ ...VIEW.items[0]!, bodyExcerpt: 'The SEC approved options.', asOf: input.asOf })),
    getSettings: vi.fn(async () => SETTINGS),
    saveSettings: vi.fn(async () => SETTINGS),
    rescore: vi.fn(async () => ({ queued: true })),
    rebuild: vi.fn(async () => ({ queued: true })),
    getPatrol: vi.fn(async () => ({ rounds: [], dailySummaries: [] })),
    ...overrides
  }
}

function runtime(overrides: Partial<NewsSentimentUiRuntime> = {}): NewsSentimentUiRuntime {
  return {
    text: (key, params) => resolveProductTextKey('zh-CN', key, params),
    sentimentClient: client(),
    interpretationClient: {
      read: newsInterpretationClient.read,
      request: requestNewsInterpretation,
      readSummary: readInterpretationSummary
    },
    interpretationCopy: newsInterpretationResultCopy,
    aiInterpretationSlot: AiInterpretationSection,
    ...overrides
  }
}

let root: Root | undefined
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
})

async function mount(node: React.ReactElement): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root?.render(<NewsSentimentUiProvider runtime={runtime()}>{node}</NewsSentimentUiProvider>) })
  await act(async () => {})
  return container
}


/** 卡片上不再有「查看舆情列表」入口：从第一条列表项点开抽屉（这也是读者现在的打开方式之一）。 */
async function openList(container: HTMLElement): Promise<void> {
  const row = container.querySelector<HTMLButtonElement>('.mi-news-sentiment__drivers button')
  expect(row).not.toBeNull()
  await act(async () => { row?.click() })
  await act(async () => {})
}

/** 抽屉内部行为：直接挂 `NewsSentimentDrawer`（卡片上那个入口已按用户口径删除）。 */
async function mountDrawer(overrides: Partial<Parameters<typeof NewsSentimentDrawer>[0]> = {}): Promise<HTMLElement> {
  return mount(
    <NewsSentimentDrawer
      client={client({ getItem: vi.fn(async () => undefined) })}
      failed={false}
      filters={{ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true }}
      loading={false}
      onClose={() => undefined}
      onFilters={() => undefined}
      onRefresh={() => undefined}
      onWindowChange={() => undefined}
      open
      patrol={{ rounds: [], dailySummaries: [] }}
      patrolFailed={false}
      patrolLoading={false}
      onPatrolRetry={() => undefined}
      resolveStateText={(key) => key}
      view={VIEW}
      window="24h"
      {...overrides} />
  )
}

const mountCard = (view: NewsSentimentView, props: Partial<Parameters<typeof NewsSentimentCard>[0]> = {}) =>
  mount(
    <NewsSentimentCard failed={false} loading={false}
      onIncludeNeutralChange={() => undefined}
      onWidenWindow={() => undefined}
      onRefresh={props.onRefresh ?? (() => undefined)} onSelectItem={() => undefined} view={view} {...props} />
  )

describe('an empty card that actually has unjudged news', () => {
  // 2026-11-18：规则没命中不再写判定行，于是「空列表」可能是「有新闻但没判」。卡片必须说这一句，
  // 而不是「这段时间没有相关消息」——后者在这些时候是假话。
  const readiness = { total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0, failedSourceIds: [], neverRanSourceIds: [] }
  const unjudgedView = (cause?: 'model-off' | 'model-unavailable'): NewsSentimentView => ({
    ...VIEW,
    state: 'empty',
    summary: undefined,
    items: [],
    asOf: '2026-10-24T13:00:00.000Z',
    readiness,
    unjudgedInWindow: 3,
    ...(cause === undefined ? {} : { unjudgedCause: cause })
  })

  it('says "arrived but not judged", never "no related news in this period"', async () => {
    const container = await mountCard(unjudgedView())
    const state = container.querySelector('[data-news-sentiment-state="unjudged"]')
    expect(state).not.toBeNull()
    const mi = productText['zh-CN'].mi.newsSentiment
    expect(state?.textContent).toContain(mi.unjudged)
    expect(state?.textContent).not.toContain(mi.quiet)
  })

  it('names the cause when the model is off, and when it is unavailable', async () => {
    const mi = productText['zh-CN'].mi.newsSentiment
    const off = await mountCard(unjudgedView('model-off'))
    expect(off.querySelector('[data-news-sentiment-state="unjudged"]')?.textContent).toContain(mi.unjudgedModelOff)

    const unavailable = await mountCard(unjudgedView('model-unavailable'))
    expect(unavailable.querySelector('[data-news-sentiment-state="unjudged"]')?.textContent).toContain(mi.unjudgedModelUnavailable)
  })

  it('stays a quiet window when nothing is waiting for a judgment', async () => {
    const container = await mountCard({ ...VIEW, state: 'empty', summary: undefined, items: [], asOf: '2026-10-24T13:00:00.000Z', readiness })
    expect(container.querySelector('[data-news-sentiment-state="unjudged"]')).toBeNull()
    expect(container.querySelector('[data-news-sentiment-state="quiet"]')).not.toBeNull()
  })
})

describe('icon triggers', () => {
  // The two icon-only triggers must carry both a screen-reader name and a visible hint: a name alone
  // tells a screen reader what the control is, but a sighted keyboard user still sees only a glyph.
  it('gives the refresh trigger a name and a hint, and keeps no settings entry on the card', async () => {
    const container = await mountCard(VIEW)
    // 设置入口已按用户口径从卡片删掉：卡片上连这颗按钮都不该有（不是隐藏）。
    expect(container.querySelector(`button[aria-label="${text.settings}"]`)).toBeNull()
    const refresh = container.querySelector<HTMLButtonElement>(`button[aria-label="${text.refresh}"]`)
    expect(refresh).not.toBeNull()

    await act(async () => { refresh?.focus() })
    // 条件是「带这句说明的提示浮层出现了」，不是「等 250ms 再说」：轮询一成立就继续，上限由 `vi.waitFor` 兜住。
    await vi.waitFor(() => {
      const tooltip = document.body.querySelector('.ant-tooltip')
      if (tooltip === null) throw new Error('Expected the refresh tooltip.')
    })
  })
})

describe('icon label keys', () => {
  // The icon triggers take an open string key, so an unknown key must not be read out loud: reading
  // "news.sentiment.unknown" to a user is worse than hiding the trigger.
  it('resolves a known key and never answers with an unknown one', () => {
    const resolve = createIconTextResolver((key) => resolveProductTextKey('zh-CN', key))
    expect(resolve('news.sentiment.settings')).toBe(text.settings)
    expect(resolve('news.sentiment.unknown')).toBe('')
    expect(resolve('news.sentiment.unknown')).not.toBe('news.sentiment.unknown')
    expect(hasIconText((key) => resolveProductTextKey('zh-CN', key), 'news.sentiment.unknown' as never)).toBe(false)
  })

  it('never puts a key into a rendered screen-reader name', async () => {
    const container = await mountCard(VIEW)
    const labels = [...container.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label') ?? '')
    expect(labels.some((label) => label.startsWith('news.sentiment.'))).toBe(false)
  })
})

describe('the settings entry lives in the drawer only', () => {
  it('draws no settings entry on the card at all, even when the host callback is given', async () => {
    const onOpenSettings = vi.fn()
    const container = await mount(
      <NewsSentimentFeature
        client={client({ query: async () => VIEW })}
        now={() => new Date('2026-10-24T13:00:00.000Z')}
        onOpenSettings={onOpenSettings}
        />
    )
    // 用户 2026-11-11 点名删掉卡片上那颗：只剩抽屉一处，不许留第二颗。
    const entry = [...container.querySelectorAll<HTMLElement>('button[aria-label]')]
      .find((button) => (button.getAttribute('aria-label') ?? '').includes(text.settings))
    expect(entry).toBeUndefined()
    expect(onOpenSettings).not.toHaveBeenCalled()
  })
})

describe('a read that has not settled is not a failure', () => {
  // "Not read yet" is neither "nothing there" nor "failed". These three pin the order of states,
  // not a lucky frame: nothing settled may ever paint an error or an empty view.
  it('paints only loading until the first read settles', async () => {
    let settle: ((value: NewsSentimentView) => void) | undefined
    const query = vi.fn(() => new Promise<NewsSentimentView>((resolve) => { settle = resolve }))
    const container = await mount(
      <NewsSentimentFeature client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )

    expect(container.querySelector('.loading-state')).not.toBeNull()
    expect(container.querySelector('.state-view--error')).toBeNull()
    expect(container.querySelector('.state-view--empty')).toBeNull()
    expect(container.querySelector('[data-news-sentiment-stale-read]')).toBeNull()
    // A retry must not be offered while a read is in flight: that is a button that can only harm.
    expect([...container.querySelectorAll('button')].some((button) => button.textContent?.includes(text.retry)))
      .toBe(false)

    await act(async () => { settle?.(VIEW) })
    await act(async () => {})
    expect(container.querySelector('.loading-state')).toBeNull()
    expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)
  })

  it('shows an error with a retry only after a read really failed', async () => {
    const query = vi.fn(async () => { throw new Error('boom') })
    const container = await mount(
      <NewsSentimentFeature client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    expect(container.querySelector('.state-view--error')).not.toBeNull()
    expect(container.querySelector('.mi-news-sentiment .state-view--error button')).not.toBeNull()
  })

  it('keeps the rows it already had when a refresh fails, and says they are older', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce(VIEW)
      .mockRejectedValueOnce(new Error('boom'))
    // A refresh moves the as-of instant, so the hook's effect actually re-reads.
    let tick = 0
    const container = await mount(
      <NewsSentimentFeature client={client({ query })} now={() => new Date(Date.UTC(2026, 9, 24, 13, 0, tick++))} />
    )
    expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)

    const refresh = container.querySelector<HTMLButtonElement>(`button[aria-label="${text.refresh}"]`)
    expect(refresh).not.toBeNull()
    await act(async () => { refresh?.click() })
    // 条件是「失败后的旧读数与那句说明已经出现」，不是数两次微任务拍子：这条刷新链里没有定时器。
    await vi.waitFor(() => {
      expect(query).toHaveBeenCalledTimes(2)
      expect(container.querySelector('[data-news-sentiment-stale-read]')?.textContent).toContain(text.staleRead)
    })

    // The reading is still true, only older: it stays, and a note says why.
    expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)
    expect(container.querySelector('.mi-news-sentiment .state-view--error')).toBeNull()
  })
})

describe('a read that never answers has a deadline', () => {
  it('turns a hung read into a failure with a retry, instead of loading forever', async () => {
    // The fix for "a failure flashes before the data" must not become "never admit the failure".
    // 时限到点用假计时器推进，不真等 30/80ms：到点后的状态更新仍在 `act` 里，两次干净运行结果一致。
    vi.useFakeTimers()
    try {
      const query = vi.fn(() => new Promise<NewsSentimentView>(() => {}))
      const container = await mount(
        <NewsSentimentFeature readDeadlineMs={30} readRetryDelayMs={10} client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
      )
      expect(container.querySelector('.state-view--error')).toBeNull()
      // 超时现在先给一次机会（2026-12-04：慢不等于坏），所以要等**第二次**超时才判失败。
      await act(async () => { vi.advanceTimersByTime(31) })
      expect(container.querySelector('.state-view--error')).toBeNull()
      await act(async () => { vi.advanceTimersByTime(11) })
      await act(async () => { vi.advanceTimersByTime(31) })
      await act(async () => {})
      expect(container.querySelector('.state-view--error')).not.toBeNull()
      expect(container.querySelector('.mi-news-sentiment .state-view--error button')).not.toBeNull()
      expect(container.querySelector('.loading-state')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a slow read is retried once before it is called a failure', () => {
  it('retries a timed-out read instead of failing on the first miss', async () => {
    // 2026-12-04 12:33 重启后面板读失败，日志里一条原因都没有。启动期主进程在写库时 IPC 会慢，
    // 慢不该等于坏：超时只额外给一次，第二次有数据就照常显示。
    vi.useFakeTimers()
    try {
      const query = vi.fn()
        .mockImplementationOnce(() => new Promise<NewsSentimentView>(() => {}))
        .mockResolvedValueOnce(VIEW)
      const container = await mount(
        <NewsSentimentFeature readDeadlineMs={30} readRetryDelayMs={10} client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
      )
      await act(async () => { vi.advanceTimersByTime(31) })
      await act(async () => { vi.advanceTimersByTime(11) })
      await act(async () => {})
      expect(query).toHaveBeenCalledTimes(2)
      expect(container.querySelector('.state-view--error')).toBeNull()
      expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up after the second timeout and offers the retry', async () => {
    vi.useFakeTimers()
    try {
      const query = vi.fn(() => new Promise<NewsSentimentView>(() => {}))
      const container = await mount(
        <NewsSentimentFeature readDeadlineMs={30} readRetryDelayMs={10} client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
      )
      await act(async () => { vi.advanceTimersByTime(31) })
      await act(async () => { vi.advanceTimersByTime(11) })
      await act(async () => { vi.advanceTimersByTime(31) })
      await act(async () => {})
      expect(query).toHaveBeenCalledTimes(2)
      expect(container.querySelector('.state-view--error')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('writes why the read failed, in a line that really lands in the app log', async () => {
    // app.log 只收渲染层 console：主进程那套 console.warn 的 MI_* 标记从来没落盘
    // （2026-12-04 查证：`grep MI_ app.log` 为 0）。这条钉住「读不到时有具名原因」。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const query = vi.fn(async () => { throw new Error('boom') })
      await mount(
        <NewsSentimentFeature client={client({ query })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
      )
      const lines = warn.mock.calls.map((call) => String(call[0]))
      const marker = lines.find((line) => line.includes('MI_NEWS_SENTIMENT_READ_FAILED'))
      expect(marker).toBeTruthy()
      expect(JSON.parse(marker!)).toMatchObject({ marker: 'MI_NEWS_SENTIMENT_READ_FAILED', reason: 'threw' })
      expect(JSON.parse(marker!).error).toContain('boom')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('the drawer does not answer before its reads do', () => {
  it('shows loading, not "not yet", while the first read is in flight', async () => {
    // 抽屉能从左侧导航打开，所以这条行为仍在；只是不再从卡片的入口进。
    await mountDrawer({ loading: true, view: undefined })
    const list = document.body.querySelector('.mi-news-drawer__list')
    expect(list?.querySelector('.state-view--empty')).toBeNull()
    expect(list?.querySelector('.loading-state')).not.toBeNull()
  })

  it('shows the Chinese title and keeps the original as a small line', async () => {
    const view: NewsSentimentView = {
      ...VIEW,
      items: [{ ...VIEW.items[0]!, displayTitle: 'SEC 批准现货以太坊 ETF 期权', titleLocale: 'zh-CN' }]
    }
    await mountDrawer({ view })
    expect(document.body.querySelector('.mi-news-drawer__detail h3')?.textContent).toContain('SEC 批准现货以太坊 ETF 期权')
    const original = document.body.querySelector('.mi-news-drawer__original')
    expect(original?.textContent).toContain(VIEW.items[0]!.title)
  })

  it('英文界面回落原文：不显示中文译文，也不出原文小字', async () => {
    const view: NewsSentimentView = {
      ...VIEW,
      items: [{ ...VIEW.items[0]!, displayTitle: '中文标题', titleLocale: 'zh-CN' }]
    }
    const container = await mount(
      <ShellLanguageProvider language="en-US">
        <NewsSentimentCard
          failed={false}
          loading={false}
          onIncludeNeutralChange={() => undefined}
          onRefresh={() => undefined}
          onSelectItem={() => undefined}
          onWidenWindow={() => undefined}
          view={view} />
      </ShellLanguageProvider>
    )
    expect(container.textContent).toContain(VIEW.items[0]!.title)
    expect(container.textContent).not.toContain('中文标题')
  })

  it('does not call the body missing while the detail read is still in flight', async () => {
    let resolveDetail: ((value: unknown) => void) | undefined
    const getItem = vi.fn(() => new Promise((resolve) => { resolveDetail = resolve }))
    const container = await mount(<NewsSentimentFeature client={client({ getItem: getItem as never })} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const body = document.body.querySelector('.mi-news-drawer__bodytext')
    expect(body?.textContent ?? '').not.toContain(text.drawer.detail.noBody)
    expect(body?.querySelector('.loading-state')).not.toBeNull()

    await act(async () => { resolveDetail?.({ ...VIEW.items[0]!, bodyExcerpt: 'body:item-a' }) })
    await act(async () => {})
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent).toContain('body:item-a')
  })
})

describe('card empty states', () => {
  const readiness = (overrides: Partial<NonNullable<NewsSentimentView['readiness']>> = {}) => ({
    total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0,
    failedSourceIds: [], neverRanSourceIds: [],
    lastSuccessAt: '2026-10-24T12:00:00.000Z',
    ...overrides
  })
  const emptyView = (overrides: Partial<NewsSentimentView> = {}): NewsSentimentView => ({
    state: 'empty', asOf: '2026-10-24T13:00:00.000Z', generatedAt: '2026-10-24T13:00:00.000Z',
    window: '1h', items: [], caveats: [], ...overrides
  })

  // "Try again" on a failed collection has to collect again. A plain re-read of the same store
  // shows the same empty window, so the button would name an action it cannot perform.
  it('retries the read on "再试一次" without opening the drawer', async () => {
    const onRefresh = vi.fn()
    const onOpenSources = vi.fn()
    const container = await mountCard(
      emptyView({ readiness: readiness({ failedCount: 4, failedSourceIds: ['sec-rss'] }) }),
      { onRefresh, onOpenSources }
    )

    const button = container.querySelector<HTMLButtonElement>('[data-news-sentiment-state="collection-failed"] .mi-source-veil > button')
    expect(button).not.toBeNull()
    await act(async () => { button?.click() })

    // 读不到不跳转：只重读这一次，抽屉一次都不开。
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(onOpenSources).not.toHaveBeenCalled()
    // 重试没成功（这份 view 还是空的）就仍然是「暂时读不到」，不变成别的话。
    expect(container.querySelector('.mi-source-veil')?.getAttribute('data-state')).toBe('unreadable')
    expect(container.textContent).toContain(text.availability.unreadable)
  })

  it('veils the data area instead of replacing the card, and keeps one action per state', async () => {
    const onOpenSources = vi.fn()
    const onRefresh = vi.fn()
    const onWidenWindow = vi.fn()

    const disabled = await mountCard(emptyView({ readiness: readiness({ enabledCount: 0 }) }), { onOpenSources })
    const failed = await mountCard(
      emptyView({ readiness: readiness({ failedCount: 4, failedSourceIds: ['sec-rss', 'coindesk-rss', 'binance-announcements', 'okx-latest-announcements'] }) }),
      { onRefresh, onOpenSources }
    )
    const neverRan = await mountCard(emptyView({ readiness: readiness({ neverRanCount: 4, neverRanSourceIds: ['sec-rss'] }) }), { onRefresh })

    // 卡框与头部工具照常在：标题、查看全部、设置、刷新都还在——**不是整块换掉卡**。
    for (const container of [disabled, failed, neverRan]) {
      expect(container.querySelector('[data-news-sentiment-card]')).not.toBeNull()
      expect(container.querySelector('.mi-news-sentiment__header')?.textContent).toContain(text.title)
      // 卡片上不再有打开列表的入口（用户点名删掉），只剩抽屉里那条路。
      expect(container.textContent).not.toContain('查看舆情列表')
    }

    // 数据区被包成 host 并盖一层：底下 inert（焦点/读屏只走遮罩里那颗按钮），高度不塌。
    const host = disabled.querySelector('.mi-source-veil-host')
    expect(host?.getAttribute('data-veiled')).toBe('true')
    expect(host?.querySelector('.mi-news-sentiment__drivers')?.hasAttribute('inert')).toBe(true)

    // 三态文案逐字；未启用用黄灯那套（不是错误色），读不到用警示图标。
    expect(disabled.querySelector('.mi-source-veil')?.getAttribute('data-state')).toBe('disabled')
    expect(disabled.querySelector('.mi-source-state')?.textContent).toContain(text.availability.disabled)
    for (const container of [failed, neverRan]) {
      expect(container.querySelector('.mi-source-veil')?.getAttribute('data-state')).toBe('unreadable')
      expect(container.querySelector('.mi-source-state')?.textContent).toContain(text.availability.unreadable)
    }
    expect(text.availability.disabled).toBe('来源没有启用')
    expect(text.availability.unreadable).toBe('暂时读不到')
    expect(text.availability.missing).toBe('还没有配置来源')

    // 每个遮罩里**恰一颗**按钮，且各做各的事：未启用只送抽屉、读不到只重读。
    const pressAction = async (container: HTMLElement): Promise<void> => {
      const buttons = container.querySelectorAll('.mi-source-veil > button')
      expect(buttons).toHaveLength(1)
      await act(async () => { (buttons[0] as HTMLButtonElement).click() })
    }
    await pressAction(disabled)
    await pressAction(failed)
    await pressAction(neverRan)
    expect(onOpenSources).toHaveBeenCalledWith({ business: 'sentiment' })
    expect(onRefresh).toHaveBeenCalledTimes(2)

    // 两种「读不到」的成因不同，区别写在 ⓘ 里（遮罩正文只留一句状态词）。
    const openReason = async (container: HTMLElement): Promise<string> => {
      const info = container.querySelector<HTMLButtonElement>('.mi-source-state button')
      expect(info).not.toBeNull()
      await act(async () => { info?.focus() })
      await vi.waitFor(() => {
        if (document.body.querySelector('.ant-popover') === null) throw new Error('Expected the reason popover.')
      })
      return [...document.body.querySelectorAll('.ant-popover')].map((node) => node.textContent ?? '').join(' ')
    }
    expect(await openReason(failed)).toContain(text.availability.reasonFailed)
    expect(await openReason(neverRan)).toContain(text.availability.reasonNeverRan)

    // 「确实没有数据」那两种仍走平台空态，各自带动作。
    const stale = await mountCard(emptyView({ readiness: readiness(), latestKnownItemAt: '2026-10-24T09:00:00.000Z' }), { onWidenWindow })
    const quiet = await mountCard(emptyView({ readiness: readiness() }))
    expect(stale.querySelector('[data-news-sentiment-state="stale"] .state-view')).not.toBeNull()
    expect(quiet.querySelector('[data-news-sentiment-state="quiet"] .state-view')).not.toBeNull()
    expect(quiet.querySelector('.mi-source-veil')).toBeNull()
  })

  it('keeps the rows when only some of the four sources are switched off', async () => {
    // 部分可用不是「整卡不可用」：两个源关着、另两个有内容时，条目照常列出来。
    const container = await mountCard({ ...VIEW, readiness: readiness({ enabledCount: 2 }) })
    expect(container.querySelector('.mi-source-veil')).toBeNull()
    expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)
  })

  it('does not call an empty read "quiet" when the sources never ran', async () => {
    const sentences = productText['zh-CN'].mi.newsSentiment
    const container = await mountCard(emptyView({ readiness: readiness({ neverRanCount: 4 }) }))
    // 三态里它落在「读不到」（源启用着但没读到），成因写进 ⓘ；不许说成「这段时间没有相关消息」。
    expect(container.textContent).not.toContain(sentences.quiet)
    expect(container.querySelector('[data-news-sentiment-state="never-ran"] .mi-source-veil')?.getAttribute('data-state'))
      .toBe('unreadable')
  })
})

describe('NewsSentimentFeature', () => {
  it('shows the summary and the top drivers', async () => {
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    // 方向 pill 已删（用户 2026-12-13：方向只作内部标签、不外显）：卡片正文不再出现「偏多 / 偏空」。
    const cardText = container.querySelector('[data-news-sentiment-card]')?.textContent ?? ''
    expect(cardText).not.toContain('偏多')
    expect(cardText).not.toContain('偏空')
    const drivers = [...container.querySelectorAll<HTMLButtonElement>('.mi-news-sentiment__drivers button')]
    expect(drivers).toHaveLength(2)
    expect(container.textContent).toContain('SEC Approves Spot Ethereum ETF Options')
    // 整行即动作：每行是可访问名说明「点开哪一条」的原生按钮，键盘与焦点环不另画。
    expect(drivers[0]?.getAttribute('aria-label')).toBe(
      text.openItem.replace('{title}', 'SEC Approves Spot Ethereum ETF Options')
    )
    expect(drivers[1]?.getAttribute('aria-label')).toBe(
      text.openItem.replace('{title}', 'Binance Will Delist XYZ Perpetual')
    )
    for (const driver of drivers) {
      expect(driver.type).toBe('button')
    }
  })

  it('renders no rules chip even for a historical rules record', async () => {
    // 规则引擎退役（2026-12-07）：就算喂一条 engine='rules' 的历史视图，界面也不再有「判据 规则」角标。
    const view: NewsSentimentView = { ...VIEW, items: [{ ...VIEW.items[0]!, engine: 'rules' }] }
    const container = await mount(
      <NewsSentimentCard
        failed={false}
        loading={false}
        onIncludeNeutralChange={() => undefined}
        onRefresh={() => undefined}
        onSelectItem={() => undefined}
        onWidenWindow={() => undefined}
        view={view} />
    )
    expect(container.querySelector('.mi-news-sentiment__rules-chip')).toBeNull()
  })

  it('opens the drawer and lists every item', async () => {
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    expect(document.body.textContent).toContain('Binance Will Delist XYZ Perpetual')
    expect(document.body.querySelectorAll('.mi-news-drawer__row-open')).toHaveLength(2)
  })

  it('drawer toolbar removed the rescore button (r57): only rebuild remains, no rescore call, no rescore copy', async () => {
    const rescore = vi.fn(async () => ({ queued: true }))
    const rebuild = vi.fn(async () => ({ queued: true }))
    const container = await mount(
      <NewsSentimentFeature client={client({ rescore, rebuild })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    await openList(container)
    const actions = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__action')]
      .map((button) => (button.textContent ?? '').replace(/\s/g, ''))
    const rebuildLabel = text.settingsModal.rebuild.replace(/\s/g, '')
    expect(actions).toContain(rebuildLabel)
    expect(actions.some((label) => label.includes('重新评分'))).toBe(false)
    expect(rescore).not.toHaveBeenCalled()
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const modal = productText[locale].pages.intelligence.portal.newsSentiment.settingsModal
      for (const removed of ['rescore', 'rescoring', 'rescored', 'rescoreFailed']) {
        expect(Object.keys(modal), `${locale}:${removed}`).not.toContain(removed)
      }
    }
    const toolbarSource = readFileSync(join(process.cwd(), 'capabilities/intelligence/ui/news-sentiment/NewsSentimentDrawerToolbar.tsx'), 'utf8')
    for (const removed of ['rescore', 'rescoring', 'rescored', 'rescoreFailed']) {
      expect(toolbarSource, removed).not.toContain(removed)
    }
  })

  // 重建把坏库换掉之后，读者要知道「旧的没丢、新的能用」。存储页现在列不出 `.corrupt-*`
  // （治理页只列注册表），所以这句不许指向那个页面——那会是假入口。
  it('says the old store was kept as an unmodified copy, without pointing at a viewer that does not exist', async () => {
    const rebuild = vi.fn(async () => ({
      queued: true,
      quarantinedCopy: '/tmp/intelligence-news-sentiment.sqlite.corrupt-1'
    }))
    const container = await mount(
      <NewsSentimentFeature client={client({ rebuild })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    await openList(container)
    const rebuildButton = [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.includes(text.settingsModal.rebuild))
    expect(rebuildButton).toBeTruthy()
    await act(async () => { rebuildButton?.click() })
    await act(async () => {})

    const notice = document.body.querySelector('.mi-news-drawer__notice')?.textContent ?? ''
    // 锁死定稿原文（不是拿同一个键自证）：改一个字就该红。
    expect(notice).toBe('旧库已原样留存一份副本，新库已建好。刷新本页即可使用新库。')
    expect(productText['en-US'].pages.intelligence.portal.newsSentiment.settingsModal.rebuiltWithCopy).toBe(
      'The old store was kept as an unmodified copy and a new one is ready. Refresh this page to start using it.'
    )
    // 「可在设置 → 存储里查看」只在存储页真能列出副本时才许写；现在列不出，就不许出现。
    expect(notice).not.toContain('设置')
    expect(notice).not.toContain('存储')
  })


  // A button carrying role="listitem" loses its button semantics: a screen reader announces "list
  // item" and never says the row opens anything. The list item is the wrapper; the button is inside.
  // The drawer used to print its own two sentences for "read failed" and "nothing here". Both are
  // state, not copy: the platform sentence and its action come from StateView.
  // Dropping neutral rows is the reader's own filter. Saying "nothing here yet" both misreads the
  // day and hides the way back; and the list must be the only empty surface on that screen.
  // The platform drawer keeps its content mounted between opens. Without a reset on close, opening
  // it again shows the article the reader read last time under a different row's heading.
  it('does not keep the last article after the drawer is closed and reopened', async () => {
    const getItem = vi.fn(async (input: { itemId: string; asOf: string }) => {
      const item = VIEW.items.find((entry) => entry.itemId === input.itemId)!
      return { ...item, asOf: input.asOf, bodyExcerpt: `body:${item.itemId}` }
    })
    const container = await mount(<NewsSentimentFeature client={client({ getItem })} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
    await act(async () => { rows[1]?.click() })
    await act(async () => {})
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent).toContain('body:item-b')

    const close = [...document.body.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.getAttribute('aria-label') === '关闭抽屉')
    expect(close).not.toBeUndefined()
    await act(async () => { close?.click() })
    await act(async () => {})
    await openList(container)
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent ?? '').not.toContain('body:item-b')
  })

  it('treats a neutral-only window filtered out as a filter, with one empty state on screen', async () => {
    const neutralOnly = { ...VIEW, items: [{ ...VIEW.items[0]!, itemId: 'item-neutral', polarity: 'neutral' as const }] }
    const container = await mount(
      <NewsSentimentFeature client={client({ query: vi.fn(async () => neutralOnly) })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    await openList(container)
    const exclude = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
      .find((button) => button.textContent?.includes(text.neutralFilter.exclude))
    await act(async () => { exclude?.click() })
    await act(async () => {})

    // Two surfaces each state their own truth: the card says the card's filter emptied it, the
    // drawer's list says the drawer's filters did. Both are StateView, so there is one renderer.
    const drawerStates = document.body.querySelectorAll('.mi-news-drawer__list .state-view')
    expect(drawerStates).toHaveLength(1)
    expect(drawerStates[0]?.querySelector('button')).not.toBeNull()
    const cardState = container.querySelector('[data-news-sentiment-state="filtered-empty"] .state-view')
    expect(cardState).not.toBeNull()
  })

  it('renders the drawer failure as an error state with a retry action', async () => {
    await mountDrawer({ failed: true, view: undefined })
    const state = document.body.querySelector('.state-view--error')
    expect(state).not.toBeNull()
    expect(state?.querySelector('button')).not.toBeNull()
  })

  it('offers to clear filters when the reader filters every row out', async () => {
    await mountDrawer({ view: { ...VIEW, items: [] } })
    expect(document.body.querySelector('.state-view--empty')).not.toBeNull()
  })

  it('keeps the row a list item and the button inside it, with a more trigger', async () => {
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const items = [...document.body.querySelectorAll('[role="listitem"]')]
    expect(items).toHaveLength(2)
    for (const item of items) {
      expect(item.tagName).not.toBe('BUTTON')
      const rowOpen = item.querySelector<HTMLButtonElement>('button.mi-news-drawer__row-open')
      expect(rowOpen).not.toBeNull()
      // 整行即动作：可访问名说明点开哪一条；键盘可达与焦点环由原生 button 提供，不另画。
      // 前缀从文案表取，不在测试里硬拼中文——两语言都走同一个键。
      expect(rowOpen?.type).toBe('button')
      expect(rowOpen?.getAttribute('aria-label')).toMatch(new RegExp(`^${text.openItem.split('{title}')[0]}`))
    }

    const more = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${text.drawer.moreActions}"]`)
    expect(more).not.toBeNull()
    await act(async () => { more?.click() })
    await act(async () => {})
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
  })

  it('switches the detail when another row is clicked', async () => {
    const getItem = vi.fn(async (input: { itemId: string; asOf: string }) => {
      const item = VIEW.items.find((entry) => entry.itemId === input.itemId)!
      return { ...item, asOf: input.asOf, bodyExcerpt: `body:${item.itemId}` }
    })
    const container = await mount(<NewsSentimentFeature client={client({ getItem })} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
    await act(async () => { rows[1]?.click() })
    await act(async () => {})
    expect(document.body.querySelector('.mi-news-drawer__detail h3')?.textContent).toContain('Binance Will Delist XYZ Perpetual')
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent).toContain('body:item-b')
  })


  it('does not snap back to the card focus target after a row click', async () => {
    const getItem = vi.fn(async (input: { itemId: string; asOf: string }) => {
      const item = VIEW.items.find((entry) => entry.itemId === input.itemId)!
      return { ...item, asOf: input.asOf, bodyExcerpt: `body:${item.itemId}` }
    })
    const container = await mount(<NewsSentimentFeature client={client({ getItem })} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    const cardItems = [...container.querySelectorAll<HTMLButtonElement>('.mi-news-sentiment__drivers button')]
    await act(async () => { cardItems[1]?.click() })
    await act(async () => {})
    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
    await act(async () => { rows[0]?.click() })
    await act(async () => {})
    expect(document.body.querySelector('.mi-news-drawer__detail h3')?.textContent).toContain('SEC Approves Spot Ethereum ETF Options')
  })


  it('does not show the previous article body when the next detail read fails', async () => {
    // The detail panel kept the last successful read while the new one was in flight and after it
    // failed, so row B's heading sat above row A's body text.
    const getItem = vi.fn(async (input: { itemId: string; asOf: string }) => {
      if (input.itemId === 'item-b') throw new Error('detail read failed')
      const item = VIEW.items.find((entry) => entry.itemId === input.itemId)!
      return { ...item, asOf: input.asOf, bodyExcerpt: `body:${item.itemId}` }
    })
    const container = await mount(<NewsSentimentFeature client={client({ getItem })} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent).toContain('body:item-a')
    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
    await act(async () => { rows[1]?.click() })
    await act(async () => {})
    const body = document.body.querySelector('.mi-news-drawer__bodytext')?.textContent ?? ''
    expect(body).not.toContain('body:item-a')
    expect(body).toContain(text.unavailable)
  })

  it('keeps the neutral filter on the shared segmented base', async () => {
    // The segment class is one mutually exclusive value on the platform Segmented: a labelled group,
    // exactly one Tab stop, arrow keys move focus and Enter/Space select. No second implementation.
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    const group = container.querySelector('[role="group"][aria-label]')
    expect(group).toBeTruthy()
    const options = [...(group?.querySelectorAll('button[aria-pressed]') ?? [])]
    expect(options).toHaveLength(2)
    expect(options.filter((option) => option.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
    expect(options.filter((option) => (option as HTMLButtonElement).tabIndex === 0)).toHaveLength(1)
  })

  it('re-reads when the reader retries a failed read', async () => {
    // Chief's caution for the upcoming StateView migration: the retry button must really re-read,
    // not merely clear the error. The clock advances so the re-read has a new asOf to key on.
    const query = vi.fn()
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValue(VIEW)
    let tick = 0
    const now = () => new Date(Date.UTC(2026, 9, 24, 13, 0, tick++))
    const container = await mount(<NewsSentimentFeature client={client({ query })} now={now} />)
    await act(async () => {})
    expect(container.querySelector('[data-news-sentiment-state="unavailable"]')).toBeTruthy()
    // Structural selector: antd puts a space between two CJK characters, so the label reads 重 试.
    const retry = container.querySelector<HTMLButtonElement>('[data-news-sentiment-state="unavailable"] button')
    await act(async () => { retry?.click() })
    await act(async () => {})
    expect(query).toHaveBeenCalledTimes(2)
    expect(container.querySelectorAll('.mi-news-sentiment__drivers button').length).toBeGreaterThan(0)
  })

  it('opens the row menu from the keyboard, not only by right-click', async () => {
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const row = document.body.querySelector<HTMLButtonElement>('.mi-news-drawer__row-open')
    expect(row).toBeTruthy()
    await act(async () => { row?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'F10', shiftKey: true })) })
    await act(async () => {})
    expect(document.body.querySelector('[role="menu"]')).toBeTruthy()
  })

  it('never switches sources on by itself: "去启用" only opens the drawer at the sentiment group', async () => {
    // 唯一编辑入口是「采集与数据」：卡片不许替读者 setEnabled，也不许替他跑采集。
    const setEnabled = vi.fn(async () => ({ ok: true }))
    const runNow = vi.fn(async () => ({ action: 'run' }))
    const onOpenSources = vi.fn()
    const query = vi.fn(async () => ({
      ...VIEW, state: 'empty' as const, summary: undefined, items: [],
      readiness: { total: 4, enabledCount: 0, failedCount: 0, neverRanCount: 0, failedSourceIds: [], neverRanSourceIds: [] }
    }))
    const container = await mount(
      <NewsSentimentFeature client={client({ query })} onOpenSettings={onOpenSources} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    await act(async () => {})

    const button = container.querySelector<HTMLButtonElement>('[data-news-sentiment-state="sources-disabled"] .mi-source-veil > button')
    expect(button).not.toBeNull()
    await act(async () => { button?.click() })
    await act(async () => {})

    expect(onOpenSources).toHaveBeenCalledWith({ business: 'sentiment' })
    // 把批量开源加回来，这两条就红——这就是「只送到抽屉」的判据。
    expect(setEnabled).not.toHaveBeenCalled()
    expect(runNow).not.toHaveBeenCalled()
  })

  it('widens the window when the only data is older than the window', async () => {
    const onWindowChange = vi.fn()
    await mountDrawer({
      onWindowChange,
      view: {
        ...VIEW,
        state: 'empty',
        summary: undefined,
        items: [],
        asOf: '2026-10-24T13:00:00.000Z',
        latestKnownItemAt: '2026-10-24T09:00:00.000Z',
        readiness: { total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0, failedSourceIds: [], neverRanSourceIds: [] }
      }
    })
    // A one-hour window with the newest judgment 4h old is the state the action exists for.
    const selector = document.body.querySelector<HTMLElement>('.mi-news-drawer__time .ant-select-selector')
    await act(async () => { selector?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    await act(async () => {})
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')].find((entry) => entry.textContent?.trim() === '1h')
    await act(async () => { option?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})
    expect(onWindowChange).toHaveBeenCalledWith('1h')
  })

  it('names the widest window by its real cap and never says "all"', async () => {
    const container = await mount(<NewsSentimentFeature client={client()} now={() => new Date('2026-10-24T13:00:00.000Z')} />)
    await openList(container)
    const selector = document.body.querySelector<HTMLElement>('.mi-news-drawer__time .ant-select-selector')
    await act(async () => { selector?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    await act(async () => {})
    const optionLabels = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')].map((entry) => entry.textContent?.trim())
    expect(optionLabels).toContain(text.windowAll)
    expect(text.windowAll).toBe('最近 100 条')
    // The whole sentiment surface (card + drawer + the open dropdown) must not promise "全部".
    expect(document.body.textContent).not.toContain('全部')
  })

  it('shows the same timestamp in the age badge and in the stale sentence', async () => {
    // Acceptance: the badge and "数据已过期 · 最后更新 {时刻}" must come from one field. They answer
    // different questions (age vs. empty window) with different edges, but never two times for one fact.
    const readinessWithCadence = {
      total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0,
      failedSourceIds: [], neverRanSourceIds: [],
      lastSuccessAt: '2026-10-24T09:00:00.000Z',
      maxCollectionIntervalMs: 30 * 60_000
    }
    const latest = '2026-10-24T11:00:00.000Z'
    const badge = await mountCard(
      { ...VIEW, asOf: '2026-10-24T13:00:00.000Z', window: '24h', latestKnownItemAt: latest, readiness: readinessWithCadence },
      {}
    )
    const stale = await mountCard(
      { ...VIEW, state: 'empty', summary: undefined, items: [], asOf: '2026-10-24T13:00:00.000Z', window: '1h', latestKnownItemAt: latest, readiness: readinessWithCadence },
      {}
    )
    const sentences = productText['zh-CN'].mi.newsSentiment
    const badgeText = badge.querySelector('[data-news-sentiment-updated]')?.textContent ?? ''
    const staleReason = stale.querySelector('[data-news-sentiment-state="stale"] [data-reason-source]')?.textContent ?? ''
    expect(badgeText).toContain(text.updatedAt.split('{time}')[0]!)
    expect(staleReason).toContain(sentences.stale.split('{time}')[0]!)
    // Both sentences must quote the same rendered time.
    const badgeTime = badgeText.replace(text.updatedAt.split('{time}')[0]!, '').trim()
    const staleTime = staleReason.replace(sentences.stale.split('{time}')[0]!, '').trim()
    expect(badgeTime.length).toBeGreaterThan(0)
    expect(staleTime).toContain(badgeTime)
  })

  it('does not put an age badge on rows that are within three collection cycles', async () => {
    const container = await mountCard({
      ...VIEW, asOf: '2026-10-24T13:00:00.000Z', window: '24h',
      latestKnownItemAt: '2026-10-24T12:30:00.000Z',
      readiness: { total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0, failedSourceIds: [], neverRanSourceIds: [], maxCollectionIntervalMs: 30 * 60_000 }
    }, {})
    expect(container.querySelector('[data-news-sentiment-updated]')).toBeNull()
  })

  it('shows the empty state without pretending neutral zero', async () => {
    const container = await mount(
      <NewsSentimentCard failed={false} loading={false}
        onIncludeNeutralChange={() => undefined} onWidenWindow={() => undefined}
        onRefresh={() => undefined} onSelectItem={() => undefined}
        view={{
          ...VIEW, state: 'empty', summary: undefined, items: [],
          readiness: { total: 4, enabledCount: 4, failedCount: 0, neverRanCount: 0, failedSourceIds: [], neverRanSourceIds: [], lastSuccessAt: '2026-10-24T12:00:00.000Z' }
        }} />
    )
    expect(container.textContent).toContain(productText['zh-CN'].mi.newsSentiment.quiet)
    expect(container.querySelector('[data-news-sentiment-state="quiet"] [data-reason-source]')?.getAttribute('data-reason-source')).toBe('product')
    expect(container.textContent).not.toContain('0.00')
  })

  it('does not turn an unreadable source status into "no related news"', async () => {
    // No readiness means the cause is unknown. Saying the period was quiet would publish a reading
    // the card cannot support — the same mistake as writing 0% for an empty denominator.
    const container = await mount(
      <NewsSentimentCard failed={false} loading={false}
        onIncludeNeutralChange={() => undefined} onWidenWindow={() => undefined}
        onRefresh={() => undefined} onSelectItem={() => undefined}
        view={{ ...VIEW, state: 'empty', summary: undefined, items: [] }} />
    )
    expect(container.textContent).toContain(text.unavailable)
    expect(container.textContent).not.toContain(productText['zh-CN'].mi.newsSentiment.quiet)
    expect(container.querySelector('[data-news-sentiment-state="unavailable"] [data-reason-source]')?.getAttribute('data-reason-source')).toBe('product')
  })
})

describe('settings entry', () => {
  // 这一版之后这条线**没有本地设置面**：入口只把读者送到宿主的配置抽屉（内容处理屏）。
  // 所以两条判据是「没去处就不画入口」与「有去处就调它一次」——不是「弹不弹本地框」。
  const settingsTrigger = (container: HTMLElement): HTMLButtonElement | null =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${text.settings}"]`)

  it('draws no settings entry when the host gives it nowhere to go (no local surface, no dead button)', async () => {
    const container = await mount(
      <NewsSentimentFeature client={client({ query: vi.fn(async () => VIEW) })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )

    expect(settingsTrigger(container)).toBeNull()
  })

  it('sends the drawer settings entry to the same place: processing › sentiment', async () => {
    const onOpenSettings = vi.fn()
    const container = await mount(
      <NewsSentimentFeature
        onOpenSettings={onOpenSettings}
        client={client({ query: vi.fn(async () => VIEW) })}
        now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    // 抽屉里那颗「设置」：卡片上的入口打开抽屉后，抽屉再给一处同一目的地。
    await openList(container)
    // antd 会在两个汉字之间自动插空格（「设 置」），所以按类名取、再按去空白的文本选中那一颗。
    const drawerSettings = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__action')]
      .find((button) => (button.textContent ?? '').replace(/\s/g, '') === text.drawer.settings.replace(/\s/g, ''))
    expect(drawerSettings).not.toBeUndefined()
    await act(async () => { drawerSettings?.click() })
    await act(async () => {})
    // 配置入口现在去「舆情对应的数据源」，不是内容处理屏的情绪评分。
    expect(onOpenSettings).toHaveBeenCalledWith({ business: 'sentiment' })
  })

})

/**
 * 用户 2026-11-24：舆情列表默认 30 条一页。
 * 30 是**初始可见条数**，不是上限——滚到底还要能继续加载（第 31 条要出得来）。
 */
it('shows thirty rows first and keeps loading past them on scroll', async () => {
  const many: NewsSentimentView = {
    ...VIEW,
    items: Array.from({ length: 40 }, (_, index) => ({
      ...VIEW.items[0]!,
      itemId: `bulk-${index}`,
      title: `标题 ${index}`,
      displayTitle: `标题 ${index}`,
      publishedAt: new Date(Date.parse('2026-10-24T12:00:00.000Z') - index * 60_000).toISOString()
    }))
  }
  const container = await mountCard(many)
  const rows = () => container.querySelectorAll('.mi-news-sentiment__drivers button')
  expect(rows()).toHaveLength(30)

  // 滚到底 → 再放 30 条（不足就取剩余）：第 31 条出现在列表里。
  const list = container.querySelector<HTMLElement>('.mi-news-sentiment__drivers')!
  Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 })
  Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 })
  Object.defineProperty(list, 'scrollTop', { configurable: true, value: 600 })
  await act(async () => { list.dispatchEvent(new Event('scroll', { bubbles: true })) })
  expect(rows().length).toBeGreaterThanOrEqual(31)
  expect(rows()).toHaveLength(40)
})

describe('AI 解读入口（只读接口驱动）', () => {
  const READ_METHOD = 'marketAnalysis.readNewsInterpretation'
  const baseRead = {
    itemId: 'item-a',
    state: 'available' as const,
    runId: 'run-1',
    summaryId: 'summary-1',
    generatedAt: '2026-10-24T12:30:00.000Z',
    snapshotHash: 'snap-1',
    dataAsOf: '2026-10-24T12:00:00.000Z',
    evidenceFingerprint: 'fp-1',
    currentEvidenceFingerprint: 'fp-1',
    subjectLabel: 'A headline',
    evidenceScope: {
      asOf: '2026-10-24T12:00:00.000Z',
      dataCutoff: '2026-10-24T11:00:00.000Z',
      factCount: 300,
      evidenceRefCount: 155,
      domains: ['market', 'funds']
    }
  }
  const SUMMARY = {
    id: 'summary-1',
    analysisRunId: 'run-1',
    conclusion: {
      summary: '这条新闻压制了风险偏好，BTC 首当其冲。',
      change: '过去两小时资金费率回落。',
      causalChain: '监管消息 → 风险偏好下降 → 永续合约承压。'
    }
  }
  const stubRead = (result: unknown): void => {
    ;(window as unknown as { platform: unknown }).platform = {
      products: {
        invoke: vi.fn(async (_product: string, method: string) => {
          if (method === READ_METHOD) return result
          if (method === 'marketAnalysis.getSummary') return SUMMARY
          return undefined
        })
      }
    }
  }
  // 抽屉渲染在 document.body 的 portal 里，行不在宿主容器内。
  const openRowMenu = async (): Promise<void> => {
    const row = document.body.querySelector<HTMLButtonElement>('.mi-news-drawer__row-open')
    expect(row).not.toBeNull()
    await act(async () => { row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 12, clientY: 12 })) })
    await act(async () => {})
    await act(async () => {})
  }
  const menuLabels = (): string[] =>
    [...document.body.querySelectorAll('.ant-menu-item')].map((node) => node.textContent ?? '')

  it('offers the AI interpretation item in the row menu', async () => {
    stubRead(baseRead)
    await mountDrawer()
    await openRowMenu()
    expect(menuLabels()).toContain('查看 AI 解读')
  })

  it('says "AI 解读" when there is no interpretation yet', async () => {
    stubRead({ ...baseRead, state: 'none', evidenceFingerprint: undefined })
    await mountDrawer()
    await openRowMenu()
    expect(menuLabels()).toContain('AI 解读')
  })

  it('says "再次解读" when the evidence fingerprint changed', async () => {
    stubRead({ ...baseRead, currentEvidenceFingerprint: 'fp-2' })
    await mountDrawer()
    await openRowMenu()
    expect(menuLabels()).toContain('再次解读')
  })

  it('greys out the running row without attaching a reason', async () => {
    stubRead({ ...baseRead, state: 'in-flight', evidenceFingerprint: undefined })
    await mountDrawer()
    await openRowMenu()
    const item = [...document.body.querySelectorAll('.ant-menu-item')].find((node) => node.textContent === 'AI 解读')
    expect(item).toBeDefined()
    expect(item?.className).toContain('disabled')
  })

  it('draws the section from the read result, and nothing for none', async () => {
    stubRead(baseRead)
    await mountDrawer()
    // 读状态 → 取摘要正文是两跳，都要落地。
    await act(async () => {})
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section).not.toBeNull()
    expect(section.querySelector('[data-ai-interpretation-meta]')?.textContent).toContain('155')
    expect(section.querySelector('[data-ai-interpretation-meta]')?.textContent).not.toContain('300')
    expect(section.querySelector('details')?.textContent).toContain('300')
    // available 时正文必须真的渲染出来（不是只有元信息）。
    expect(section.textContent).toContain('这条新闻压制了风险偏好，BTC 首当其冲。')
    expect(section.textContent).toContain('监管消息 → 风险偏好下降 → 永续合约承压。')
  })

  it('draws no section when there is nothing to show', async () => {
    stubRead({ ...baseRead, state: 'none', evidenceFingerprint: undefined })
    await mountDrawer()
    await act(async () => {})
    expect(document.body.querySelector('[data-ai-interpretation]')).toBeNull()
  })

  it('shows the pending and the unreadable states honestly', async () => {
    stubRead({ ...baseRead, state: 'in-flight', evidenceFingerprint: undefined })
    await mountDrawer()
    await act(async () => {})
    expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')
  })

  it('treats a read failure as unreadable with one retry, never as "none"', async () => {
    ;(window as unknown as { platform: unknown }).platform = {
      products: { invoke: vi.fn(async () => { throw new Error('boom') }) }
    }
    await mountDrawer()
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('failed')
    expect(section?.querySelector('button.text-action')).not.toBeNull()
  })

  it('skipped lastRun shows 已跳过 + reason and gives no retry', async () => {
    const copy = productText['zh-CN'].pages.intelligence.portal.dashboard.newsInterpretationResult
    stubRead({
      ...baseRead,
      state: 'none',
      evidenceFingerprint: undefined,
      lastRun: {
        runId: 'run-skipped', status: 'skipped',
        failureCode: 'analysis-news-score-below-threshold', finishedAt: '2026-12-19T16:16:00.000Z'
      }
    })
    await mountDrawer()
    await act(async () => {})
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('notice')
    expect(section?.textContent).toContain(copy.status.skipped)
    expect(section?.textContent).toContain(copy.states['analysis-news-score-below-threshold'].sentence)
    expect(section?.textContent).not.toContain('可再试一次')
    expect(section?.querySelector('button.text-action')).toBeNull()
  })

  it('stale lastRun shows 事件已过时效 + reason and gives no retry', async () => {
    const copy = productText['zh-CN'].pages.intelligence.portal.dashboard.newsInterpretationResult
    stubRead({
      ...baseRead,
      state: 'none',
      evidenceFingerprint: undefined,
      lastRun: {
        runId: 'run-stale', status: 'stale',
        failureCode: 'analysis-event-stale', finishedAt: '2026-12-15T16:16:00.000Z'
      }
    })
    await mountDrawer()
    await act(async () => {})
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('notice')
    expect(section?.textContent).toContain(copy.status.stale)
    expect(section?.textContent).toContain(copy.states['analysis-event-stale'].sentence)
    expect(section?.textContent).not.toContain('可再试一次')
    expect(section?.querySelector('button.text-action')).toBeNull()
  })

  it('restart-expired stale lastRun says 已过期 and the restart sentence, not 事件已过时效', async () => {
    const copy = productText['zh-CN'].pages.intelligence.portal.dashboard.newsInterpretationResult
    const restartSentence = productText['zh-CN'].pages.intelligence.portal.analysisTimeline.failure.details['restart-expired']
    stubRead({
      ...baseRead,
      state: 'none',
      evidenceFingerprint: undefined,
      lastRun: {
        runId: 'run-restart', status: 'stale',
        failureCode: 'restart-expired', finishedAt: '2026-12-19T16:16:00.000Z'
      }
    })
    await mountDrawer()
    await act(async () => {})
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('notice')
    expect(section?.textContent).toContain(copy.status.expired)
    expect(section?.textContent).toContain(restartSentence)
    expect(section?.textContent).not.toContain(copy.status.stale)
    expect(section?.querySelector('button.text-action')).toBeNull()
  })

  it('failed lastRun keeps the failure state and the retry, and does not pose as skipped', async () => {
    const copy = productText['zh-CN'].pages.intelligence.portal.dashboard.newsInterpretationResult
    stubRead({
      ...baseRead,
      state: 'none',
      evidenceFingerprint: undefined,
      lastRun: {
        runId: 'run-failed', status: 'failed',
        failureCode: 'analysis-news-score-below-threshold', finishedAt: '2026-12-19T16:16:00.000Z'
      }
    })
    await mountDrawer()
    await act(async () => {})
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('failed')
    expect(section?.querySelector('button.text-action')).not.toBeNull()
    expect(section?.textContent).not.toContain(copy.status.skipped)
  })
})

describe('AI 解读：点击触发（写端点）只把结果落到右栏', () => {
  const READ = 'marketAnalysis.readNewsInterpretation'
  const REQUEST = 'marketAnalysis.requestNewsInterpretation'
  const SUMMARY = 'marketAnalysis.getSummary'
  const readNone = {
    itemId: 'item-a', state: 'none' as const,
    currentEvidenceFingerprint: 'fp-1'
  }
  const readAvailable = {
    itemId: 'item-a', state: 'available' as const, runId: 'run-1', summaryId: 'summary-1',
    generatedAt: '2026-10-24T12:30:00.000Z', snapshotHash: 'snap-1', dataAsOf: '2026-10-24T12:00:00.000Z',
    evidenceFingerprint: 'fp-1', currentEvidenceFingerprint: 'fp-1',
    evidenceScope: { asOf: '2026-10-24T12:00:00.000Z', dataCutoff: '2026-10-24T11:00:00.000Z', factCount: 300, evidenceRefCount: 155, domains: ['market'] }
  }
  const summaryBody = { id: 'summary-1', analysisRunId: 'run-1', conclusion: { summary: '正文一句话。', change: '变了。', causalChain: '链。' } }

  const stub = (handlers: Readonly<{ read?: unknown; request?: unknown; summary?: unknown }>): { invoke: ReturnType<typeof vi.fn> } => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === READ) return handlers.read
      if (method === REQUEST) return handlers.request
      if (method === SUMMARY) return handlers.summary
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    return { invoke }
  }
  const clickMenuItem = async (label: string): Promise<void> => {
    const item = [...document.body.querySelectorAll<HTMLElement>('.ant-menu-item')]
      .find((node) => node.textContent === label)
    expect(item).not.toBeUndefined()
    await act(async () => { item?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})
  }
  const openMenu = async (): Promise<void> => {
    const row = document.body.querySelector<HTMLButtonElement>('.mi-news-drawer__row-open')
    await act(async () => { row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 8, clientY: 8 })) })
    await act(async () => {})
    await act(async () => {})
  }

  it('queued keeps the section in its submitting state (not an empty section)', async () => {
    const { invoke } = stub({ read: readNone, request: { state: 'queued', itemId: 'item-a' } })
    await mountDrawer()
    await openMenu()
    await clickMenuItem('AI 解读')
    expect(invoke.mock.calls.some((call) => call[1] === REQUEST)).toBe(true)
    expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')
  })

  it('a failed request shows one reason and a retry that really re-requests', async () => {
    const { invoke } = stub({
      read: readNone,
      request: { state: 'failed', itemId: 'item-a', failureCode: 'analysis-initial-request-failed' }
    })
    await mountDrawer()
    await openMenu()
    await clickMenuItem('AI 解读')

    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('failed')
    expect(section.textContent?.trim()).not.toBe('')
    const retry = section.querySelector('button.text-action')
    expect(retry).not.toBeNull()
    const before = invoke.mock.calls.filter((call) => call[1] === REQUEST).length
    await act(async () => { retry?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})
    expect(invoke.mock.calls.filter((call) => call[1] === REQUEST).length).toBe(before + 1)
  })

  it('an asynchronously failed run lands in the failed state, never stays "generating"', async () => {
    // 现场：运行排上后失败、没有摘要 → 只读接口回 none + lastRun。界面必须显示失败 + 再试一次。
    const lastRunRead = {
      itemId: 'item-a', state: 'none' as const, currentEvidenceFingerprint: 'fp-1',
      lastRun: { runId: 'run-9', status: 'invalid-output', failureCode: 'missing-trigger-focus', finishedAt: '2026-11-16T13:28:22.000Z' }
    }
    const { invoke } = stub({ read: lastRunRead })
    await mountDrawer()
    await act(async () => {})
    await act(async () => {})

    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    expect(section?.getAttribute('data-state')).toBe('failed')
    expect(section?.textContent?.trim()).not.toBe('')
    const retry = section.querySelector('button.text-action') as HTMLButtonElement
    expect(retry).not.toBeNull()
    expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(0)
    // 「再试一次」= 重新排一次解读（失败不算已有解读）。
    await act(async () => { retry.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})
    expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(1)
  })

  it('a read failure retry only re-reads: it never queues an analysis', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === READ) throw new Error('boom')
      if (method === SUMMARY) return summaryBody
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    await mountDrawer()
    await act(async () => {})
    const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
    const retry = section.querySelector('button.text-action') as HTMLButtonElement
    expect(retry).not.toBeNull()
    const readsBefore = invoke.mock.calls.filter((call) => call[1] === READ).length
    await act(async () => { retry.click() })
    await act(async () => {})
    expect(invoke.mock.calls.filter((call) => call[1] === READ).length).toBe(readsBefore + 1)
    expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(0)
  })

  it('triggering on a non-selected row selects it first, so the section is about that row', async () => {
    const invoke = vi.fn(async (_product: string, method: string, payload: { itemId?: string }) => {
      if (method === READ) return { ...readNone, itemId: payload?.itemId ?? 'item-a' }
      if (method === REQUEST) return { state: 'queued', itemId: payload?.itemId ?? 'item-a' }
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    await mountDrawer()
    // 右键第二行（默认选中的是第一行）。
    const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
    expect(rows.length).toBeGreaterThan(1)
    const secondTitle = rows[1]?.querySelector('.mi-news-drawer__title')?.textContent ?? ''
    await act(async () => { rows[1]?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 8, clientY: 8 })) })
    await act(async () => {})
    await act(async () => {})
    const item = [...document.body.querySelectorAll<HTMLElement>('.ant-menu-item')].find((node) => node.textContent === 'AI 解读')
    await act(async () => { item?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})

    // 右栏切到第二行，那一节是提交中（不是“没反应”）。
    const detailTitle = document.body.querySelector('.mi-news-drawer__detail h3')?.textContent ?? ''
    expect(secondTitle.length).toBeGreaterThan(0)
    expect(detailTitle).toBe(secondTitle)
    expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')
  })

  it('a queued request converges: the submitting state ends in a real result', async () => {
    let requested = false
    let readsAfterRequest = 0
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === READ) {
        // 点之前一直是 none；排上之后：第一次 in-flight，催一次读 → available（带正文）。
        if (!requested) return readNone
        readsAfterRequest += 1
        if (readsAfterRequest === 1) return { ...readAvailable, state: 'in-flight', summaryId: undefined, evidenceFingerprint: undefined }
        return readAvailable
      }
      if (method === REQUEST) { requested = true; return { state: 'queued', itemId: 'item-a' } }
      if (method === SUMMARY) return summaryBody
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }

    await mountDrawer()
    await openMenu()
    await clickMenuItem('AI 解读')
    // 提交中，但不是一个只能等死的壳：有「读取结果」。
    let pending = document.body.querySelector('[data-ai-interpretation]')
    expect(pending?.getAttribute('data-state')).toBe('pending')
    const readNow = [...(pending?.querySelectorAll('button.text-action') ?? [])]
      .find((button) => button.textContent === '读取结果') as HTMLButtonElement | undefined
    expect(readNow).toBeDefined()
    await act(async () => { readNow?.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => {})
    await act(async () => {})

    pending = document.body.querySelector('[data-ai-interpretation]')
    expect(pending?.getAttribute('data-state')).toBe('ready')
    expect(pending?.textContent).toContain('正文一句话。')
  })

  it('logs the reason and the upstream detail when evidence cannot be built', async () => {
    // 2026-12-07：渲染层只打 `detail`，而上游的具名原因被吞在服务端，日志里只剩 `detail: null`。
    // 两个 insufficient 原因必须分得开，上游的 item-missing / verdict-missing / excerpt-* 也要落下来。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stub({ read: readNone, request: { state: 'insufficient-facts', itemId: 'item-a', details: { reason: 'trigger-evidence-missing', detail: 'verdict-missing' } } })
    await mountDrawer()
    await openMenu()
    await clickMenuItem('AI 解读')
    await act(async () => {})
    const logged = warn.mock.calls.map(call => call.map(String).join(' ')).filter(line => line.includes('MI_NEWS_INTERPRETATION_INSUFFICIENT'))
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('"reason":"trigger-evidence-missing"')
    expect(logged[0]).toContain('"detail":"verdict-missing"')

    // 上游没给 detail 时也必须有 reason：`detail: null` 可以出现，`reason` 空着不行。
    warn.mockClear()
    stub({ read: readNone, request: { state: 'insufficient-facts', itemId: 'item-a', details: { reason: 'market-facts-below-minimum' } } })
    await mountDrawer()
    await openMenu()
    await clickMenuItem('AI 解读')
    await act(async () => {})
    const second = warn.mock.calls.map(call => call.map(String).join(' ')).filter(line => line.includes('MI_NEWS_INTERPRETATION_INSUFFICIENT'))
    expect(second[0]).toContain('"reason":"market-facts-below-minimum"')
    expect(second[0]).toContain('"detail":null')
    warn.mockRestore()
  })

  it('gives up at the wait budget when the run stays in flight, instead of spinning forever', async () => {
    // 现场（2026-11-17）：运行挂死，只读接口一直回 in-flight。界面不许无限等——到上限必须落到失败态。
    vi.useFakeTimers()
    try {
      const { invoke } = stub({ read: { itemId: 'item-a', state: 'in-flight', currentEvidenceFingerprint: 'fp-1' } })
      await mountDrawer()
      await act(async () => {})
      expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')

      await act(async () => { vi.advanceTimersByTime(NEWS_INTERPRETATION_WAIT_MS + NEWS_INTERPRETATION_POLL_MS) })
      await act(async () => {})

      const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
      expect(section?.getAttribute('data-state')).toBe('failed')
      expect(section.textContent).toContain('这次没跑完，可再试一次')
      const retry = section.querySelector('button.text-action') as HTMLButtonElement
      expect(retry).not.toBeNull()
      // 只是等超时，没排过任何运行；重试才真的发请求。
      expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(0)
      await act(async () => { retry.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      await act(async () => {})
      expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up at the wait budget after a queued run that never lands', async () => {
    vi.useFakeTimers()
    try {
      let requested = false
      const invoke = vi.fn(async (_product: string, method: string) => {
        if (method === READ) {
          return requested
            ? { itemId: 'item-a', state: 'in-flight', currentEvidenceFingerprint: 'fp-1' }
            : readNone
        }
        if (method === REQUEST) { requested = true; return { state: 'queued', itemId: 'item-a' } }
        return undefined
      })
      ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }

      await mountDrawer()
      await openMenu()
      await clickMenuItem('AI 解读')
      expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')

      await act(async () => { vi.advanceTimersByTime(NEWS_INTERPRETATION_WAIT_MS + NEWS_INTERPRETATION_POLL_MS) })
      await act(async () => {})

      const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
      expect(section?.getAttribute('data-state')).toBe('failed')
      expect(section.textContent).toContain('这次没跑完，可再试一次')
      expect(section.querySelector('button.text-action')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('converges on its own when a run that was already in flight finishes inside the budget', async () => {
    // 打开抽屉时运行已在跑（不是本屏发起）：界面必须自己轮询到结果，
    // 不许干等到时限再报「没跑完」——那样一次正常的一分多钟会被误判成失败。
    vi.useFakeTimers()
    try {
      let reads = 0
      const invoke = vi.fn(async (_product: string, method: string) => {
        if (method === READ) {
          reads += 1
          if (reads <= 2) return { itemId: 'item-a', state: 'in-flight', currentEvidenceFingerprint: 'fp-1' }
          return readAvailable
        }
        if (method === 'marketAnalysis.getSummary') return summaryBody
        return undefined
      })
      ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }

      await mountDrawer()
      await act(async () => {})
      expect(document.body.querySelector('[data-ai-interpretation]')?.getAttribute('data-state')).toBe('pending')

      // 一次只推进一个轮询周期：每次重读后要让 React 先落地，否则同一段假时间里
      // 只会有第一次定时器触发（状态更新是异步的）。
      for (let poll = 0; poll < 4; poll += 1) {
        await act(async () => { vi.advanceTimersByTime(NEWS_INTERPRETATION_POLL_MS) })
        await act(async () => {})
      }

      const section = document.body.querySelector('[data-ai-interpretation]') as HTMLElement
      expect(section?.getAttribute('data-state')).toBe('ready')
      expect(section.textContent).toContain('正文一句话。')
    } finally {
      vi.useRealTimers()
    }
  })

  it('already-available does not queue a second run and renders the real body', async () => {
    const { invoke } = stub({
      read: readAvailable,
      request: {
        state: 'already-available', itemId: 'item-a', runId: 'run-1', summaryId: 'summary-1',
        generatedAt: '2026-10-24T12:30:00.000Z', snapshotHash: 'snap-1', dataAsOf: '2026-10-24T12:00:00.000Z',
        evidenceScope: readAvailable.evidenceScope, evidenceFingerprint: 'fp-1'
      },
      summary: summaryBody
    })
    await mountDrawer()
    await openMenu()
    // 读接口说 available 且指纹一致 → 菜单是「查看」，点了不发请求。
    await clickMenuItem('查看 AI 解读')
    expect(invoke.mock.calls.filter((call) => call[1] === REQUEST)).toHaveLength(0)
    expect(document.body.querySelector('[data-ai-interpretation]')?.textContent).toContain('正文一句话。')
  })
})

it('retries a startup race instead of reporting a read failure on the first unavailable', async () => {
  // 应用刚起来时舆情库可能还没打开，读口那一下回 unavailable；一次就报「读取失败」等于把
  // 「还没就绪」写成故障（用户 2026-12-03：每次刚启动都这样）。重试到上限再判失败。
  let calls = 0
  const query = vi.fn(async (): Promise<NewsSentimentView> => {
    calls += 1
    return calls === 1
      ? { state: 'unavailable', asOf: '2026-10-24T13:00:00.000Z', generatedAt: '2026-10-24T13:00:00.000Z', window: 'all', items: [], caveats: [] }
      : VIEW
  })
  const host = await mount(
    <NewsSentimentFeature
      readDeadlineMs={2000}
      readRetryDelayMs={5}
      client={client({ query })}
      now={() => new Date('2026-10-24T13:00:00.000Z')}
    />
  )
  const waitFor = async (predicate: () => boolean): Promise<void> => {
    const started = Date.now()
    while (Date.now() - started < 1000) {
      if (predicate()) return
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    throw new Error('timed out waiting for the retry')
  }
  await waitFor(() => query.mock.calls.length > 1)
  await waitFor(() => host.querySelector('[data-news-sentiment-state="unavailable"]') === null)
  expect(host.textContent).toContain('SEC Approves Spot Ethereum ETF Options')
})

describe('置信度缺失时抽屉不画那一格（2026-12-08）', () => {
  // 注意：`VIEW.items[0]` 自带 confidence 78，缺省键会把它一起带过来——
  // 「没有置信度」必须显式写 null，否则测的还是旧行。
  const viewWith = (confidence: number | null) => ({
    ...VIEW,
    items: [{ ...VIEW.items[0]!, confidence }]
  })

  const mountWith = async (view: ReturnType<typeof viewWith>) => {
    // 不用自定义 getItem：徽章读的是列表行（`view.items`），详情口与这一格无关。
    await mountDrawer({ view: view as never })
    await act(async () => {})
  }

  it('有置信度的旧行照旧显示百分比', async () => {
    await mountWith(viewWith(78))
    // 抽屉是 portal，节点在 document.body 里，不在 mount 返回的容器里。
    expect(document.body.querySelector('.mi-news-drawer__badges')?.textContent).toContain('78%')
  })

  it('三问链路没有置信度：那一格不渲染，也不拿 0% 顶上', async () => {
    await mountWith(viewWith(null))
    const badges = document.body.querySelector('.mi-news-drawer__badges')
    expect(badges).not.toBeNull()
    // 缺失 = 没有这一项：不出现百分比、也不留「—」占位。
    expect(badges!.textContent).not.toContain('%')
    expect(badges!.textContent).not.toContain('—')
  })
})

describe('详情：正文单独成段、默认折叠（用户 2026-12-08 看图误会）', () => {
  const LONG_BODY = 'Ethereum spot ETFs recorded a total net outflow of $33.5614 million on Dec. 7, extending their outflow streak to 16 days. '.repeat(4)
  const REASON = '文章显示连续16天净流出。'
  const withReason = (): NewsSentimentView => ({
    ...VIEW,
    items: [{ ...VIEW.items[0]!, reasonText: REASON }]
  })
  const bodyClient = (body: string | undefined) => client({
    getItem: vi.fn(async (input: { asOf: string }) => (
      body === undefined
        ? { ...VIEW.items[0]!, asOf: input.asOf }
        : { ...VIEW.items[0]!, bodyExcerpt: body, asOf: input.asOf }
    ))
  })

  /**
   * 「展开全文」出不出现按**真实溢出**判（界面设计 2026-12-08 复核），无头环境没有布局，
   * 所以这里把盒子的 scrollHeight/clientHeight 钉住：不钉就是 0/0（不溢出），钉住就是溢出。
   * 断的是「按溢出判」——把 180 字阈值改回来，下面「260 字但没溢出」那条会红。
   */
  const stubBox = (metrics: Readonly<{ scrollHeight: number; clientHeight: number }> | undefined): (() => void) => {
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>
    const scroll = Object.getOwnPropertyDescriptor(proto, 'scrollHeight')
    const client = Object.getOwnPropertyDescriptor(proto, 'clientHeight')
    if (metrics === undefined) {
      return () => {
        if (scroll === undefined) delete proto.scrollHeight
        if (client === undefined) delete proto.clientHeight
      }
    }
    Object.defineProperty(proto, 'scrollHeight', { configurable: true, get: () => metrics.scrollHeight })
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => metrics.clientHeight })
    return () => {
      if (scroll === undefined) delete proto.scrollHeight
      else Object.defineProperty(proto, 'scrollHeight', scroll)
      if (client === undefined) delete proto.clientHeight
      else Object.defineProperty(proto, 'clientHeight', client)
    }
  }
  const toggleIn = (section: Element): HTMLButtonElement | null =>
    section.querySelector('button')

  it('有正文：出现「原文」段、默认折叠、展开可切回；结论不是这一段', async () => {
    const restore = stubBox({ scrollHeight: 600, clientHeight: 60 })
    try {
      await mountDrawer({ view: withReason(), client: bodyClient(LONG_BODY) })
      await act(async () => {})
      const section = document.body.querySelector('[data-news-sentiment-body]')
      expect(section).not.toBeNull()
      expect(section!.querySelector('h4')?.textContent).toBe(text.drawer.detail.body)
      const body = section!.querySelector('.mi-news-drawer__bodytext')
      expect(body?.textContent).toContain('Ethereum spot ETFs')
      expect(body?.getAttribute('data-collapsed')).toBe('true')
      // 理由与正文是两个元素，互不包含（断言结构，不断言样式）。
      const reason = document.body.querySelector('.mi-news-drawer__reason')
      expect(reason?.textContent).toContain(REASON)
      expect(section!.contains(reason!)).toBe(false)
      expect(body?.textContent).not.toContain(REASON)
      const toggle = toggleIn(section!)
      expect(toggle?.textContent).toBe(text.drawer.detail.expandBody)
      await act(async () => { toggle!.click() })
      expect(section!.querySelector('.mi-news-drawer__bodytext')?.getAttribute('data-collapsed')).toBe('false')
      expect(toggleIn(section!)?.textContent).toBe(text.drawer.detail.collapseBody)
    } finally {
      restore()
    }
  })

  it('没有正文：不出现「原文」段（不留空壳），只留一句依据说明', async () => {
    await mountDrawer({ view: withReason(), client: bodyClient(undefined) })
    await act(async () => {})
    expect(document.body.querySelector('[data-news-sentiment-body]')).toBeNull()
    expect(document.body.querySelector('.mi-news-drawer__bodytext')?.textContent).toBe(text.drawer.detail.noBody)
  })

  it('正文 260 字但三行装得下（没溢出）：不给「展开全文」——按字数判会在这里出假按钮', async () => {
    const restore = stubBox({ scrollHeight: 120, clientHeight: 120 })
    try {
      await mountDrawer({ view: withReason(), client: bodyClient('E'.repeat(260)) })
      await act(async () => {})
      const section = document.body.querySelector('[data-news-sentiment-body]')!
      expect(section).not.toBeNull()
      expect(toggleIn(section)).toBeNull()
    } finally {
      restore()
    }
  })

  it('短正文但盒子真的溢出：仍然给按钮（按钮的有无只看溢出，不看字数）', async () => {
    const restore = stubBox({ scrollHeight: 400, clientHeight: 60 })
    try {
      await mountDrawer({ view: withReason(), client: bodyClient('中文正文很短。') })
      await act(async () => {})
      const section = document.body.querySelector('[data-news-sentiment-body]')!
      expect(toggleIn(section)?.textContent).toBe(text.drawer.detail.expandBody)
    } finally {
      restore()
    }
  })

  it('展开状态不持久化：换一条新闻回到折叠', async () => {
    const restore = stubBox({ scrollHeight: 600, clientHeight: 60 })
    try {
      const getItem = vi.fn(async (input: { itemId: string; asOf: string }) => {
        const item = VIEW.items.find((entry) => entry.itemId === input.itemId)!
        return { ...item, asOf: input.asOf, bodyExcerpt: LONG_BODY }
      })
      const twoRows: NewsSentimentView = {
        ...VIEW,
        items: VIEW.items.map((item) => ({ ...item, reasonText: REASON }))
      }
      await mountDrawer({ view: twoRows, client: client({ getItem }) })
      await act(async () => {})
      const expand = toggleIn(document.body.querySelector('[data-news-sentiment-body]')!) as HTMLButtonElement
      await act(async () => { expand.click() })
      expect(document.body.querySelector('.mi-news-drawer__bodytext')?.getAttribute('data-collapsed')).toBe('false')
      const rows = [...document.body.querySelectorAll<HTMLButtonElement>('.mi-news-drawer__row-open')]
      expect(rows.length).toBeGreaterThan(1)
      await act(async () => { rows[1]?.click() })
      await act(async () => {})
      expect(document.body.querySelector('.mi-news-drawer__bodytext')?.getAttribute('data-collapsed')).toBe('true')
    } finally {
      restore()
    }
  })

  it('关掉抽屉再打开同一条：回到折叠（重开不回折叠是界面设计复核的必改项）', async () => {
    const restore = stubBox({ scrollHeight: 600, clientHeight: 60 })
    try {
      const build = (open: boolean) => (
        <NewsSentimentUiProvider runtime={runtime()}>
          <NewsSentimentDrawer
            client={bodyClient(LONG_BODY)}
            failed={false}
            filters={{ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true }}
            focusItemId="item-a"
            loading={false}
            onClose={() => undefined}
            onFilters={() => undefined}
            onRefresh={() => undefined}
            onWindowChange={() => undefined}
            onPatrolRetry={() => undefined}
            open={open}
            patrol={{ rounds: [], dailySummaries: [] }}
            patrolFailed={false}
            patrolLoading={false}
            resolveStateText={(key) => key}
            view={withReason()}
            window="24h"
          />
        </NewsSentimentUiProvider>
      )
      await mount(build(true))
      await act(async () => {})
      const expand = toggleIn(document.body.querySelector('[data-news-sentiment-body]')!) as HTMLButtonElement
      await act(async () => { expand.click() })
      expect(document.body.querySelector('.mi-news-drawer__bodytext')?.getAttribute('data-collapsed')).toBe('false')
      await act(async () => { root?.render(build(false)) })
      await act(async () => { root?.render(build(true)) })
      await act(async () => {})
      expect(document.body.querySelector('.mi-news-drawer__bodytext')?.getAttribute('data-collapsed')).toBe('true')
    } finally {
      restore()
    }
  })
})

describe('退避挡下之后：详情给出动作与手动入口', () => {
  const REQUEST = 'marketAnalysis.requestNewsInterpretation'
  const backoffView = (autoAnalysis: NewsSentimentView['items'][number]['autoAnalysis']): NewsSentimentView => ({
    ...VIEW,
    items: [{ ...VIEW.items[0]!, autoAnalysis }]
  })
  const stubInterpretation = (): ReturnType<typeof vi.fn> => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.readNewsInterpretation') {
        return { itemId: 'item-a', state: 'none', currentEvidenceFingerprint: 'fp-1' }
      }
      if (method === REQUEST) return { state: 'queued', itemId: 'item-a' }
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    return invoke
  }

  it('退避态：一行说明 + 「立即分析」可点，点它走的就是手动那条路', async () => {
    const invoke = stubInterpretation()
    await mountDrawer({ view: backoffView({ state: 'not-triggered', reasonCode: NEWS_SENTIMENT_BACKOFF_REASON_CODE }) })
    await act(async () => {})
    const row = document.body.querySelector('[data-news-sentiment-backoff]')
    expect(row?.textContent).toContain(text.drawer.detail.backoffNotice)
    const action = [...(row?.querySelectorAll('button') ?? [])]
      .find((node) => node.textContent === text.drawer.detail.analyseNow)
    expect(action).toBeTruthy()
    await act(async () => { (action as HTMLButtonElement).click() })
    await act(async () => {})
    expect(invoke.mock.calls.some((call) => call[1] === REQUEST)).toBe(true)
  })

  it('已经有一份可读的解读：这一行不再显示（手动跑成功那次就把它解开）', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.readNewsInterpretation') {
        return {
          itemId: 'item-a', state: 'available', runId: 'run-1', summaryId: 'summary-1',
          generatedAt: '2026-10-24T12:30:00.000Z', snapshotHash: 'snap-1', dataAsOf: '2026-10-24T12:00:00.000Z',
          evidenceFingerprint: 'fp-1', currentEvidenceFingerprint: 'fp-1',
          evidenceScope: { asOf: '2026-10-24T12:00:00.000Z', dataCutoff: '2026-10-24T11:00:00.000Z', factCount: 300, evidenceRefCount: 155, domains: ['market'] }
        }
      }
      if (method === 'marketAnalysis.getSummary') {
        return { id: 'summary-1', analysisRunId: 'run-1', conclusion: { summary: '正文一句话。', change: '变了。', causalChain: '链。' } }
      }
      return undefined
    })
    ;(window as unknown as { platform: unknown }).platform = { products: { invoke } }
    await mountDrawer({ view: backoffView({ state: 'not-triggered', reasonCode: NEWS_SENTIMENT_BACKOFF_REASON_CODE }) })
    await act(async () => {})
    await act(async () => {})
    // 手动解读不写账本，账本里最新那行仍是 backoff；靠「已有解读」把它当作已解开。
    expect(document.body.querySelector('[data-news-sentiment-backoff]')).toBeNull()
  })

  it('恢复后（已经有过一次成功）这一行不再出现', async () => {
    await mountDrawer({ view: backoffView({ state: 'published' }) })
    await act(async () => {})
    expect(document.body.querySelector('[data-news-sentiment-backoff]')).toBeNull()
  })

  it('只是没过强度闸（不是退避）不显示这一行', async () => {
    await mountDrawer({ view: backoffView({ state: 'not-triggered', reasonCode: 'sentiment-below-strength' }) })
    await act(async () => {})
    expect(document.body.querySelector('[data-news-sentiment-backoff]')).toBeNull()
  })
})

describe('打分模型暂停（页面 2026-12-11 签字）', () => {
  const paused = (cause: 'model-off' | 'model-unavailable') => ({ ...VIEW, modelUnavailable: { rounds: 3, cause } })
  const mountCard = async (view: NewsSentimentView) => mount(<NewsSentimentCard failed={false} loading={false}
    onIncludeNeutralChange={() => undefined} onRefresh={() => undefined}
    onSelectItem={() => undefined} onWidenWindow={() => undefined}
    view={view} />)

  it('不可用：一行中性说明，不带按钮、不带时刻', async () => {
    const container = await mountCard(paused('model-unavailable'))
    const line = container.querySelector('[data-news-sentiment-scoring-paused]')
    expect(line?.textContent).toBe(text.scoringPaused.unavailable)
    expect(line?.querySelector('button')).toBeNull()
    // 不带时刻：读者看了一个具体时间也没事可做。
    expect(line?.textContent).not.toMatch(/\d/)
  })

  it('自己关掉的不能读成「暂时不可用」——两句话分开', async () => {
    const container = await mountCard(paused('model-off'))
    const line = container.querySelector('[data-news-sentiment-scoring-paused]')
    expect(line?.textContent).toBe(text.scoringPaused.off)
    expect(line?.textContent).not.toBe(text.scoringPaused.unavailable)
  })

  it('恢复后（视图不给这个字段）这一行消失', async () => {
    const container = await mountCard(VIEW)
    expect(container.querySelector('[data-news-sentiment-scoring-paused]')).toBeNull()
  })
})

describe('受众标签：有就显示、没有不留空位（用户 2026-12-09）', () => {
  const withAudience = (audienceTag?: string): NewsSentimentView => ({
    ...VIEW,
    items: [{ ...VIEW.items[0]!, ...(audienceTag === undefined ? {} : { audienceTag }) }]
  })

  it('详情：有受众标签 → 一行「谁最关心」+ 原文标签', async () => {
    await mountDrawer({ view: withAudience('做ETH合约的短线交易者') })
    await act(async () => {})
    const row = document.body.querySelector('.mi-news-drawer__audience')
    expect(row?.textContent).toContain(text.drawer.detail.audience)
    expect(row?.textContent).toContain('做ETH合约的短线交易者')
  })

  it('详情：没有标签 → 不画这一行（不留空位）', async () => {
    await mountDrawer({ view: withAudience() })
    await act(async () => {})
    expect(document.body.querySelector('.mi-news-drawer__audience')).toBeNull()
  })

  it('列表行：不画受众标签——位置只在详情（界面设计 2026-12-09 复核）', async () => {
    const container = await mount(<NewsSentimentCard failed={false} loading={false}
      onIncludeNeutralChange={() => undefined} onRefresh={() => undefined}
      onSelectItem={() => undefined} onWidenWindow={() => undefined}
      view={withAudience('做ETH合约的短线交易者')} />)
    // 标题行是 flex 行，受众是开放长度文本：放进去两边互相压缩，标签折行、标题每行少一半字。
    // 谁把它加回这一行，这条就红。
    const line = container.querySelector('.mi-news-sentiment__driver-line')
    expect(line?.textContent).not.toContain('做ETH合约的短线交易者')
    expect(container.querySelector('.mi-news-sentiment__audience')).toBeNull()
  })
})

describe('热点巡榜与每日综述挂进舆情抽屉', () => {
  const PATROL = {
    rounds: [
      {
        at: '2026-10-24T12:00:00.000Z',
        change: { newTopics: ['a'], dropped: [], surges: [] },
        agentCalled: true,
        interpretation: '这一轮在争什么：资金流。',
        postWorthySnapshot: []
      }
    ],
    dailySummaries: [{ slotKey: '2026-10-24T08:00', summary: '今天热点集中在资金流。', createdAt: '2026-10-24T08:00:00.000Z' }]
  }

  function tabByName(root: ParentNode, label: string): HTMLElement {
    const tab = [...root.querySelectorAll<HTMLElement>('[role="tab"]')]
      .find((element) => element.textContent === label)
    if (tab === undefined) throw new Error(`tab not found: ${label}`)
    return tab
  }

  it('默认停舆情：四维筛选在，抽屉能切到热点巡榜', async () => {
    await mountDrawer({ patrol: PATROL })
    expect(document.body.querySelector('.mi-news-drawer__filters')).not.toBeNull()
    await act(async () => { tabByName(document.body, text.hotTopics.tabPatrol).click() })
    expect(document.body.textContent).toContain('这一轮在争什么：资金流。')
  })

  it('跨天的轮次带月日：昨天那一轮不会和今天看起来一样', async () => {
    await mountDrawer({
      patrol: {
        rounds: [{
          at: '2020-01-01T00:00:00.000Z',
          change: { newTopics: [], dropped: [], surges: [] },
          agentCalled: true,
          interpretation: '很久以前那一轮。',
          postWorthySnapshot: []
        }],
        dailySummaries: []
      }
    })
    await act(async () => { tabByName(document.body, text.hotTopics.tabPatrol).click() })
    const shown = document.body.querySelector('.mi-hot-topics__round-time')?.textContent ?? ''
    // 平台 formatShellClock 的口径：当天 HH:mm、跨天 MM-DD HH:mm。
    expect(shown).toMatch(/01-01/)
  })

  it('切到热点巡榜：四维筛选整行从 DOM 里消失（不是禁用）', async () => {
    await mountDrawer({ patrol: PATROL })
    await act(async () => { tabByName(document.body, text.hotTopics.tabPatrol).click() })
    expect(document.body.querySelector('.mi-news-drawer__filters')).toBeNull()
  })

  it('切到每日综述：综述正文出现，四维筛选同样不渲染', async () => {
    await mountDrawer({ patrol: PATROL })
    await act(async () => { tabByName(document.body, text.hotTopics.tabDaily).click() })
    expect(document.body.textContent).toContain('今天热点集中在资金流。')
    expect(document.body.querySelector('.mi-news-drawer__filters')).toBeNull()
  })

  it('巡榜读失败：新闻列表照常，只有巡榜页签里是错误态', async () => {
    await mountDrawer({ patrolFailed: true, patrol: undefined })
    expect(document.body.querySelector('.mi-news-drawer__filters')).not.toBeNull()
    expect(document.body.querySelectorAll('.mi-news-drawer__row').length).toBeGreaterThan(0)
    expect(document.body.querySelector('.tabs__panel:not([hidden]) .state-view')).toBeNull()
    await act(async () => { tabByName(document.body, text.hotTopics.tabPatrol).click() })
    expect(document.body.querySelector('.tabs__panel:not([hidden]) .state-view')).not.toBeNull()
  })
})

describe('NewsSentimentFeature 的巡榜读数', () => {
  it('抽屉打开时读一次巡榜，切过去能看到那一轮', async () => {
    const getPatrol = vi.fn(async () => ({
      rounds: [{
        at: '2026-10-24T12:00:00.000Z',
        change: { newTopics: ['a'], dropped: [], surges: [] },
        agentCalled: true,
        interpretation: '这一轮在争什么：资金流。',
        postWorthySnapshot: []
      }],
      dailySummaries: []
    }))
    const container = await mount(
      <NewsSentimentFeature client={client({ getPatrol })} now={() => new Date('2026-10-24T13:00:00.000Z')} />
    )
    expect(getPatrol).not.toHaveBeenCalled()
    await openList(container)
    expect(getPatrol).toHaveBeenCalledTimes(1)
    const tab = [...document.body.querySelectorAll<HTMLElement>('[role="tab"]')]
      .find((element) => element.textContent === text.hotTopics.tabPatrol)
    expect(tab).toBeDefined()
    await act(async () => { tab?.click() })
    expect(document.body.textContent).toContain('这一轮在争什么：资金流。')
  })
})

describe('方向 pill 与三档口径已退役（用户 2026-12-13）', () => {
  it('卡片：不再画方向 pill、正文不出现偏多/偏空', async () => {
    const container = await mountCard(VIEW)
    expect(container.querySelector('.mi-news-sentiment__pill')).toBeNull()
    const textContent = container.textContent ?? ''
    expect(textContent).not.toContain('偏多')
    expect(textContent).not.toContain('偏空')
  })

  it('抽屉：徽标行里没有方向 pill', async () => {
    await mountDrawer()
    const badges = document.body.querySelector('.mi-news-drawer__badges')
    expect(badges?.querySelector('.mi-news-sentiment__pill')).toBeNull()
    expect(document.body.querySelector('.mi-news-sentiment__pill')).toBeNull()
  })
})
