// @vitest-environment happy-dom
/**
 * 复核修改的定向判据：隐藏页签暂停、忙态热点状态、情报条离场节点复用、
 * SVG 几何/抽屉头形态、热点空串解读回退巡榜。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { bazaarFixtureSnapshot } from './bazaarFixtureData'
import { createBazaarFixtureClients } from './bazaar.fixtures'
import { BazaarPage, BazaarScreen } from './BazaarScreen'
import { BazaarPageEntry } from './BazaarPageEntry'
import { BazaarTopBar } from './BazaarTopBar'
import { BazaarSurface } from './BazaarSurface'
import { DeputyTerminal } from './DeputyTerminal'
import { DetailPanel } from './DetailPanel'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'
import { bazaarHotTopicKey } from './bazaarModel'

type TestWindow = Readonly<{ matchMedia: (query: string) => MediaQueryList }>
const testWindow = globalThis as unknown as TestWindow
const originalMatchMedia = testWindow.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubMatchMedia(matches: boolean): void {
  ;(globalThis as unknown as { matchMedia: (query: string) => MediaQueryList }).matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof testWindow.matchMedia
}

let host: HTMLDivElement | null = null
let root: Root | null = null
const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('zh-CN', key, params)
const resolveEn = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveBazaarKeyText('en-US', key, params)
const timeUtc = makeBazaarTime('UTC', 'zh-CN')

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function renderElement(element: ReturnType<typeof createElement>): Promise<HTMLDivElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  await flush()
  return host
}

function pageElement(options: Parameters<typeof createBazaarFixtureClients>[0] = {}): ReturnType<typeof createElement> {
  const { client, boardClient, squadClient } = createBazaarFixtureClients(options)
  return createElement(BazaarPage, {
    client, boardClient, squadClient, resolveText: resolveZh, time: timeUtc
  })
}

function fakeCanvasContext(): CanvasRenderingContext2D {
  return {
    setTransform: () => undefined,
    clearRect: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
    strokeStyle: '',
    fillStyle: ''
  } as unknown as CanvasRenderingContext2D
}

beforeEach(() => {
  vi.useFakeTimers()
  stubMatchMedia(false)
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
})

afterEach(() => {
  if (root !== null) {
    act(() => { root?.unmount() })
    root = null
  }
  host?.remove()
  host = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  ;(globalThis as unknown as { matchMedia: typeof originalMatchMedia }).matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('申猴 · 情报黑市复核修改', () => {
  it('隐藏页签（usePageActive=false）时粒子网/轮播全停；切回活动页签恢复', async () => {
    const raf = vi.fn((_cb: FrameRequestCallback) => 1)
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
    HTMLCanvasElement.prototype.getContext = (() => fakeCanvasContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext

    const fixture = createBazaarFixtureClients()
    const screen = (active: boolean): ReturnType<typeof createElement> => createElement(PageActivationProvider, {
      active,
      children: createElement(BazaarScreen, {
        client: fixture.client,
        boardClient: fixture.boardClient,
        bloggerClient: fixture.bloggerClient,
        squadClient: fixture.squadClient,
        resolveText: resolveZh, time: timeUtc, includeTopBar: true
      })
    })
    const el = await renderElement(screen(false))
    expect(el.querySelector('.slip.front')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    expect(raf).not.toHaveBeenCalled()
    expect(el.querySelectorAll('.dep .term .caret')).toHaveLength(0)
    expect(el.querySelectorAll('.top .pill')).toHaveLength(0)

    act(() => { vi.advanceTimersByTime(7000) })
    expect(el.querySelector('.slip.front')).toBeNull()
    expect(raf).not.toHaveBeenCalled()

    act(() => {
      root?.render(screen(true))
    })
    await flush()
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarFixtureSnapshot.news[0]!.title)
    expect(raf).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('热点状态语按归属青尾 + 状态未知（无真实任务状态不写正在盯榜），流转线只留青尾 盯榜', async () => {
    const el = await renderElement(pageElement())
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    const status = el.querySelector('.monkey-status span:last-child')?.textContent ?? ''
    const tag = bazaarFixtureSnapshot.hotTopics[0]!.tag
    expect(status).toBe(`状态未知：${tag}`)
    expect(status).not.toContain('正在')
    expect(status).not.toContain('申猴盯热点')
    expect(el.querySelector('.monkey-status .who-mini')?.textContent).toBe('青尾')
    expect(el.querySelector('.slip.front .scan')?.textContent).toBe('青尾 · 状态未知')
    expect(el.querySelector('.flow-label')?.textContent).toBe('青尾 盯榜')
  })

  it('忙态连推 6×3400ms：热点切到未判读新闻不崩溃，卡片无终端区', async () => {
    const el = await renderElement(pageElement())
    for (let step = 0; step < 5; step += 1) {
      act(() => { vi.advanceTimersByTime(3400) })
    }
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    act(() => { vi.advanceTimersByTime(2300) })
    expect(el.querySelectorAll('.dep .term')).toHaveLength(0)
    act(() => { vi.advanceTimersByTime(1100) })
    const sortedNews = [...bazaarFixtureSnapshot.news].sort((left, right) =>
      left.publishedAt < right.publishedAt ? 1 : left.publishedAt > right.publishedAt ? -1 : 0)
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(sortedNews[3]?.title)
    expect(el.querySelectorAll('.dep .term')).toHaveLength(0)
  })

  it('情报条离场过渡复用旧 front 节点/key（同一 DOM 节点从 front 换成 out），650ms 后移除', async () => {
    const el = await renderElement(pageElement())
    const oldFront = el.querySelector('.slip.front')
    expect(oldFront).not.toBeNull()
    act(() => { vi.advanceTimersByTime(3400) })
    const out = el.querySelector('.slip.out')
    expect(out).toBe(oldFront)
    expect(out?.classList.contains('front')).toBe(false)
    expect(out?.classList.contains('hot')).toBe(false)
    const newFront = el.querySelector('.slip.front')
    expect(newFront).not.toBeNull()
    expect(newFront).not.toBe(oldFront)
    expect(newFront?.classList.contains('hot')).toBe(true)
    act(() => { vi.advanceTimersByTime(650) })
    expect(el.querySelector('.slip.out')).toBeNull()
    expect(el.querySelector('.slip.front')).toBe(newFront)
  })

  it('单条情报条（deckItems.length===1）离场/进场 key 唯一（transition id），两节点并存', async () => {
    const single = {
      ...bazaarFixtureSnapshot,
      hotTopics: [],
      news: [bazaarFixtureSnapshot.news[0]!]
    }
    const at = '2026-12-22T14:30:16.000Z'
    const fixture = createBazaarFixtureClients({
      snapshot: single,
      // 只要一条舆情 + 无热点即可得到 deckItems.length===1；博主帖空态不进 deck。
      bloggerFeed: { state: 'empty', asOf: at, generatedAt: at, cause: 'no-posts' }
    })
    const el = await renderElement(createElement(BazaarPage, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
      squadClient: fixture.squadClient,
      resolveText: resolveZh, time: timeUtc, topBarAs: 'div'
    }))
    const oldFront = el.querySelector('.slip.front')
    act(() => { vi.advanceTimersByTime(3400) })
    const out = el.querySelector('.slip.out')
    const newFront = el.querySelector('.slip.front')
    expect(out).not.toBeNull()
    expect(newFront).not.toBeNull()
    expect(out).toBe(oldFront)
    expect(newFront).not.toBe(out)
    expect(newFront?.textContent).toContain(single.news[0]!.title)
  })

  it('班组卡：无终端节点/假进度条/定时器，显示自己的名字、岗位、状态、任务名与头像', async () => {
    const el = await renderElement(createElement(DeputyTerminal, {
      tone: 'mo', name: '墨尾', role: '提炼', status: 'running', statusText: '运行中', taskTitle: '当前标题',
      animate: false, reducedMotion: true, slot: 1
    }))
    expect(el.querySelectorAll('.dep')).toHaveLength(1)
    expect(el.querySelector('.dep')?.className).toContain('tone-mo')
    expect(el.querySelector('.dep')?.className).toContain('is-running')
    expect(el.querySelector('.term')).toBeNull()
    expect(el.querySelector('.caret')).toBeNull()
    expect(el.querySelector('.badge')).not.toBeNull()
    expect(el.querySelector('.who .n')?.textContent).toContain('墨尾')
    expect(el.querySelector('.who .r')?.textContent).toBe('提炼')
    expect(el.querySelector('.st')?.textContent).toBe('运行中')
    expect(el.querySelector('.st .dot')).not.toBeNull()
    expect(el.querySelector('.dep-title')?.textContent).toBe('当前标题')
    expect(el.querySelector('.meter')).toBeNull()
    expect(el.querySelectorAll('button, [tabindex], [aria-live]')).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('热点自身解读为空（空串或 null）时不回退巡榜整榜文本，显示暂无解读', async () => {
    const snapshot = {
      ...bazaarFixtureSnapshot,
      hotTopics: bazaarFixtureSnapshot.hotTopics.map((hot, index) => index === 0 ? { ...hot, interpretation: '' } : hot),
      patrol: [{ ...bazaarFixtureSnapshot.patrol[0]!, interpretation: '巡榜兜底解读' }]
    }
    const base = {
      selection: { kind: 'hot' as const, rank: 1, hotKey: bazaarHotTopicKey(snapshot.hotTopics[0]!) },
      hotTopics: snapshot.hotTopics,
      hotCapturedAt: snapshot.meta.hotCapturedAt,
      newsDetail: { state: 'idle' as const, item: undefined, message: null },
      hasSelectable: true,
      listsLoading: false,
      nothingReadable: false,
      onRetryPatrol: () => undefined,
      onRetryNewsDetail: () => undefined,
      patrolFailureReason: null,
      detailFailureReason: null,
      resolveText: resolveZh,
      time: timeUtc
    }
    const el = await renderElement(createElement(DetailPanel, {
      ...base,
      patrol: { state: 'available', rounds: [{ ...snapshot.patrol[0]!, interpretation: '巡榜兜底解读' }], message: null }
    }))
    expect(el.textContent).not.toContain('巡榜兜底解读')
    expect(el.querySelector('.detail-body pre')?.textContent).toBe('（本条暂无解读）')
    act(() => {
      root?.render(createElement(DetailPanel, {
        ...base,
        hotTopics: bazaarFixtureSnapshot.hotTopics.map((hot, index) => index === 0 ? { ...hot, interpretation: null } : hot),
        patrol: { state: 'available', rounds: [{ ...snapshot.patrol[0]!, interpretation: '' }], message: null }
      }))
    })
    expect(el.textContent).not.toContain('巡榜兜底解读')
    expect(el.querySelector('.detail-body pre')?.textContent).toBe('（本条暂无解读）')
  })

  it('热点详情的解读不显示首行「话题 · URL」身份行；只有身份行时显示暂无解读', async () => {
    const identity = '#美国401(k)新规出炉，加密投资基金能否受益？ · https://www.binance.com/zh-CN/square/hashtag/abc'
    const body = '争的是“……”。\n它排第 5、讨论 580。\n\n讨论数掉到 440 以下就凉了。'
    const base = {
      selection: { kind: 'hot' as const, rank: 1, hotKey: bazaarHotTopicKey(bazaarFixtureSnapshot.hotTopics[0]!) },
      hotCapturedAt: null,
      newsDetail: { state: 'idle' as const, item: undefined, message: null },
      hasSelectable: true,
      listsLoading: false,
      nothingReadable: false,
      onRetryPatrol: () => undefined,
      onRetryNewsDetail: () => undefined,
      patrolFailureReason: null,
      detailFailureReason: null,
      resolveText: resolveZh,
      time: timeUtc,
      patrol: { state: 'available' as const, rounds: [], message: null }
    }
    const hotOf = (interpretation: string | null) => [
      { ...bazaarFixtureSnapshot.hotTopics[0]!, interpretation }
    ]

    const el = await renderElement(createElement(DetailPanel, { ...base, hotTopics: hotOf(`${identity}\n\n${body}`) }))
    expect(el.querySelector('.detail-body pre')?.textContent).toBe(body)
    expect(el.querySelector('.detail-body pre')?.textContent).not.toContain('https://www.binance.com')
    expect(el.querySelector('.detail-body')?.textContent).toContain('打开话题页')

    act(() => { root?.render(createElement(DetailPanel, { ...base, hotTopics: hotOf(body) })) })
    await flush()
    expect(el.querySelector('.detail-body pre')?.textContent).toBe(body)

    act(() => { root?.render(createElement(DetailPanel, { ...base, hotTopics: hotOf(identity) })) })
    await flush()
    expect(el.querySelector('.detail-body pre')?.textContent).toBe('（本条暂无解读）')
  })

  it('选中的热点被上游过滤后：详情沿用 detail.empty，不新增状态、不自动改选', async () => {
    const el = await renderElement(createElement(DetailPanel, {
      selection: { kind: 'hot', rank: 1, hotKey: 'missing-hot-topic' },
      hotTopics: [],
      hotCapturedAt: null,
      patrol: { state: 'available' as const, rounds: [], message: null },
      newsDetail: { state: 'idle' as const, item: undefined, message: null },
      hasSelectable: true,
      listsLoading: false,
      nothingReadable: false,
      onRetryPatrol: () => undefined,
      onRetryNewsDetail: () => undefined,
      patrolFailureReason: null,
      detailFailureReason: null,
      resolveText: resolveZh,
      time: timeUtc
    }))
    expect(el.querySelector('.detail-empty')?.textContent).toBe('点选热点、舆情或博主帖，查看详情')
  })

  it('BazaarPageEntry 零 prop 走同一 BazaarScreen（页面形态）；TopBar 支持 as="div" 避免嵌套 header', async () => {
    const fixture = createBazaarFixtureClients()
    const el = await renderElement(createElement(BazaarPageEntry, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient,
      squadClient: fixture.squadClient
    }))
    expect(el.querySelector('.mi-bazaar.mi-bazaar-page')).not.toBeNull()
    expect(el.querySelector('.top')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.top .pill')).toBeNull()
    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
    expect(el.querySelector('.mi-bazaar-page')?.getAttribute('data-task')).toBeNull()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
    const bar = await renderElement(createElement(BazaarTopBar, {
      resolveText: resolveZh, as: 'div'
    }))
    expect(bar.querySelector('header')).toBeNull()
    expect(bar.querySelector('div.top')).not.toBeNull()
  })

  it('抽屉平台标题行/关闭键走 bz 暗色 token；抽屉品牌标题降为非 heading，页面保留 h1；两入口 top 用 div', async () => {
    const fixture = createBazaarFixtureClients()
    const surface = await renderElement(createElement(BazaarSurface, {
      onClose: () => undefined, client: fixture.client, boardClient: fixture.boardClient,
      bloggerClient: fixture.bloggerClient, squadClient: fixture.squadClient
    }))
    expect(surface.querySelector('.mi-bazaar--surface')?.getAttribute('data-task')).toBeNull()
    expect(surface.querySelector('.side-drawer__body .top .pill')).toBeNull()
    expect(surface.querySelector('.side-drawer__header h2')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(surface.querySelector('.side-drawer__body .brand h1')).toBeNull()
    expect(surface.querySelector('.side-drawer__body .brand .brand-title')?.tagName).toBe('DIV')
    expect(surface.querySelector('.side-drawer__body .top')?.tagName).toBe('DIV')
    act(() => { root?.unmount() })
    root = null
    const page = await renderElement(createElement(BazaarPageEntry, {
      client: fixture.client, boardClient: fixture.boardClient, bloggerClient: fixture.bloggerClient
    }))
    expect(page.querySelector('.brand .brand-title')?.tagName).toBe('H1')
    expect(page.querySelector('.top')?.tagName).toBe('DIV')
  })

  it('深读枚举 yes/no/unanswered 映射成读者词（中英对应），不把枚举原码上屏', async () => {
    const target = bazaarFixtureSnapshot.news.find((item) => item.analyzed)!
    const renderDetail = async (value: string | null, resolve: typeof resolveZh): Promise<string> => {
      act(() => {
        root?.render(createElement(DetailPanel, {
          selection: { kind: 'news', id: target.id },
          hotTopics: [],
          hotCapturedAt: null,
          patrol: { state: 'available', rounds: [], message: null },
          newsDetail: { state: 'available', item: { ...target, deepRead: value }, message: null },
          hasSelectable: true,
          listsLoading: false,
          nothingReadable: false,
          onRetryPatrol: () => undefined,
          onRetryNewsDetail: () => undefined,
          patrolFailureReason: null,
          detailFailureReason: null,
          resolveText: resolve,
          time: timeUtc
        }))
      })
      await flush()
      return host?.textContent ?? ''
    }
    await renderElement(createElement('div'))
    const yesEn = await renderDetail('yes', resolveEn)
    expect(yesEn).toContain('Deep read Yes')
    expect(yesEn).not.toContain('Deep read yes')
    const noZh = await renderDetail('no', resolveZh)
    expect(noZh).toContain('深读 否')
    expect(noZh).not.toContain('深读 no')
    const unansweredEn = await renderDetail('unanswered', resolveEn)
    expect(unansweredEn).toContain('Deep read Not answered')
    const unknownEn = await renderDetail('maybe', resolveEn)
    expect(unknownEn).not.toContain('Deep read')
    const missing = await renderDetail(null, resolveEn)
    expect(missing).not.toContain('Deep read')
  })
})
