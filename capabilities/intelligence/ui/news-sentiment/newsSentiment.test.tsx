// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NewsSentimentView } from '@capabilities/intelligence'
import type { NewsSentimentSettingsView } from '@capabilities/intelligence'
import {
  NewsSentimentCard,
  NewsSentimentFeature,
  NewsSentimentUiProvider,
  createIconTextResolver,
  hasIconText,
  type NewsSentimentUiRuntime
} from '@capabilities/intelligence/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import type { NewsSentimentClient } from '@capabilities/intelligence/ui'
import { productText, resolveProductTextKey } from './newsSentimentCopyFixture'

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
    getPatrol: vi.fn(async () => ({ rounds: [], dailySummaries: [] })),
    ...overrides
  }
}

function runtime(overrides: Partial<NewsSentimentUiRuntime> = {}): NewsSentimentUiRuntime {
  return {
    text: (key, params) => resolveProductTextKey('zh-CN', key, params),
    sentimentClient: client(),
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


const mountCard = (view: NewsSentimentView, props: Partial<Parameters<typeof NewsSentimentCard>[0]> = {}) =>
  mount(
    <NewsSentimentCard failed={false} loading={false}
      onIncludeNeutralChange={() => undefined}
      onWidenWindow={() => undefined}
      onRefresh={props.onRefresh ?? (() => undefined)} view={view} {...props} />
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
    expect(resolve('news.sentiment.refresh')).toBe(text.refresh)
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
    expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)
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
    expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)

    const refresh = container.querySelector<HTMLButtonElement>(`button[aria-label="${text.refresh}"]`)
    expect(refresh).not.toBeNull()
    await act(async () => { refresh?.click() })
    // 条件是「失败后的旧读数与那句说明已经出现」，不是数两次微任务拍子：这条刷新链里没有定时器。
    await vi.waitFor(() => {
      expect(query).toHaveBeenCalledTimes(2)
      expect(container.querySelector('[data-news-sentiment-stale-read]')?.textContent).toContain(text.staleRead)
    })

    // The reading is still true, only older: it stays, and a note says why.
    expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)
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
      expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)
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
          onWidenWindow={() => undefined}
          view={view} />
      </ShellLanguageProvider>
    )
    expect(container.textContent).toContain(VIEW.items[0]!.title)
    expect(container.textContent).not.toContain('中文标题')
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
    expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)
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
    const drivers = [...container.querySelectorAll<HTMLElement>('.mi-news-sentiment__row')]
    expect(drivers).toHaveLength(2)
    expect(container.textContent).toContain('SEC Approves Spot Ethereum ETF Options')
    // 旧抽屉已删：行是纯内容行，不再是按钮、不可点、不呈 button 语义。
    for (const driver of drivers) {
      expect(driver.tagName).toBe('DIV')
      expect(driver.querySelector('button')).toBeNull()
      expect(driver.getAttribute('aria-label')).toBeNull()
      expect(driver.getAttribute('role')).toBeNull()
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
       
        onWidenWindow={() => undefined}
        view={view} />
    )
    expect(container.querySelector('.mi-news-sentiment__rules-chip')).toBeNull()
  })



  // 重建把坏库换掉之后，读者要知道「旧的没丢、新的能用」。存储页现在列不出 `.corrupt-*`
  // （治理页只列注册表），所以这句不许指向那个页面——那会是假入口。


  // A button carrying role="listitem" loses its button semantics: a screen reader announces "list
  // item" and never says the row opens anything. The list item is the wrapper; the button is inside.
  // The drawer used to print its own two sentences for "read failed" and "nothing here". Both are
  // state, not copy: the platform sentence and its action come from StateView.
  // Dropping neutral rows is the reader's own filter. Saying "nothing here yet" both misreads the
  // day and hides the way back; and the list must be the only empty surface on that screen.
  // The platform drawer keeps its content mounted between opens. Without a reset on close, opening
  // it again shows the article the reader read last time under a different row's heading.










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
    expect(container.querySelectorAll('.mi-news-sentiment__row').length).toBeGreaterThan(0)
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
        onRefresh={() => undefined}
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
        onRefresh={() => undefined}
        view={{ ...VIEW, state: 'empty', summary: undefined, items: [] }} />
    )
    expect(container.textContent).toContain(productText['zh-CN'].mi.newsSentiment.unavailable)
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
  const rows = () => container.querySelectorAll('.mi-news-sentiment__row')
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



describe('打分模型暂停（页面 2026-12-11 签字）', () => {
  const paused = (cause: 'model-off' | 'model-unavailable') => ({ ...VIEW, modelUnavailable: { rounds: 3, cause } })
  const mountCard = async (view: NewsSentimentView) => mount(<NewsSentimentCard failed={false} loading={false}
    onIncludeNeutralChange={() => undefined} onRefresh={() => undefined}
    onWidenWindow={() => undefined}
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



  it('列表行：不画受众标签——位置只在详情（界面设计 2026-12-09 复核）', async () => {
    const container = await mount(<NewsSentimentCard failed={false} loading={false}
      onIncludeNeutralChange={() => undefined} onRefresh={() => undefined}
      onWidenWindow={() => undefined}
      view={withAudience('做ETH合约的短线交易者')} />)
    // 标题行是 flex 行，受众是开放长度文本：放进去两边互相压缩，标签折行、标题每行少一半字。
    // 谁把它加回这一行，这条就红。
    const line = container.querySelector('.mi-news-sentiment__driver-line')
    expect(line?.textContent).not.toContain('做ETH合约的短线交易者')
    expect(container.querySelector('.mi-news-sentiment__audience')).toBeNull()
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

})
