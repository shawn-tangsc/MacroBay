// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { bazaarFixtureSnapshot } from './bazaarFixtureData'
import { createBazaarFixtureClients } from './bazaar.fixtures'
import type { NewsSentimentAutoAnalysisView } from '../../news-sentiment/newsSentimentAutoAnalysis'
import type { BloggerFeedView, BloggerPostView } from '../../contracts/bloggerPosts'
import { resolveStateViewText } from '@platform/ui/components/state'
import { BazaarPage, BazaarScreen } from './BazaarScreen'
import { BazaarSurface } from './BazaarSurface'
import { BazaarTopBar } from './BazaarTopBar'
import { DeputyBadge } from './DeputyBadge'
import { NewsDetail } from './NewsDetail'
import { NewsFlowPanel } from './NewsFlowPanel'
import { applyBazaarTraitPose, bazaarEyePose, bazaarTraitPose } from './bazaarTraitMotion'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'
import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

type TestWindow = {
  matchMedia: (query: string) => MediaQueryList
  dispatchEvent: (event: Event) => boolean
}
const testWindow = globalThis as unknown as TestWindow
const originalMatchMedia = testWindow.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubReducedMotion(matches: boolean): void {
  testWindow.matchMedia = ((query: string) => ({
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

async function renderPage(options: Parameters<typeof createBazaarFixtureClients>[0] = {}): Promise<HTMLDivElement> {
  const { client, boardClient, bloggerClient, squadClient, sourceHealthClient } = createBazaarFixtureClients(options)
  return renderElement(createElement(BazaarPage, {
    client, boardClient, bloggerClient, squadClient, sourceHealthClient,
    resolveText: resolveZh,
    time: timeUtc
  }))
}

async function click(el: Element | null | undefined): Promise<void> {
  expect(el ?? null).not.toBeNull()
  act(() => { (el as HTMLElement).click() })
  await flush()
}

const BLOGGER_AT = '2026-12-22T14:30:16.000Z'
function bloggerFeedView(items: readonly BloggerPostView[]): BloggerFeedView {
  return { state: 'available', asOf: BLOGGER_AT, generatedAt: BLOGGER_AT, items }
}
function bloggerPost(overrides: Partial<BloggerPostView> & Pick<BloggerPostView, 'id'>): BloggerPostView {
  return {
    handle: 'market_analyst',
    postedAt: '2026-12-22T12:00:00.000Z',
    url: `https://x.com/market_analyst/status/${overrides.id}`,
    text: '一条短帖。',
    textState: 'available',
    ...overrides
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  stubReducedMotion(false)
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
  testWindow.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('申猴 · 情报黑市 v2 静态还原', () => {
  it('默认按原稿 v1 就播忙碌动效：顶栏 BUSY、状态语、情报条 3.4s 轮播，且保留已定内容', async () => {
    const el = await renderPage()
    // 夹具没有 autoAnalysis：没有任何真实 running，顶栏不渲染药丸。
    expect(el.querySelectorAll('.top .pill')).toHaveLength(0)
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('BUSY')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('正在分析')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('真实抓取')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('自动交给申猴')
    expect(el.querySelector('.brand h1')?.textContent).toContain('申猴 · 情报黑市')
    expect(el.querySelector('.brand .sub')?.textContent).toBe('观潮 / MacroBay · 9 个新闻源 · 热点另榜')

    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
    expect(el.querySelector('.hot-card .rank')?.textContent).toBe('#1')
    const hotMeta = el.querySelector('.hot-panel .meta')?.textContent ?? ''
    expect(hotMeta).toBe('抓取 2026-12-10 14:13 · 10 条 · 榜单已过期')
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
    expect(el.querySelector('.news-panel .meta')?.textContent).toBe('60 条 · 最新 12-22 13:42')

    // 默认选中最新一条舆情；再点开有判读素材的一条看两卡。
    const initial = bazaarFixtureSnapshot.news[0]!
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(initial.title)
    expect(el.querySelector('.detail-body')?.textContent).toContain('评分状态：仅完成收录，尚未评分。页面不补分数。')
    const analyzed = bazaarFixtureSnapshot.news.find((item) => item.analyzed)!
    await click([...el.querySelectorAll<HTMLButtonElement>('.news-item')].find((button) => button.dataset.id === analyzed.id))
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(analyzed.title)
    const detail = el.querySelector('.detail-body')?.textContent ?? ''
    expect(detail).toContain('解读 · 事实')
    expect(detail).toContain('解读 · 市场影响')
    expect(detail).toContain('正文摘录（库内原文前 420 字，全文 4948 字）')
    const titleLink = el.querySelector('.detail-body h3 a')
    expect(titleLink?.getAttribute('href')).toBe(analyzed.url)
    expect(titleLink?.getAttribute('target')).toBe('_blank')
    expect(titleLink?.getAttribute('rel')).toBe('noreferrer')
    expect(detail).not.toContain('原链接')
    expect(detail).toContain('为什么值得分析')
    const evidence = el.querySelector('.analysis-card--evidence')
    expect(evidence?.textContent).toContain('为什么值得分析')
    expect(evidence?.textContent).toContain('量级')
    expect(evidence?.textContent).toContain('4/10')
    expect(evidence?.textContent).toContain('系统节点')
    expect(evidence?.textContent).toContain('市场敏感度')
    expect(evidence?.textContent).not.toContain('谁最关心')
    const stats = [...el.querySelectorAll('.analysis-card--evidence .mag-stat')]
    expect(stats.map((node) => node.textContent)).toEqual(['量级4/10', '系统节点是', '市场敏感度低'])
    expect(stats.map((node) => node.querySelector('.mag-k')?.textContent)).toEqual(['量级', '系统节点', '市场敏感度'])
    expect(stats.map((node) => node.querySelector('.mag-v')?.textContent)).toEqual(['4/10', '是', '低'])
    expect(detail).toContain('清单总分 15 = 4×1 + 2×1 + 2×0 + 2×0 + 3×3')
    const judgement = el.querySelector('.analysis-card--judgement')
    expect(judgement?.textContent).toContain('谁最关心')
    expect(judgement?.textContent).toContain('经济影响')
    expect(judgement?.textContent).toContain('什么情况下这个看法会变')
    expect(judgement?.textContent).toContain('要不要转深评')
    expect(judgement?.textContent).not.toContain('为什么值得分析')
    expect([...el.querySelectorAll('.analysis-card--judgement .section')].map((node) => node.querySelector('h4')?.textContent))
      .toEqual(['谁最关心', '经济影响', '什么情况下这个看法会变', '要不要转深评'])
    expect(el.querySelector('.analysis-cards .analysis-grid')).not.toBeNull()
    expect(detail).not.toContain('班组流水线')
    expect(detail).not.toContain('极性')
    expect(detail).not.toContain('强度')

    // 没有真实 autoAnalysis：状态未知、不假判读；作者未知不画 who-mini、不挂申猴；班组 4 卡空闲；情报条仍 3.4s 轮播。
    const status = el.querySelector('.monkey-status')
    expect(status?.getAttribute('data-state')).toBe('unknown')
    expect(status?.getAttribute('data-owner')).toBeNull()
    expect(status?.querySelector('.who-mini')).toBeNull()
    expect(status?.querySelector('span:last-child')?.textContent).toBe(`状态未知：${bazaarFixtureSnapshot.news[0]!.title}`)
    expect(el.querySelector('.slip.front .scan')?.textContent).toBe('状态未知')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    expect(el.querySelectorAll('.dep.is-idle')).toHaveLength(4)
    expect(el.querySelectorAll('.dep .st i')).toHaveLength(0)
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBeNull()
    const frontNews = el.querySelector('.slip.front .st')?.textContent
    expect(frontNews).toBe(bazaarFixtureSnapshot.news[0]!.title)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    // 热点归青尾、无真实任务状态读口 → 状态未知；流转线只显示「青尾 盯榜」。
    const hotTag = bazaarFixtureSnapshot.hotTopics[0]!.tag
    expect(el.querySelector('.slip.front .scan')?.textContent).toBe('青尾 · 状态未知')
    const hotStatus = el.querySelector('.monkey-status')
    expect(hotStatus?.getAttribute('data-state')).toBe('unknown')
    expect(hotStatus?.getAttribute('data-owner')).toBe('qing')
    expect(hotStatus?.querySelector('.who-mini')?.textContent).toBe('青尾')
    expect(hotStatus?.querySelector('span:last-child')?.textContent).toBe(`状态未知：${hotTag}`)
    expect(el.querySelector('.flow-label')?.textContent).toBe('青尾 盯榜')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    // 副手卡不再有终端文字区，也没有打字机定时器。
    expect(el.querySelectorAll('.dep .term')).toHaveLength(0)
  })

  it('副手无真实任务时按读口空闲：没有「正在取数/正在提炼」、无脉冲点、无进度填充', async () => {
    const el = await renderPage()
    expect(el.textContent).not.toContain('正在取数')
    expect(el.textContent).not.toContain('正在提炼')
    expect(el.textContent).not.toContain('暂无进行中的任务')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    expect(el.querySelectorAll('.dep.is-idle')).toHaveLength(4)
    expect(el.querySelectorAll('.dep.is-idle .st i')).toHaveLength(0)
    expect(el.querySelectorAll('.dep .meter')).toHaveLength(0)
    expect(el.querySelectorAll('.slip .prog').length).toBeGreaterThan(0)
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBeNull()
  })

  it('新闻舞台状态按真实 autoAnalysis：只有 pending+running 显示正在分析，顶栏药丸同步亮', async () => {
    const running: NewsSentimentAutoAnalysisView = {
      state: 'pending', runStatus: 'running',
      authorAgentId: 'zodiac-monkey-news-a',
      authorName: { 'zh-CN': '白尾', 'en-US': 'Baiwei' }
    }
    const el = await renderPage({
      snapshot: {
        ...bazaarFixtureSnapshot,
        news: bazaarFixtureSnapshot.news.map((item, index) => index === 0 ? { ...item, autoAnalysis: running } : item)
      }
    })
    const status = el.querySelector('.monkey-status')
    expect(status?.getAttribute('data-state')).toBe('running')
    expect(status?.getAttribute('data-owner')).toBe('mo')
    expect(status?.querySelector('.who-mini')?.textContent).toBe('白尾')
    expect(status?.querySelector('span:last-child')?.textContent).toBe(`正在分析：${bazaarFixtureSnapshot.news[0]!.title}`)
    expect(el.querySelector('.slip.front .scan')?.textContent).toBe('白尾 · 正在分析')
    expect(el.querySelector('.slip.front .scan')?.className).toContain('tone-running')
    expect(el.querySelector('.top .pill')?.textContent).toBe('白尾 · 正在分析')
    expect(el.querySelector('.top .pill')?.className).toContain('live')
    // 班组卡不跟着轮播变「正在」；舆情流转线仍三步静态。
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    expect(el.querySelector('.flow-label')?.textContent).toBe('青尾 取数→墨尾 提炼→申猴 终审')
  })

  it('新闻其它 autoAnalysis 状态不出「正在」：五态按真实值、未触发原因进 title/aria、缺席显示状态未知', async () => {
    const cases: readonly { auto: NewsSentimentAutoAnalysisView | undefined; tone: string; label: string }[] = [
      { auto: { state: 'published' }, tone: 'published', label: '已分析' },
      { auto: { state: 'pending', runStatus: 'queued' }, tone: 'queued', label: '已排上队' },
      { auto: { state: 'pending' }, tone: 'queued', label: '已排上队' },
      { auto: { state: 'not-triggered', reasonCode: 'sentiment-stale' }, tone: 'not-triggered', label: '未触发' },
      { auto: { state: 'no-record' }, tone: 'no-record', label: '没有触发记录' },
      { auto: undefined, tone: 'unknown', label: '状态未知' }
    ]
    for (const { auto, tone, label } of cases) {
      const snapshot = {
        ...bazaarFixtureSnapshot,
        news: bazaarFixtureSnapshot.news.map((item, index) => index === 0 && auto !== undefined
          ? { ...item, autoAnalysis: auto }
          : item)
      }
      const el = await renderPage({ snapshot })
      const status = el.querySelector('.monkey-status')
      expect(status?.getAttribute('data-state'), label).toBe(tone)
      const statusText = status?.querySelector('span:last-child')
      expect(statusText?.textContent, label).toBe(`${label}：${bazaarFixtureSnapshot.news[0]!.title}`)
      expect(statusText?.textContent).not.toContain('正在')
      expect(el.querySelector('.slip.front .scan')?.textContent).toBe(label)
      expect(el.querySelectorAll('.top .pill')).toHaveLength(0)
      if (tone === 'not-triggered') {
        expect(statusText?.getAttribute('title')).toBe('未触发：发布已超过 3 小时')
        expect(statusText?.getAttribute('aria-label')).toBe('分析状态：未触发，发布已超过 3 小时')
      }
      act(() => { root?.unmount() })
      root = null
      host?.remove()
      host = null
    }
  })

  it('顶栏药丸只在真实 running 时渲染：无 running 不显示，running 显示「申猴 · 正在分析」，组件不启动计时器', async () => {
    const barHost = await renderElement(createElement(BazaarTopBar, { resolveText: resolveZh, as: 'div' }))
    expect(barHost.querySelectorAll('.pill')).toHaveLength(0)
    expect(barHost.querySelector('.pills')?.children).toHaveLength(0)
    expect(barHost.querySelector('.top')?.textContent ?? '').not.toContain('真实抓取')
    expect(barHost.querySelector('.top')?.textContent ?? '').not.toContain('自动交给申猴')
    expect(vi.getTimerCount()).toBe(0)
    act(() => { root?.render(createElement(BazaarTopBar, { resolveText: resolveZh, as: 'div', running: true })) })
    expect(barHost.querySelectorAll('.pill')).toHaveLength(1)
    // 作者未知：只显示通用状态词，不挂申猴
    expect(barHost.querySelector('.pill')?.textContent).toBe('正在分析')
    expect(barHost.querySelector('.pill')?.className).toContain('live')
    act(() => { vi.advanceTimersByTime(5000) })
    expect(barHost.querySelector('.pill')?.textContent).toBe('正在分析')
    act(() => { root?.render(createElement(BazaarTopBar, { resolveText: resolveZh, as: 'div', running: true, runningWho: '白尾' })) })
    expect(barHost.querySelector('.pill')?.textContent).toBe('白尾 · 正在分析')
  })

  it('页面形态右上角设置入口：一枚平台 IconButton（22×22/字形 14），点击调回调一次；抽屉没有齿轮', async () => {
    const onOpen = vi.fn()
    const barHost = await renderElement(createElement(BazaarTopBar, {
      resolveText: resolveZh, as: 'div', onOpenSettings: onOpen, running: true
    }))
    const pills = barHost.querySelector('.pills')!
    expect(pills.children).toHaveLength(2)
    expect(pills.children[0]?.className).toContain('pill live')
    const gear = pills.querySelector<HTMLButtonElement>('button.icon-button')
    expect(gear).not.toBeNull()
    expect(gear?.getAttribute('aria-label')).toBe('情报黑市设置')
    expect(gear?.style.width).toBe('22px')
    expect(gear?.style.height).toBe('22px')
    expect(gear?.querySelector('svg')?.getAttribute('width')).toBe('14')
    expect(gear?.querySelector('svg')?.getAttribute('height')).toBe('14')
    expect(gear?.getAttribute('data-state')).toBeNull()
    await click(gear)
    expect(onOpen).toHaveBeenCalledTimes(1)
    act(() => { root?.unmount() })
    root = null

    // 页面形态传了回调才有齿轮；殿里抽屉（BazaarSurface）永远不传、不出齿轮。
    const fixture = createBazaarFixtureClients()
    const surface = await renderElement(createElement(BazaarSurface, {
      onClose: () => undefined, client: fixture.client, boardClient: fixture.boardClient,
      bloggerClient: fixture.bloggerClient, squadClient: fixture.squadClient
    }))
    expect(surface.querySelector('.side-drawer__body .top .pills')).not.toBeNull()
    expect(surface.querySelector('.side-drawer__body .top .pills')?.children).toHaveLength(0)
    expect(surface.querySelector('.side-drawer__body .top .pills .icon-button')).toBeNull()
  })

  it('页面形态设置入口中英：aria 与 tooltip 同键同文（英文 Intelligence settings）', async () => {
    const resolveEn = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      resolveBazaarKeyText('en-US', key, params)
    const barHost = await renderElement(createElement(BazaarTopBar, {
      resolveText: resolveEn, as: 'div', onOpenSettings: () => undefined
    }))
    expect(barHost.querySelector('.brand .sub')?.textContent)
      .toBe('MacroBay · 9 news sources · hot topics on a separate board')
    expect(barHost.querySelector('button.icon-button')?.getAttribute('aria-label')).toBe('Intelligence settings')
  })

  it('热点读数三处都显示「浏览」：热点卡、详情 chip、舞台 slip 同文案；缺值不显示该 chip；不出现「讨论」', async () => {
    const el = await renderPage()
    expect(el.querySelector('.hot-card .toprow .disc')?.textContent).toBe('浏览 417')
    await click(el.querySelector('.hot-card'))
    const chips = [...el.querySelectorAll('.detail-chips .chip')].map((node) => node.textContent)
    expect(chips).toContain('浏览 417')
    expect(el.querySelector('.detail-chips')?.textContent).not.toContain('讨论')
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    expect(el.querySelector('.slip.front .sf')?.textContent).toContain('浏览 417')
    expect(el.querySelector('.slip.front .sf')?.textContent).not.toContain('讨论')
  })

  it('热点卡与详情显示「已持续 N 天」/「新」：取同一 persistedDays，缺省两处都不显示', async () => {
    const snapshot = {
      ...bazaarFixtureSnapshot,
      hotTopics: bazaarFixtureSnapshot.hotTopics.map((hot, index) =>
        index === 0 ? { ...hot, persistedDays: 3 } : index === 1 ? { ...hot, persistedDays: 0 } : hot)
    }
    const el = await renderPage({ snapshot })
    const cards = [...el.querySelectorAll<HTMLButtonElement>('.hot-card')]
    expect(cards[0]?.querySelector('.toprow .age')?.textContent).toBe('已持续 3 天')
    expect(cards[1]?.querySelector('.toprow .age')?.textContent).toBe('新')
    expect(cards[2]?.querySelector('.toprow .age')).toBeNull()
    expect([...cards[0]!.querySelector('.toprow')!.children].map((node) => node.className)).toEqual(['rank', 'disc', 'age', 'imp'])
    await click(cards[0])
    expect([...el.querySelectorAll('.detail-chips .chip')].map((node) => node.textContent)).toContain('已持续 3 天')
    await click(cards[1])
    expect([...el.querySelectorAll('.detail-chips .chip')].map((node) => node.textContent)).toContain('新')
    await click(cards[2])
    const chips = [...el.querySelectorAll('.detail-chips .chip')].map((node) => node.textContent)
    expect(chips).not.toContain('新')
    expect(chips.some((chip) => chip?.startsWith('已持续'))).toBe(false)
  })

  it('上游过滤后的热点全集全量展示：保留原榜 rank、不重编号，被过滤项不进详情与舞台', async () => {
    const filtered = bazaarFixtureSnapshot.hotTopics.filter((hot) => hot.rank !== 4)
    const el = await renderPage({ snapshot: { ...bazaarFixtureSnapshot, hotTopics: filtered } })
    const cards = [...el.querySelectorAll<HTMLButtonElement>('.hot-card')]
    expect(cards.map((card) => card.dataset.rank)).toEqual(['1', '2', '3', '5', '6', '7', '8', '9', '10'])
    expect(el.querySelector('.hot-panel .meta')?.textContent).toBe('抓取 2026-12-10 14:13 · 9 条 · 榜单已过期')
    expect(el.querySelector('.hot-card[data-rank="4"]')).toBeNull()
    expect(el.querySelector('.hot-panel')?.textContent).not.toContain('已过滤')
    expect(el.querySelector('.hot-panel')?.textContent).not.toContain('无用')
    await click(cards[3])
    expect(el.querySelector('.detail-body .kicker')?.textContent).toBe('热点追踪 · 币安广场热榜 #5')
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    expect(el.querySelector('.slip.front .sh .k')?.textContent).toBe('热点 #1')
  })

  it('过滤后不足 5 条按实有条数显示、不补占位', async () => {
    const snapshot = {
      ...bazaarFixtureSnapshot,
      hotTopics: bazaarFixtureSnapshot.hotTopics.filter((hot) => hot.rank === 1 || hot.rank === 3 || hot.rank === 10)
    }
    const el = await renderPage({ snapshot })
    const cards = [...el.querySelectorAll<HTMLButtonElement>('.hot-card')]
    expect(cards.map((card) => card.dataset.rank)).toEqual(['1', '3', '10'])
    expect(el.querySelector('.hot-panel .meta')?.textContent).toBe('抓取 2026-12-10 14:13 · 3 条 · 榜单已过期')
    expect(el.querySelector('.hot-grid')?.children).toHaveLength(3)
  })

  it('有榜但全被过滤：显示「这一轮没有市场热点」，不误用「尚未抓取热点榜」，保留 0 条 meta 与 capturedAt', async () => {
    const el = await renderPage({ snapshot: { ...bazaarFixtureSnapshot, hotTopics: [] } })
    const panel = el.querySelector('.hot-panel')!
    expect(panel.querySelector('.meta')?.textContent).toBe('抓取 2026-12-10 14:13 · 0 条 · 榜单已过期')
    expect(panel.querySelector('.hot-grid')?.textContent).toContain('这一轮没有市场热点')
    expect(panel.textContent).not.toContain('尚未抓取热点榜')
    expect(panel.textContent).not.toContain('已过滤')
    expect(panel.querySelectorAll('.hot-card')).toHaveLength(0)
  })

  it('热点缺浏览数时不显示浏览 chip（三处都不留 — 占位）', async () => {
    const snapshot = {
      ...bazaarFixtureSnapshot,
      hotTopics: bazaarFixtureSnapshot.hotTopics.map((hot, index) => index === 0 ? { ...hot, discussing: null } : hot)
    }
    const el = await renderPage({ snapshot })
    const firstCard = el.querySelector('.hot-card')!
    expect(firstCard.querySelector('.toprow .disc')).toBeNull()
    expect(firstCard.querySelector('.toprow')?.textContent).not.toContain('浏览')
    await click(el.querySelector('.hot-card'))
    expect(el.querySelector('.detail-chips')?.textContent).not.toContain('浏览')
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .sf')?.textContent).not.toContain('浏览')
  })

  it('点热点卡/舆情行换详情；窗口五档只筛列表、右栏保持原选', async () => {
    const el = await renderPage()
    const firstHot = el.querySelector('.hot-card')
    await click(firstHot)
    const hotTitle = bazaarFixtureSnapshot.hotTopics[0]!.tag
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(hotTitle)
    expect(el.querySelector('.detail-body .kicker')?.textContent).toBe('热点追踪 · 币安广场热榜 #1')
    expect(el.querySelector('.detail-body')?.textContent).toContain('解读')
    expect(el.querySelector('.detail-body a')?.getAttribute('href')).toBe(bazaarFixtureSnapshot.hotTopics[0]!.url)
    expect(el.querySelector('.detail-body a')?.getAttribute('rel')).toBe('noreferrer')
    expect(el.querySelector('.hot-card')?.getAttribute('aria-pressed')).toBe('true')

    const target = bazaarFixtureSnapshot.news.find((item) => !item.analyzed && item.bodyExcerpt !== '')!
    await click([...el.querySelectorAll<HTMLButtonElement>('.news-item')].find((button) => button.dataset.id === target.id))
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(target.title)
    expect(el.querySelector('.detail-body')?.textContent).toContain('评分状态：仅完成收录，尚未评分。页面不补分数。')
    expect(el.querySelector('.detail-body')?.textContent).not.toContain('为什么值得分析')
    expect(el.querySelector('.detail-body')?.textContent).toContain('正文摘录（库内原文前')

    const selectedTitle = el.querySelector('.detail-body h3')?.textContent
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.filters button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['最近 60 条', '1 小时', '4 小时', '24 小时', '7 天'])
    await click(el.querySelector('.filters button[data-window="1h"]'))
    expect(el.querySelectorAll('.news-item')).toHaveLength(1)
    expect(el.querySelector('.filters button[data-window="1h"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(selectedTitle)
    await click(el.querySelector('.filters button[data-window="all"]'))
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
  })

  it('v3 紧凑版：热点全量画 rank 1–10，卡面只留排名/浏览/重要性/标题，事件类与币种涨跌不上卡', async () => {
    const el = await renderPage()
    const cards = [...el.querySelectorAll<HTMLButtonElement>('.hot-card')]
    expect(cards.map((card) => card.dataset.rank)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'])
    const first = cards[0]!
    expect(first.getAttribute('title')).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    expect(first.querySelector('.toprow .rank')?.textContent).toBe('#1')
    expect(first.querySelector('.toprow .disc')?.textContent).toBe('浏览 417')
    expect(first.querySelector('.toprow .imp')?.textContent).toBe('重要性 4')
    expect(first.querySelector('.title')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    expect(first.querySelector('.kind')).toBeNull()
    expect(first.querySelector('.foot')).toBeNull()
    expect(first.textContent).not.toContain('宏观数据发布')
    expect(el.querySelector('.hot-panel .meta')?.textContent).toBe('抓取 2026-12-10 14:13 · 10 条 · 榜单已过期')
    // 超过 5 条：只给面板限高内部滚动；网格里是全部真卡，不补占位元素。
    const grid = el.querySelector('.hot-grid')
    expect(grid?.children).toHaveLength(10)
    expect(el.querySelector('.hot-panel')?.classList.contains('hot-panel--many')).toBe(true)
    expect([...el.querySelectorAll('.hot-grid > *')].every((node) => node.classList.contains('hot-card'))).toBe(true)

    // 事件类仍留在热点详情（不在卡片上重复）。
    await click(first)
    expect(el.querySelector('.detail-body')?.textContent).toContain('宏观数据发布')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
  })

  it('v3 紧凑版：新闻行时间只留 HH:MM（日期由日分组承担），60 条与元信息不变；中列三块并存', async () => {
    const el = await renderPage()
    const rows = [...el.querySelectorAll<HTMLButtonElement>('.news-item')]
    expect(rows).toHaveLength(60)
    const first = rows[0]!
    expect(first.querySelector('.when')?.textContent).toBe('13:42')
    expect(first.querySelector('.when')?.querySelector('br')).toBeNull()
    expect(first.querySelector('.ttl')?.textContent).toBe(bazaarFixtureSnapshot.news[0]!.title)
    expect(first.querySelector('.meta')?.textContent).toContain('CoinDesk 新闻')
    expect(el.querySelector('.daysep')).not.toBeNull()
    const mid = el.querySelector('.mid')!
    expect(mid.children).toHaveLength(3)
    expect(mid.children[0]?.className).toContain('hot-panel')
    expect(mid.children[1]?.className).toContain('news-panel')
    expect(mid.children[2]?.className).toContain('blogger-panel')
  })

  it('博主帖块：卡片只有 @handle/时间/3 行截断正文/原帖与整卡覆盖按钮，无展开/媒体/评分或分析字段', async () => {
    const el = await renderPage()
    const panel = el.querySelector('.blogger-panel')!
    expect(panel.querySelector('.panel-h h2')?.textContent).toContain('博主帖')
    expect(panel.querySelector('.panel-h h2 span')?.textContent).toBe('博主的观点与解读')
    const cards = [...panel.querySelectorAll<HTMLElement>('.blogger-card')]
    expect(cards).toHaveLength(2)
    const first = cards[0]!
    expect(first.querySelector('.blogger-handle')?.textContent).toBe('@market_analyst')
    expect(first.querySelector('.blogger-time')?.textContent).toBe('12-22 12:00')
    expect(first.querySelector('.blogger-text')?.textContent).toBe('短期波动不改中期结构，链上筹码仍在累积。')
    const link = first.querySelector('a.blogger-link')
    expect(link?.textContent).toBe('原帖')
    expect(link?.getAttribute('href')).toBe('https://x.com/market_analyst/status/1')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noreferrer')

    // 列表里不存在展开/收起：没有展开态/截断提示/媒体；整卡只有覆盖按钮和独立「原帖」链接。
    const second = cards[1]!
    expect(second.querySelector('.blogger-text')?.textContent).toContain('这是一条用于测试展开式的较长观点帖')
    for (const card of cards) {
      expect(card.querySelector('.blogger-toggle')).toBeNull()
      expect(card.querySelector('.blogger-truncated')).toBeNull()
      expect(card.classList.contains('expanded')).toBe(false)
      expect(card.querySelector('.blogger-media')).toBeNull()
      expect(card.getAttribute('role')).toBeNull()
      const open = card.querySelector<HTMLButtonElement>('button.blogger-open')
      expect(open).not.toBeNull()
      expect(open?.getAttribute('aria-pressed')).toBe('false')
      expect(open?.getAttribute('data-select')).toBe(card.dataset.bloggerId)
      expect(card.querySelectorAll('button')).toHaveLength(1)
    }
    expect(first.querySelector('.blogger-open')?.getAttribute('aria-label')).toBe('查看这条博主帖：@market_analyst')
    // 原帖链接是独立交互（不在覆盖按钮里）
    expect(link?.closest('button')).toBeNull()

    for (const forbidden of ['.badge-kind', '.analysis-tag', '.mag-stat', '.chip', '.analysis-card']) {
      expect(panel.querySelector(forbidden), forbidden).toBeNull()
    }
    expect(el.querySelector('.news-list .blogger-card')).toBeNull()
  })

  it('博主帖进轮播：归属墨尾、状态未知、角标博主帖、流转线「墨尾 提炼」', async () => {
    const el = await renderPage()
    // 顺序 news0 → hot0 → blogger0：两次 3.4s 推进后 front 是第一条博主帖。
    act(() => { vi.advanceTimersByTime(6800) })
    const front = el.querySelector('.slip.front')
    expect(front?.classList.contains('blogger')).toBe(true)
    expect(front?.querySelector('.sh .k')?.textContent).toBe('博主帖')
    expect(front?.querySelector('.sh .scan')?.textContent).toBe('墨尾 · 状态未知')
    expect(front?.querySelector('.sh .scan')?.className).toContain('tone-unknown')
    expect(front?.querySelector('.st')?.textContent).toBe('短期波动不改中期结构，链上筹码仍在累积。')
    const status = el.querySelector('.monkey-status')
    expect(status?.getAttribute('data-owner')).toBe('mo')
    expect(status?.getAttribute('data-state')).toBe('unknown')
    expect(status?.querySelector('.who-mini')?.textContent).toBe('墨尾')
    expect(status?.querySelector('span:last-child')?.textContent).toBe('状态未知：@market_analyst')
    expect(el.querySelector('.flow-label')?.textContent).toBe('墨尾 提炼')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    expect(el.querySelectorAll('.top .pill')).toHaveLength(0)
    // 再推一格回到第二条舆情：作者未知不挂申猴。
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front')?.classList.contains('blogger')).toBe(false)
    expect(el.querySelector('.monkey-status')?.getAttribute('data-owner')).toBeNull()
    expect(el.querySelector('.monkey-status .who-mini')).toBeNull()
  })

  it('点博主帖卡选中：详情显示全文、@handle、时间、原帖链接，无新闻字段；与新闻/热点互斥', async () => {
    const longText = '美联储 401(k) 新规的完整观点帖正文，第一段讲争议，第二段讲依据，第三段讲失效条件。'.repeat(12)
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'x-post-long', handle: 'EmberCN', postedAt: '2026-12-23T12:13:00.000Z',
        url: 'https://x.com/EmberCN/status/9', text: longText
      })])
    })
    // 默认仍是新闻详情，不自动选博主帖
    expect(el.querySelector('.news-item.active')).not.toBeNull()
    expect(el.querySelector('.blogger-card.active')).toBeNull()

    const card = el.querySelector<HTMLElement>('.blogger-card')!
    const open = card.querySelector<HTMLButtonElement>('.blogger-open')!
    expect(open.getAttribute('aria-pressed')).toBe('false')
    expect(open.getAttribute('aria-label')).toBe('查看这条博主帖：@EmberCN')
    await click(open)

    expect(card.classList.contains('active')).toBe(true)
    expect(open.getAttribute('aria-pressed')).toBe('true')
    expect(el.querySelectorAll('.blogger-card.active')).toHaveLength(1)
    expect(el.querySelector('.news-item.active')).toBeNull()
    expect(el.querySelector('.hot-card.active')).toBeNull()
    const body = el.querySelector('.detail-body')!
    expect(body.querySelector('.blogger-detail')).not.toBeNull()
    expect(body.textContent).toContain('博主帖 · 观点')
    expect(body.querySelector('.blogger-detail-head h3')?.textContent).toBe('@EmberCN')
    expect(body.querySelector('.blogger-detail-time')?.textContent).toBe('12-23 12:13')
    expect(body.querySelector('.blogger-detail-text')?.textContent).toBe(longText)
    expect(body.querySelector('.blogger-detail-foot a.blogger-link')?.getAttribute('href')).toBe('https://x.com/EmberCN/status/9')
    for (const forbidden of ['.detail-chips', '.analysis-card', '.read-copy', '.badge-kind', '.chip']) {
      expect(body.querySelector(forbidden), forbidden).toBeNull()
    }
    expect(body.textContent).not.toContain('解读 · 事实')

    // 点新闻互斥切回
    await click(el.querySelector('.news-item'))
    expect(el.querySelector('.blogger-card.active')).toBeNull()
    expect(el.querySelector('.blogger-open')?.getAttribute('aria-pressed')).toBe('false')
    expect(el.querySelector('.detail-body')?.querySelector('.blogger-detail')).toBeNull()

    // 再点博主帖，再点热点
    await click(el.querySelector('.blogger-card .blogger-open'))
    await click(el.querySelector('.hot-card'))
    expect(el.querySelector('.blogger-card.active')).toBeNull()
    expect(el.querySelector('.hot-card.active')).not.toBeNull()
    expect(el.querySelector('.detail-body')?.querySelector('.blogger-detail')).toBeNull()
  })

  it('点博主帖「原帖」外链不改选中、不切详情', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'x-post-link', handle: 'EmberCN', url: 'https://x.com/EmberCN/status/2'
      })])
    })
    const newsTitle = el.querySelector('.detail-body h3')?.textContent
    expect(newsTitle).toBeTruthy()
    const link = el.querySelector<HTMLAnchorElement>('.blogger-card a.blogger-link')!
    link.addEventListener('click', (event) => { event.preventDefault() })
    act(() => { link.click() })
    await flush()
    expect(el.querySelector('.blogger-card.active')).toBeNull()
    expect(el.querySelector('.blogger-open')?.getAttribute('aria-pressed')).toBe('false')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(newsTitle)
    expect(el.querySelector('.detail-body')?.querySelector('.blogger-detail')).toBeNull()
  })

  it('博主帖详情媒体：最多 4 张、视频播放标与动图角标、alt 兜底、失败占位与整块原帖链接', async () => {
    const media = [
      { kind: 'photo' as const, previewUrl: 'https://pbs.twimg.com/media/p1.jpg', altText: '图表一' },
      { kind: 'photo' as const, previewUrl: 'https://pbs.twimg.com/media/p2.jpg' },
      { kind: 'video' as const, previewUrl: 'https://pbs.twimg.com/media/v1.jpg' },
      { kind: 'gif' as const, previewUrl: 'https://pbs.twimg.com/media/g1.jpg' },
      { kind: 'photo' as const, previewUrl: 'https://pbs.twimg.com/media/p5.jpg' }
    ]
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'x-post-media', handle: 'hasufl', url: 'https://x.com/hasufl/status/5',
        text: '带媒体的帖子', media
      })])
    })
    await click(el.querySelector('.blogger-card .blogger-open'))
    const mediaBlock = el.querySelector<HTMLAnchorElement>('.blogger-detail a.blogger-media')!
    expect(mediaBlock).not.toBeNull()
    expect(mediaBlock.getAttribute('href')).toBe('https://x.com/hasufl/status/5')
    expect(mediaBlock.getAttribute('target')).toBe('_blank')
    expect(mediaBlock.getAttribute('rel')).toBe('noreferrer')
    expect(mediaBlock.getAttribute('aria-label')).toBeNull()
    const grid = mediaBlock.querySelector('.blogger-media-grid')
    expect(grid?.getAttribute('data-count')).toBe('4')
    const tiles = [...mediaBlock.querySelectorAll('.blogger-media-tile')]
    expect(tiles).toHaveLength(4)
    const srcs = [...mediaBlock.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '')
    expect(srcs).toHaveLength(4)
    expect(srcs.every((src) => src.startsWith('app-image://remote-media/'))).toBe(true)
    expect(tiles[0]?.querySelector('img')?.getAttribute('alt')).toBe('图表一')
    expect(tiles[1]?.querySelector('img')?.getAttribute('alt')).toBe('博主帖配图')
    expect(tiles[2]?.querySelector('img')?.getAttribute('alt')).toBe('博主帖视频封面')
    expect(tiles[2]?.querySelector('.blogger-media-play')).not.toBeNull()
    expect(tiles[2]?.querySelector('.blogger-media-badge')).toBeNull()
    expect(tiles[3]?.querySelector('img')?.getAttribute('alt')).toBe('博主帖动图封面')
    expect(tiles[3]?.querySelector('.blogger-media-badge')?.textContent).toBe('动图')
    expect(mediaBlock.querySelector('.blogger-sr')?.textContent).toBe('打开原帖')

    // 图片失败：保留同尺寸格子 + 原地占位句，链接仍可点
    const videoImg = tiles[2]!.querySelector('img')!
    act(() => { videoImg.dispatchEvent(new Event('error')) })
    await flush()
    const failedTile = el.querySelectorAll('.blogger-media-tile')[2]!
    expect(failedTile.classList.contains('is-failed')).toBe(true)
    expect(failedTile.textContent).toBe('封面没有读出来')
    expect(el.querySelector('a.blogger-media')?.getAttribute('href')).toBe('https://x.com/hasufl/status/5')
  })

  it('切换博主帖时媒体失败状态不串：A 帖首图失败后点 B 帖，B 的格子仍有 img 且不是失败占位', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([
        bloggerPost({
          id: 'x-post-a', handle: 'a', url: 'https://x.com/a/status/1', text: 'A 帖',
          media: [{ kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/a.jpg' }]
        }),
        bloggerPost({
          id: 'x-post-b', handle: 'b', url: 'https://x.com/b/status/2', text: 'B 帖',
          media: [{ kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/b.jpg' }]
        })
      ])
    })
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.blogger-card .blogger-open')]
    await click(buttons[0])
    const firstImg = el.querySelector('.blogger-media-tile img')
    expect(firstImg).not.toBeNull()
    act(() => { firstImg!.dispatchEvent(new Event('error')) })
    await flush()
    expect(el.querySelector('.blogger-media-tile')?.classList.contains('is-failed')).toBe(true)

    await click(buttons[1])
    expect(el.querySelector('.blogger-detail-head h3')?.textContent).toBe('@b')
    expect(el.querySelector('.blogger-detail-text')?.textContent).toBe('B 帖')
    const bTile = el.querySelector('.blogger-media-tile')!
    expect(bTile.classList.contains('is-failed')).toBe(false)
    expect(bTile.querySelector('img')).not.toBeNull()
    expect(bTile.textContent).not.toContain('图片没有读出来')
  })

  it('博主帖详情媒体：单图竖图与 2–4 张都完整出图，单图占整列、多图仍两列且无固定裁切内联样式', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([
        bloggerPost({
          id: 'x-portrait', handle: 'portrait', url: 'https://x.com/portrait/status/1', text: '竖图帖',
          media: [{ kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/portrait-tall.jpg' }]
        }),
        bloggerPost({
          id: 'x-grid', handle: 'grid', url: 'https://x.com/grid/status/2', text: '多图帖',
          media: [
            { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/g1.jpg' },
            { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/g2-tall.jpg' },
            { kind: 'photo', previewUrl: 'https://pbs.twimg.com/media/g3.jpg' }
          ]
        })
      ])
    })
    const openButtons = [...el.querySelectorAll<HTMLButtonElement>('.blogger-card .blogger-open')]

    await click(openButtons[0])
    const singleGrid = el.querySelector('.blogger-detail .blogger-media-grid')!
    expect(singleGrid.getAttribute('data-count')).toBe('1')
    const singleTile = singleGrid.querySelector('.blogger-media-tile')!
    expect(singleTile.getAttribute('style')).toBeNull()
    expect(singleTile.querySelector('img')?.getAttribute('src')).toMatch(/^app-image:\/\/remote-media\//)

    await click(openButtons[1])
    const grid = el.querySelector('.blogger-detail .blogger-media-grid')!
    expect(grid.getAttribute('data-count')).toBe('3')
    const tiles = [...grid.querySelectorAll('.blogger-media-tile')]
    expect(tiles).toHaveLength(3)
    expect(tiles.every((tile) => tile.querySelector('img') !== null)).toBe(true)
    expect(tiles.every((tile) => tile.getAttribute('style') === null)).toBe(true)
  })

  it('博主帖详情：正文读不到用详情句；超长标截断提示；媒体无效不渲染媒体块', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([
        bloggerPost({ id: 'u1', handle: 'a', url: 'https://x.com/a/status/1', text: '', textState: 'unreadable' }),
        bloggerPost({
          id: 't1', handle: 'b', url: 'https://x.com/b/status/2', text: '被截断的长文', truncated: true,
          media: [{ kind: 'photo', previewUrl: 'javascript:alert(1)' }]
        })
      ])
    })
    const openButtons = [...el.querySelectorAll<HTMLButtonElement>('.blogger-card .blogger-open')]
    await click(openButtons[0])
    expect(el.querySelector('.blogger-detail-text')?.textContent).toBe('这条帖子的正文没有读出来')
    expect(el.querySelector('.blogger-media')).toBeNull()
    expect(el.querySelector('.blogger-detail-truncated')).toBeNull()

    await click(openButtons[1])
    expect(el.querySelector('.blogger-detail-text')?.textContent).toBe('被截断的长文')
    expect(el.querySelector('.blogger-detail-truncated')?.textContent).toBe('只显示前 8000 字')
    expect(el.querySelector('.blogger-media')).toBeNull()
    expect(el.querySelector('.blogger-detail-foot a.blogger-link')?.getAttribute('href')).toBe('https://x.com/b/status/2')
  })

  it('博主帖原帖链接只认 http(s)：javascript: 与相对路径不渲染链接', async () => {
    const at = '2026-12-22T14:30:16.000Z'
    const post = (id: string, url: string): BloggerFeedView => ({
      state: 'available', asOf: at, generatedAt: at,
      items: [{ id, handle: `h_${id}`, postedAt: '2026-12-22T12:00:00.000Z', url, text: '短帖', textState: 'available' }]
    })
    const renderOne = async (id: string, url: string): Promise<HTMLDivElement> => {
      const el = await renderPage({ bloggerFeed: post(id, url) })
      const host = el
      return host
    }
    const httpsEl = await renderOne('a', 'https://x.com/a/status/1')
    expect(httpsEl.querySelector('.blogger-card a.blogger-link')?.getAttribute('href')).toBe('https://x.com/a/status/1')
    act(() => { root?.unmount() }); root = null
    const httpEl = await renderOne('b', 'http://example.com/b')
    expect(httpEl.querySelector('.blogger-card a.blogger-link')?.getAttribute('href')).toBe('http://example.com/b')
    act(() => { root?.unmount() }); root = null
    const jsEl = await renderOne('c', 'javascript:alert(1)')
    expect(jsEl.querySelector('.blogger-card a')).toBeNull()
    act(() => { root?.unmount() }); root = null
    const relEl = await renderOne('d', '/relative')
    expect(relEl.querySelector('.blogger-card a')).toBeNull()
  })

  it('博主帖状态：加载用平台组件；读失败显示原因并可重试；no-posts 空态无按钮', async () => {
    const at = '2026-12-22T14:30:16.000Z'
    const fixture = createBazaarFixtureClients()
    const loading = await renderElement(createElement(BazaarPage, {
      client: fixture.client,
      boardClient: fixture.boardClient,
      bloggerClient: { getFeed: () => new Promise<BloggerFeedView>(() => undefined) },
      squadClient: fixture.squadClient,
      resolveText: resolveZh,
      time: timeUtc
    }))
    expect(loading.querySelector('.blogger-panel .loading-state')).not.toBeNull()
    act(() => { root?.unmount() }); root = null

    const failedFeed: BloggerFeedView = {
      state: 'unavailable', asOf: at, generatedAt: at, reason: 'news database locked'
    }
    const getFeed = vi.fn(async () => failedFeed)
    const failedEl = await renderElement(createElement(BazaarPage, {
      client: fixture.client,
      boardClient: fixture.boardClient,
      bloggerClient: { getFeed },
      squadClient: fixture.squadClient,
      resolveText: resolveZh,
      time: timeUtc
    }))
    await flush()
    const failedPanel = failedEl.querySelector('.blogger-panel')!
    expect(failedPanel.querySelector('[data-state="error"]')).not.toBeNull()
    expect(failedPanel.textContent).toContain('博主帖没有读出来：news database locked')
    expect(getFeed).toHaveBeenCalledTimes(1)
    const retry = [...failedPanel.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent === '重试')
    await click(retry)
    expect(getFeed).toHaveBeenCalledTimes(2)
    act(() => { root?.unmount() }); root = null

    const emptyEl = await renderPage({
      bloggerFeed: { state: 'empty', asOf: at, generatedAt: at, cause: 'no-posts' }
    })
    const emptyPanel = emptyEl.querySelector('.blogger-panel')!
    expect(emptyPanel.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(emptyPanel.textContent).toContain('最近 7 天没有带图或视频的博主帖')
    expect(emptyPanel.querySelector('button')).toBeNull()
  })

  it('博主帖 no-whitelist / source-disabled 整块不显示且中列回到两块；内部原因码不上屏', async () => {
    const at = '2026-12-22T14:30:16.000Z'
    for (const cause of ['no-whitelist', 'source-disabled'] as const) {
      const el = await renderPage({
        bloggerFeed: { state: 'empty', asOf: at, generatedAt: at, cause }
      })
      expect(el.querySelector('.blogger-panel')).toBeNull()
      expect(el.querySelector('.mid.mid--no-bloggers')?.children).toHaveLength(2)
      expect(el.textContent).not.toContain('白名单')
      act(() => { root?.unmount() }); root = null
    }
    const unreadable = resolveStateViewText('zh-CN', 'ui.state.error.reason.unreadable')
    const el = await renderPage({
      bloggerFeed: { state: 'unavailable', asOf: at, generatedAt: at, reason: 'x-bloggers-source-not-registered' }
    })
    const text = el.querySelector('.blogger-panel')?.textContent ?? ''
    expect(text).toContain(`博主帖没有读出来：${unreadable}`)
    expect(text).not.toContain('x-bloggers-source-not-registered')
  })

  it('分析状态 tag：五态渲染在 meta 最前（tag→事件类→来源→标的），未触发原因只放 title/aria，无值不出 tag', async () => {
    const autoStates: ReadonlyArray<NewsSentimentAutoAnalysisView | undefined> = [
      { state: 'published' },
      { state: 'pending', runStatus: 'queued' },
      { state: 'pending', runStatus: 'running' },
      { state: 'not-triggered', reasonCode: 'sentiment-stale' },
      { state: 'no-record' },
      { state: 'not-triggered' },
      { state: 'not-triggered', reasonCode: 'sentiment-some-new-code' },
      undefined,
      { state: 'pending' }
    ]
    const news = bazaarFixtureSnapshot.news.map((item, index) => {
      if (index >= autoStates.length) return item
      const auto = autoStates[index]
      return {
        ...item,
        ...(index === 0 ? { eventKind: 'listing', symbols: ['BTC'] } : {}),
        ...(auto === undefined ? {} : { autoAnalysis: auto })
      }
    })
    const el = await renderPage({ snapshot: { ...bazaarFixtureSnapshot, news } })
    const rows = [...el.querySelectorAll<HTMLButtonElement>('.news-item')]
    expect(rows).toHaveLength(60)
    const tagOf = (row: HTMLButtonElement): HTMLElement | null => row.querySelector<HTMLElement>('.analysis-tag')

    // 顺序：分析状态 tag → 事件类 → 来源 → 标的；tag 非交互、无独立焦点。
    const meta0 = rows[0]!.querySelector('.meta')!
    expect([...meta0.children].map((node) => node.className)).toEqual([
      'analysis-tag analysis-tag--published', 'badge-kind', '', ''
    ])
    expect([...meta0.children].map((node) => node.textContent)).toEqual([
      '已分析', '上币·上线', 'CoinDesk 新闻', 'BTC'
    ])
    const published = tagOf(rows[0]!)!
    expect(published.tagName).toBe('SPAN')
    expect(published.hasAttribute('tabindex')).toBe(false)
    expect(published.getAttribute('aria-label')).toBe('分析状态：已分析')
    expect(published.hasAttribute('title')).toBe(false)

    const queued = tagOf(rows[1]!)!
    expect(queued.textContent).toBe('已排上队')
    expect(queued.className).toBe('analysis-tag analysis-tag--queued')
    expect(queued.getAttribute('aria-label')).toBe('分析状态：已排上队')
    expect(queued.hasAttribute('title')).toBe(false)

    const running = tagOf(rows[2]!)!
    expect(running.textContent).toBe('正在分析')
    expect(running.className).toBe('analysis-tag analysis-tag--running')
    expect(running.getAttribute('aria-label')).toBe('分析状态：正在分析')
    expect(running.hasAttribute('title')).toBe(false)

    const notTriggered = tagOf(rows[3]!)!
    expect(notTriggered.textContent).toBe('未触发')
    expect(notTriggered.className).toBe('analysis-tag analysis-tag--not-triggered')
    expect(notTriggered.getAttribute('title')).toBe('未触发：发布已超过 3 小时')
    expect(notTriggered.getAttribute('aria-label')).toBe('分析状态：未触发，发布已超过 3 小时')
    // 原因句只在 title/aria，不上可见正文，也不出现原因码。
    expect(rows[3]!.querySelector('.meta')?.textContent).not.toContain('发布已超过 3 小时')
    expect(rows[3]!.textContent).not.toContain('sentiment-stale')

    const noRecord = tagOf(rows[4]!)!
    expect(noRecord.textContent).toBe('没有触发记录')
    expect(noRecord.className).toBe('analysis-tag analysis-tag--no-record')
    expect(noRecord.getAttribute('aria-label')).toBe('分析状态：没有触发记录')
    expect(noRecord.hasAttribute('title')).toBe(false)

    // 没有 reasonCode / 查不到码：兜底「原因没记录」，原始码不上屏。
    const unknownReason = tagOf(rows[5]!)!
    expect(unknownReason.textContent).toBe('未触发')
    expect(unknownReason.getAttribute('title')).toBe('未触发：原因没记录')
    expect(unknownReason.getAttribute('aria-label')).toBe('分析状态：未触发，原因没记录')
    const unknownCode = tagOf(rows[6]!)!
    expect(unknownCode.getAttribute('title')).toBe('未触发：原因没记录')
    expect(rows[6]!.textContent).not.toContain('sentiment-some-new-code')
    expect(rows[6]!.textContent).not.toContain('some-new-code')

    // 无值：不出 tag、不留占位（meta 第一个子元素就是来源）。
    expect(tagOf(rows[7]!)).toBeNull()
    const meta7 = rows[7]!.querySelector('.meta')!
    expect(meta7.children).toHaveLength(1)
    expect(meta7.children[0]?.className).toBe('')
    expect(meta7.children[0]?.textContent).toBe('CoinDesk 新闻')

    // pending 没有 runStatus 时按「已排上队」。
    expect(tagOf(rows[8]!)?.textContent).toBe('已排上队')
    expect(tagOf(rows[8]!)?.className).toBe('analysis-tag analysis-tag--queued')

    // 一行至多一枚；未注入状态的其余行没有 tag。
    expect(el.querySelectorAll('.analysis-tag')).toHaveLength(8)
    expect(rows[9]!.querySelector('.analysis-tag')).toBeNull()
    expect([...el.querySelectorAll('.analysis-tag')].every((node) => node.tagName === 'SPAN')).toBe(true)
  })

  it('情报条轮播用当前榜全部热点（第 6 条起也上屏）', async () => {
    const el = await renderPage()
    const shown = new Set<string>()
    // 60 条舆情、10 条热点与博主帖按索引交错：推进 30 拍会经过全部 10 条热点。
    for (let tick = 0; tick < 30; tick += 1) {
      act(() => { vi.advanceTimersByTime(3400) })
      const front = el.querySelector('.slip.front .st')?.textContent
      if (front !== undefined && front !== null) shown.add(front)
    }
    for (const hot of bazaarFixtureSnapshot.hotTopics) {
      expect(shown.has(hot.tag)).toBe(true)
    }
  })

  it('减少动效时不轮播、终端整段静态输出，卸载后定时器清零', async () => {
    stubReducedMotion(true)
    const raf = vi.fn((_cb: FrameRequestCallback) => 1)
    vi.stubGlobal('requestAnimationFrame', raf)
    HTMLCanvasElement.prototype.getContext = (() => ({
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
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext
    const el = await renderPage()
    expect(el.querySelectorAll('.top .pill')).toHaveLength(0)
    expect(el.querySelector('.monkey-status')?.getAttribute('data-state')).toBe('unknown')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['空闲', '空闲', '空闲', '空闲'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBeNull()
    expect(raf).not.toHaveBeenCalled()
    const frontTitle = el.querySelector('.slip.front .st')?.textContent
    expect(frontTitle).toBe(bazaarFixtureSnapshot.news[0]!.title)
    expect(el.querySelector('.dep .term')).toBeNull()
    act(() => { vi.advanceTimersByTime(7000) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(frontTitle)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('BazaarSurface：平台 SideDrawer 标题行 + 关闭键，设计 `.top` 在正文，正文同一份 BazaarScreen', async () => {
    const onClose = vi.fn()
    const target = document.createElement('button')
    document.body.appendChild(target)
    const fixture = createBazaarFixtureClients()
    const el = await renderElement(createElement(BazaarSurface, {
      onClose, returnFocusTo: target, client: fixture.client, boardClient: fixture.boardClient,
      bloggerClient: fixture.bloggerClient, squadClient: fixture.squadClient
    }))
    expect(el.querySelector('.mi-bazaar--surface .side-drawer')).not.toBeNull()
    expect(el.querySelector('.side-drawer__header .top')).toBeNull()
    expect(el.querySelector('.side-drawer__header header')).toBeNull()
    expect(el.querySelector('.side-drawer__header')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .top')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .mi-bz-screen .main')).not.toBeNull()
    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
    expect(el.querySelector('.mi-bazaar--surface')?.getAttribute('data-task')).toBeNull()
    expect(el.querySelector('.side-drawer__body .top .pill')).toBeNull()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    const close = el.querySelector('.side-drawer__controls button')
    expect(close).not.toBeNull()
    act(() => { testWindow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
    target.remove()
  })

  it('青尾/墨尾是内联 SVG 小人；页面与抽屉/两屏同时挂载时 mask id 唯一，不再渲染旧 PNG 头像', async () => {
    const fixture = createBazaarFixtureClients()
    const el = await renderElement(createElement('div', null,
      createElement(BazaarScreen, {
        client: fixture.client,
        boardClient: fixture.boardClient,
        bloggerClient: fixture.bloggerClient,
        squadClient: fixture.squadClient,
        resolveText: resolveZh, time: timeUtc
      }),
      createElement(BazaarSurface, {
        onClose: () => undefined, client: fixture.client, boardClient: fixture.boardClient,
        bloggerClient: fixture.bloggerClient, squadClient: fixture.squadClient
      })
    ))
    expect(el.querySelectorAll('img.badge')).toHaveLength(0)
    const badges = [...el.querySelectorAll<SVGSVGElement>('svg.badge')]
    expect(badges).toHaveLength(8)
    for (const badge of badges) {
      expect(badge.getAttribute('viewBox')).toBe('0 0 100 100')
      expect(badge.getAttribute('fill')).toBe('currentColor')
      expect(badge.getAttribute('aria-hidden')).toBe('true')
    }
    const maskIds = [...el.querySelectorAll('svg.badge mask')].map((mask) => mask.getAttribute('id'))
    expect(maskIds).toHaveLength(8)
    expect(new Set(maskIds).size).toBe(8)
    for (const mask of el.querySelectorAll('svg.badge mask')) {
      const group = mask.closest('svg')?.querySelector('g')
      expect(group?.getAttribute('mask')).toBe(`url(#${mask.getAttribute('id')})`)
    }
  })

  it('轮播推进不重挂头像/状态点/扫描条与 trait 动画循环', async () => {
    const raf = vi.fn((_cb: FrameRequestCallback) => 1)
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
    const el = await renderPage()
    const badges = [...el.querySelectorAll('svg.badge')]
    const deps = [...el.querySelectorAll('.dep')]
    const statusDots = [...el.querySelectorAll('.dep .st i')]
    expect(badges).toHaveLength(4)
    expect(statusDots).toHaveLength(0)
    const rafCallsBefore = raf.mock.calls.length
    const cafCallsBefore = caf.mock.calls.length

    act(() => { vi.advanceTimersByTime(3400) })

    const badgesAfter = [...el.querySelectorAll('svg.badge')]
    expect(badgesAfter).toHaveLength(4)
    for (let index = 0; index < 4; index += 1) expect(badgesAfter[index]).toBe(badges[index])
    const depsAfter = [...el.querySelectorAll('.dep')]
    for (let index = 0; index < 4; index += 1) expect(depsAfter[index]).toBe(deps[index])
    const dotsAfter = [...el.querySelectorAll('.dep .st i')]
    expect(dotsAfter).toHaveLength(0)
    expect(el.querySelectorAll('.dep .meter')).toHaveLength(0)
    // trait 动画的 rAF 循环没有被取消或重新启动。
    expect(raf.mock.calls.length).toBe(rafCallsBefore)
    expect(caf.mock.calls.length).toBe(cafCallsBefore)
    // 卡片内不再有终端文字区。
    expect(el.querySelectorAll('.dep .term')).toHaveLength(0)
  })

  it('新闻详情标题绑定原文链接；无 url 时标题是普通文字不可点', async () => {
    const target = bazaarFixtureSnapshot.news.find((item) => item.analyzed)!
    const withUrl = await renderElement(createElement(NewsDetail, {
      item: target, resolveText: resolveZh, time: timeUtc
    }))
    const anchor = withUrl.querySelector('h3 a')
    expect(anchor?.textContent).toBe(target.title)
    expect(anchor?.getAttribute('href')).toBe(target.url)
    expect(anchor?.getAttribute('target')).toBe('_blank')
    expect(anchor?.getAttribute('rel')).toBe('noreferrer')
    expect(withUrl.textContent).not.toContain('原链接')
    act(() => { root?.unmount() })
    root = null
    const noUrl = await renderElement(createElement(NewsDetail, {
      item: { ...target, url: null }, resolveText: resolveZh, time: timeUtc
    }))
    expect(noUrl.querySelector('h3')?.textContent).toBe(target.title)
    expect(noUrl.querySelector('h3 a')).toBeNull()
    expect(noUrl.textContent).not.toContain('原链接')
  })

  it('角色特征动画：申猴尾巴/双耳摆动与视线眨眼按相位变化，减少动效回静止', async () => {
    const p0 = bazaarTraitPose(0)
    const p1 = bazaarTraitPose(0.2)
    expect(p1.local.tail?.rot).not.toBe(p0.local.tail?.rot)
    expect(p1.local.earL?.rot).not.toBe(p0.local.earL?.rot)
    expect(p1.local.earR?.rot).not.toBe(p0.local.earR?.rot)
    expect(bazaarEyePose(0.3, 0).lookX).toBe(0.7)

    const el = await renderElement(createElement(DeputyBadge, { tone: 'qing', animate: false }))
    const svg = el.querySelector<SVGSVGElement>('svg.badge')!
    expect(svg.getAttribute('data-animal')).toBe('monkey')
    expect(svg.getAttribute('data-seed')).toBe('9')
    expect([...svg.querySelectorAll('g.part')].map((g) => g.getAttribute('data-role')))
      .toEqual(['body', 'head', 'face', 'earL', 'earR', 'tail'])
    const initialEar = svg.querySelector('g[data-role="earL"]')?.getAttribute('transform')
    applyBazaarTraitPose(svg, 0.2, false, 9)
    expect(svg.querySelector('g[data-role="earL"]')?.getAttribute('transform')).not.toBe(initialEar)
    expect(svg.querySelector('g[data-role="tail"]')?.getAttribute('transform')).toContain('rotate')
    applyBazaarTraitPose(svg, 0.2, true, 9)
    expect(svg.querySelector('g[data-role="earL"]')?.getAttribute('transform')).toBe('')
    expect(svg.querySelector('g[data-role="tail"]')?.getAttribute('transform')).toBe('')
  })

  it('角色特征动画：活动时跑 rAF 写姿态，卸载取消；页签不活动或减少动效不启动', async () => {
    let callback: FrameRequestCallback | undefined
    const raf = vi.fn((cb: FrameRequestCallback) => {
      callback = cb
      return 1
    })
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)

    const el = await renderElement(createElement(DeputyBadge, {
      tone: 'qing', animate: true, reducedMotion: false, slot: 0
    }))
    expect(raf).toHaveBeenCalledTimes(1)
    const svg = el.querySelector<SVGSVGElement>('svg.badge')!
    const before = svg.querySelector('g[data-role="tail"]')?.getAttribute('transform')
    const now = performance.now()
    act(() => { callback?.(now + 100) })
    expect(svg.querySelector('g[data-role="tail"]')?.getAttribute('transform')).not.toBe(before)
    expect(raf).toHaveBeenCalledTimes(2)
    act(() => { root?.unmount() })
    root = null
    expect(caf).toHaveBeenCalled()

    raf.mockClear()
    caf.mockClear()
    const reduced = await renderElement(createElement(DeputyBadge, {
      tone: 'qing', animate: true, reducedMotion: true, slot: 0
    }))
    expect(raf).not.toHaveBeenCalled()
    expect(reduced.querySelector('g[data-role="tail"]')?.getAttribute('transform')).toBe('')
    act(() => { root?.unmount() })
    root = null

    raf.mockClear()
    await renderElement(createElement(DeputyBadge, {
      tone: 'qing', animate: false, reducedMotion: false, slot: 0
    }))
    expect(raf).not.toHaveBeenCalled()
  })
})

describe('申猴 · 情报黑市真实阶段状态位', () => {
  it('加载中按块显示平台 LoadingState，面板 meta 隐藏', async () => {
    const never = new Promise<never>(() => undefined)
    const client = {
      query: () => never,
      getItem: () => never,
      getPatrol: () => never
    }
    const boardClient = { getBoard: () => never }
    const el = await renderElement(createElement(BazaarPage, {
      client, boardClient, squadClient: { getStatus: () => never }, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelector('.news-list .loading-state')).not.toBeNull()
    expect(el.querySelector('.hot-grid .loading-state')).not.toBeNull()
    expect(el.querySelector('.detail .loading-state')).not.toBeNull()
    expect(el.querySelector('.deputies .loading-state')).not.toBeNull()
    expect(el.querySelector('.hot-panel .meta')).toBeNull()
    expect(el.querySelector('.news-panel .meta')).toBeNull()
  })

  it('列表读失败/窗口空/热点未抓取/热点读失败/详情缺失走各自状态', async () => {
    const failed = await renderPage({ listState: 'unavailable' })
    expect(failed.querySelector('.news-list [data-state="error"]')).not.toBeNull()
    expect(failed.querySelector('.news-list')?.textContent).toContain('舆情流水没有读出来')
    expect(failed.querySelector('.news-panel .meta')).toBeNull()
    act(() => { root?.unmount() })
    root = null

    const empty = await renderPage({ windowEmpty: true })
    expect(empty.querySelector('.news-list [data-state="empty"]')).not.toBeNull()
    expect(empty.querySelector('.news-list')?.textContent).toContain('这个时间窗口里没有舆情')
    act(() => { root?.unmount() })
    root = null

    const noHot = await renderPage({ hotState: 'not-captured' })
    expect(noHot.querySelector('.hot-grid [data-state="empty"]')).not.toBeNull()
    expect(noHot.querySelector('.hot-grid')?.textContent).toContain('尚未抓取热点榜')
    act(() => { root?.unmount() })
    root = null

    const hotFailed = await renderPage({ hotState: 'unavailable' })
    expect(hotFailed.querySelector('.hot-grid [data-state="error"]')).not.toBeNull()
    expect(hotFailed.querySelector('.hot-grid')?.textContent).toContain('热点榜没有读出来')
    act(() => { root?.unmount() })
    root = null

    const missing = await renderPage({ detailMissing: true })
    expect(missing.querySelector('.detail-empty')?.textContent).toBe('这条新闻已经不在了')
  })

  it('列表 unavailableReason 三种原因分别处理：version-newer 无重试，corrupt/unavailable 可重试', async () => {
    const unavailable = await renderPage({ listState: 'unavailable', unavailableReason: 'unavailable' })
    const unreadableText = resolveStateViewText('zh-CN', 'ui.state.error.reason.unreadable')
    expect(unavailable.querySelector('.news-list')?.textContent).toContain(unreadableText)
    expect([...unavailable.querySelectorAll('.news-list button')].map((node) => node.textContent)).toContain('重试')
    act(() => { root?.unmount() })
    root = null

    const corrupt = await renderPage({ listState: 'unavailable', unavailableReason: 'corrupt-quarantined' })
    expect(corrupt.querySelector('.news-list')?.textContent).toContain(unreadableText)
    expect([...corrupt.querySelectorAll('.news-list button')].map((node) => node.textContent)).toContain('重试')
    act(() => { root?.unmount() })
    root = null

    const calls = {
      query: [] as { asOf: string; window: 'all' | '1h' | '4h' | '24h' | '7d'; scope?: string; sourceId?: string; limit?: number; lightweight?: boolean }[]
    }
    const newer = await renderPage({ listState: 'unavailable', unavailableReason: 'version-newer', calls })
    expect(newer.querySelector('.news-list')?.textContent).toContain(resolveStateViewText('zh-CN', 'ui.state.error.reason.needs-restart'))
    const newerButtons = [...newer.querySelectorAll('.news-list button')].map((node) => node.textContent)
    expect(newerButtons).toContain('重启应用')
    expect(newerButtons).not.toContain('重试')
    const queryCountBefore = calls.query.length
    const relaunch = vi.fn()
    const host = globalThis as unknown as { window: { platform?: unknown } }
    const previousPlatform = host['window'].platform
    host['window'].platform = { app: { relaunch } }
    try {
      const restart = [...newer.querySelectorAll<HTMLButtonElement>('.news-list button')]
        .find((node) => node.textContent === '重启应用')
      await click(restart)
      expect(relaunch).toHaveBeenCalledTimes(1)
      expect(calls.query.length).toBe(queryCountBefore)
    } finally {
      if (previousPlatform === undefined) delete host['window'].platform
      else host['window'].platform = previousPlatform
    }
  })

  it('内部英文异常句与裸 SQLite 码不原样上中文界面，回落到平台 unreadable 句', async () => {
    const fixture = createBazaarFixtureClients()
    for (const message of ['Product IPC bridge is unavailable.', 'News sentiment request failed.', 'SQLITE_BUSY: database is locked']) {
      const el = await renderElement(createElement(BazaarPage, {
        client: { ...fixture.client, query: async () => { throw new Error(message) } },
        boardClient: fixture.boardClient,
        squadClient: fixture.squadClient,
        resolveText: resolveZh, time: timeUtc
      }))
      const text = el.querySelector('.news-list')?.textContent ?? ''
      expect(text).toContain(resolveStateViewText('zh-CN', 'ui.state.error.reason.unreadable'))
      expect(text).not.toContain(message)
      act(() => { root?.unmount() })
      root = null
    }
    const fixtureHot = createBazaarFixtureClients()
    const hot = await renderElement(createElement(BazaarPage, {
      client: fixtureHot.client,
      boardClient: { getBoard: async () => { throw new Error('Square hot topics board response is malformed.') } },
      squadClient: fixtureHot.squadClient,
      resolveText: resolveZh, time: timeUtc
    }))
    expect(hot.querySelector('.hot-grid')?.textContent).not.toContain('Square hot topics board response is malformed.')
    expect(hot.querySelector('.hot-grid')?.textContent).toContain(resolveStateViewText('zh-CN', 'ui.state.error.reason.unreadable'))
  })

  it('读失败把脱敏后的实际原因传进 {reason}（列表/热点/详情/分析）；热点无自身解读时不回退巡榜读取或错误', async () => {
    const fixture = createBazaarFixtureClients()
    const listFailed = await renderElement(createElement(BazaarPage, {
      client: { ...fixture.client, query: async () => { throw new Error('news database locked') } },
      boardClient: fixture.boardClient,
      squadClient: fixture.squadClient,
      resolveText: resolveZh, time: timeUtc
    }))
    expect(listFailed.querySelector('.news-list')?.textContent).toContain('news database locked')
    act(() => { root?.unmount() })
    root = null

    const hotFailed = await renderPage({ hotState: 'unavailable' })
    expect(hotFailed.querySelector('.hot-grid')?.textContent).toContain('board read failed')
    act(() => { root?.unmount() })
    root = null

    const detailFailed = await renderElement(createElement(BazaarPage, {
      client: { ...fixture.client, getItem: async () => { throw new Error('detail read failed') } },
      boardClient: fixture.boardClient,
      squadClient: fixture.squadClient,
      resolveText: resolveZh, time: timeUtc
    }))
    expect(detailFailed.querySelector('.detail-state')?.textContent).toContain('detail read failed')
    act(() => { root?.unmount() })
    root = null

    const analysisFailed = await renderPage({ analysisFailed: true })
    expect(analysisFailed.querySelector('.analysis-cards')?.textContent).toContain('analysis store unavailable')
    act(() => { root?.unmount() })
    root = null

    const noHotInterpretation = {
      ...bazaarFixtureSnapshot,
      hotTopics: bazaarFixtureSnapshot.hotTopics.map((hot, index) => index === 0 ? { ...hot, interpretation: null } : hot)
    }
    const patrolFixture = createBazaarFixtureClients({
      snapshot: noHotInterpretation,
      calls: { query: [] }
    })
    const patrolFailed = await renderElement(createElement(BazaarPage, {
      client: { ...patrolFixture.client, getPatrol: async () => { throw new Error('patrol read failed') } },
      boardClient: patrolFixture.boardClient,
      squadClient: patrolFixture.squadClient,
      resolveText: resolveZh, time: timeUtc
    }))
    await click(patrolFailed.querySelector('.hot-card'))
    const detailText = patrolFailed.querySelector('.detail-body')?.textContent ?? ''
    expect(detailText).toContain('（本条暂无解读）')
    expect(detailText).not.toContain('patrol read failed')
  })

  it('两列都无可选项：读失败用 nothingReadable，读成功确实为空才用 noSelectable；只剩博主帖时用 detail.empty', async () => {
    const noBloggers: BloggerFeedView = { state: 'empty', asOf: BLOGGER_AT, generatedAt: BLOGGER_AT, cause: 'no-posts' }
    const unreadable = await renderPage({ listState: 'unavailable', hotState: 'unavailable', bloggerFeed: noBloggers })
    expect(unreadable.querySelector('.detail-empty')?.textContent).toBe('热点或舆情没有读出来，暂时没有可看的条目')
    expect(unreadable.querySelector('.detail-empty')?.textContent).not.toContain('暂无可查看')
    act(() => { root?.unmount() })
    root = null

    const emptySnapshot = { ...bazaarFixtureSnapshot, news: [], hotTopics: [] }
    const empty = await renderPage({ snapshot: emptySnapshot, bloggerFeed: noBloggers })
    expect(empty.querySelector('.detail-empty')?.textContent).toBe('暂无可查看的热点或舆情')
    act(() => { root?.unmount() })
    root = null

    // 只剩博主帖（默认不自动选博主帖）：空态用改值后的 detail.empty
    const bloggersOnly = await renderPage({ snapshot: emptySnapshot })
    expect(bloggersOnly.querySelector('.detail-empty')?.textContent).toBe('点选热点、舆情或博主帖，查看详情')
  })

  it('分析结论读失败落在两卡位置；投影缺用玻璃卡纯文字；正文缺两句替代空正文', async () => {
    const failed = await renderPage({ analysisFailed: true })
    expect(failed.querySelector('.analysis-cards [data-state="error"]')).not.toBeNull()
    expect(failed.querySelector('.analysis-cards')?.textContent).toContain('这条新闻的分析结论没有读出来')
    act(() => { root?.unmount() })
    root = null

    const target = bazaarFixtureSnapshot.news.find((item) => item.analyzed)!
    const plain = bazaarFixtureSnapshot.news.find((item) => !item.analyzed)!
    const none = await renderElement(createElement(NewsDetail, {
      item: { ...plain, analysisState: 'none' }, resolveText: resolveZh, time: timeUtc
    }))
    expect(none.querySelector('.analysis-cards')).toBeNull()
    expect(none.textContent).not.toContain('这条新闻的分析结论读不到')
    act(() => { root?.unmount() })
    root = null

    const empty = await renderElement(createElement(NewsDetail, {
      item: { ...plain, analysisState: 'empty' }, resolveText: resolveZh, time: timeUtc
    }))
    expect(empty.querySelector('.analysis-card')?.textContent).toContain('这条新闻的分析结论读不到')
    expect(empty.querySelector('[data-state="error"]')).toBeNull()
    act(() => { root?.unmount() })
    root = null

    const bodyFailed = await renderElement(createElement(NewsDetail, {
      item: { ...target, bodyExcerpt: '', bodyChars: 0, bodyState: 'failed' },
      resolveText: resolveZh, time: timeUtc
    }))
    expect(bodyFailed.textContent).toContain('正文没抓到，判断依据只有标题与摘要。')
    expect(bodyFailed.textContent).not.toContain('库内暂无正文与解读。')
    act(() => { root?.unmount() })
    root = null

    const bodyShort = await renderElement(createElement(NewsDetail, {
      item: { ...target, bodyExcerpt: '', bodyChars: 0, bodyState: 'too-short' },
      resolveText: resolveZh, time: timeUtc
    }))
    expect(bodyShort.textContent).toContain('正文太短，判断依据只有标题与摘要。')
  })

  it('窗口切档把 window 下到服务侧 query（scope market、拉 100 条候选池）', async () => {
    const calls = {
      query: [] as { asOf: string; window: 'all' | '1h' | '4h' | '24h' | '7d'; scope?: string; sourceId?: string; limit?: number; lightweight?: boolean }[]
    }
    const el = await renderPage({ calls })
    expect(calls.query[0]).toMatchObject({ window: 'all', scope: 'market', limit: 100 })
    expect(calls.query[0]?.lightweight).toBeUndefined()
    await click(el.querySelector('.filters button[data-window="1h"]'))
    expect(calls.query.at(-1)).toMatchObject({ window: '1h', scope: 'market', limit: 100 })
    expect(el.querySelectorAll('.news-item')).toHaveLength(1)
  })

  it('列表按读者时区日键分组，不切 ISO 字符串', async () => {
    const base = bazaarFixtureSnapshot.news[0]!
    const items = [
      { ...base, id: 'late', publishedAt: '2026-12-22T16:30:00.000Z' },
      { ...base, id: 'early', publishedAt: '2026-12-22T15:30:00.000Z' }
    ]
    const shanghai = makeBazaarTime('Asia/Shanghai', 'zh-CN')
    const el = await renderElement(createElement(NewsFlowPanel, {
      items, state: 'available', newestAt: items[0]!.publishedAt, window: 'all',
      onWindowChange: () => undefined, selectedId: null, onSelect: () => undefined,
      onRetry: () => undefined, failureReason: null, failureNeedsRestart: false,
      resolveText: resolveZh, time: shanghai
    }))
    expect([...el.querySelectorAll('.daysep')].map((node) => node.textContent))
      .toEqual(['12 月 23 日', '12 月 22 日'])
  })

  it('列表来源保底：低频来源最新一条不被 60 条挤掉；窗口内无条时不出现；总数仍 60、顺序仍按时间', async () => {
    const newest = Date.parse(bazaarFixtureSnapshot.meta.exportedAt)
    const base = bazaarFixtureSnapshot.news[0]!
    // 高频源 120 条占满 60 条展示位和 100 条候选池；低频源只有 1 条且比这 120 条都旧（候选池外，第 121 位）。
    const highFreq = Array.from({ length: 120 }, (_, index) => ({
      ...base,
      id: `high-freq-${index}`,
      source: 'binance-square-news',
      publishedAt: new Date(newest - index * 10_000).toISOString(),
      title: `高频新闻 ${index}`
    }))
    const lowFreq = {
      ...base,
      id: 'x-article-old',
      source: 'x-articles',
      publishedAt: new Date(newest - 3 * 60 * 60 * 1000).toISOString(),
      title: 'X 低频长文'
    }
    const calls = {
      query: [] as { asOf: string; window: 'all' | '1h' | '4h' | '24h' | '7d'; scope?: string; sourceId?: string; limit?: number; lightweight?: boolean }[]
    }
    const el = await renderPage({ snapshot: { ...bazaarFixtureSnapshot, news: [...highFreq, lowFreq] }, calls })
    const rows = [...el.querySelectorAll<HTMLButtonElement>('.news-item')]
    expect(rows).toHaveLength(60)
    // 顺序仍按发布时间新→旧：高频最新在前，低频来源的那条最旧在最后。
    expect(rows[0]?.querySelector('.ttl')?.textContent).toBe('高频新闻 0')
    expect(rows[1]?.querySelector('.ttl')?.textContent).toBe('高频新闻 1')
    expect(rows[59]?.querySelector('.ttl')?.textContent).toBe('X 低频长文')
    expect(rows[59]?.querySelector('.meta')?.textContent).toBe('X')
    expect(rows.filter((row) => row.querySelector('.meta')?.textContent === 'X')).toHaveLength(1)
    // 池里没有低频来源，按 sourceId 轻量补查了它的最新一条。
    expect(calls.query).toContainEqual(expect.objectContaining({
      window: 'all', scope: 'market', sourceId: 'x-articles', limit: 1, lightweight: true
    }))

    // 切到 1 小时窗口：低频来源在窗口内确实没有条目，就不出现；总数仍 60。
    await click(el.querySelector('.filters button[data-window="1h"]'))
    const hourRows = [...el.querySelectorAll<HTMLButtonElement>('.news-item')]
    expect(hourRows).toHaveLength(60)
    expect(hourRows.some((row) => row.querySelector('.meta')?.textContent === 'X')).toBe(false)
    expect(hourRows[0]?.querySelector('.ttl')?.textContent).toBe('高频新闻 0')
  })

  it('单源补查失败不拖垮列表：补查抛错只丢该源保底，主列表仍正常展示', async () => {
    const fixture = createBazaarFixtureClients()
    const base = fixture.client
    const client = {
      ...base,
      query: async (input: { asOf: string; window: 'all' | '1h' | '4h' | '24h' | '7d'; scope?: string; sourceId?: string; limit?: number; lightweight?: boolean }) => {
        if (input.sourceId !== undefined) throw new Error('supplement read failed')
        const view = await base.query(input)
        if (view.state !== 'available') return view
        return {
          ...view,
          availableSources: [
            ...(view.availableSources ?? []),
            { sourceId: 'federal-reserve-rss', sourceName: 'Federal Reserve RSS' }
          ]
        }
      }
    }
    const el = await renderElement(createElement(BazaarPage, {
      client, boardClient: fixture.boardClient, squadClient: fixture.squadClient, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelector('.news-list [data-state="error"]')).toBeNull()
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
  })
})

describe('博主帖标题栏来源状态 meta（x-bloggers 最近一次采集）', () => {
  const sourceMeta = (el: HTMLElement): HTMLElement | null =>
    el.querySelector<HTMLElement>('.blogger-panel .panel-h .meta')

  it('最近一次成功：显示成功与读者时区时间，标题与 meta 同处标题栏', async () => {
    const el = await renderPage({
      sourceHealthSources: [{ sourceId: 'x-bloggers', latestSuccessAt: '2026-12-25T06:17:00.000Z' }]
    })
    expect(sourceMeta(el)?.textContent).toBe('采集成功 12-25 06:17')
    const header = el.querySelector('.blogger-panel .panel-h')!
    expect(header.children[0]?.tagName).toBe('H2')
    expect(header.children[1]).toBe(sourceMeta(el))
  })

  it('最近一次失败：较晚的失败优先，不写原因、不写状态未知', async () => {
    const el = await renderPage({
      sourceHealthSources: [{
        sourceId: 'x-bloggers',
        latestSuccessAt: '2026-12-25T05:00:00.000Z',
        latestFailureAt: '2026-12-25T07:30:00.000Z'
      }]
    })
    const text = sourceMeta(el)?.textContent ?? ''
    expect(text).toBe('采集失败 12-25 07:30')
    expect(text).not.toContain('状态未知')
    expect(text).not.toContain('原因')
  })

  it('同一时刻按失败（不把失败说成成功）', async () => {
    const el = await renderPage({
      sourceHealthSources: [{
        sourceId: 'x-bloggers',
        latestSuccessAt: '2026-12-25T07:00:00.000Z',
        latestFailureAt: '2026-12-25T07:00:00.000Z'
      }]
    })
    expect(sourceMeta(el)?.textContent).toBe('采集失败 12-25 07:00')
  })

  it('尚未采集：来源存在但两个时刻都没有；不写成读不到', async () => {
    const el = await renderPage({ sourceHealthSources: [{ sourceId: 'x-bloggers' }] })
    expect(sourceMeta(el)?.textContent).toBe('尚未采集')
    expect(sourceMeta(el)?.textContent).not.toBe('采集状态没有读出来')
  })

  it('来源健康读不到：抛错或来源缺失都显示「采集状态没有读出来」，且不阻塞博主帖列表', async () => {
    const failed = await renderPage({ sourceHealth: 'unavailable' })
    expect(sourceMeta(failed)?.textContent).toBe('采集状态没有读出来')
    expect(sourceMeta(failed)?.textContent).not.toBe('尚未采集')
    expect(failed.querySelectorAll('.blogger-card').length).toBeGreaterThan(0)
    act(() => { root?.unmount() })
    root = null
    host = null
    const missing = await renderPage({ sourceHealthSources: [] })
    expect(sourceMeta(missing)?.textContent).toBe('采集状态没有读出来')
  })

  it('加载中不渲染 meta、不加 spinner 或占位，标题栏只剩标题', async () => {
    const el = await renderPage({ sourceHealth: 'pending' })
    expect(sourceMeta(el)).toBeNull()
    const header = el.querySelector('.blogger-panel .panel-h')!
    expect(header.children).toHaveLength(1)
    expect(header.children[0]?.tagName).toBe('H2')
    expect(header.querySelector('.loading-state')).toBeNull()
  })
})

describe('博主帖互动指标（第一阶段 5 项 + 详情采集于）', () => {
  type MetricsCounts = Readonly<Record<string, number>>
  function metricsOf(postId: string, counts: MetricsCounts, observedAt = '2026-12-25T06:17:00.000Z') {
    return {
      postKey: `x-post:${postId}`,
      latest: { observedAt, source: 'media' as const, counts },
      growthState: 'no-samples' as const
    }
  }

  it('卡片：正文之后、原帖之前渲染 5 项，无引用/无采集时刻/无增速、只读纯文本', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'm1', handle: 'EmberCN', text: '带计数的帖子',
        metrics: metricsOf('m1', { views: 19156, replies: 9, reposts: 0, likes: 10, bookmarks: 2, quotes: 7 })
      })])
    })
    const row = el.querySelector<HTMLElement>('.blogger-card .metrics-row')!
    expect(row).not.toBeNull()
    expect([...row.querySelectorAll('.metric')].map((node) => node.textContent)).toEqual([
      '浏览 19,156', '回复 9', '转发 0', '点赞 10', '收藏 2'
    ])
    expect(row.textContent).not.toContain('引用')
    expect(row.textContent).not.toContain('采集于')
    expect(row.textContent).not.toContain('增速')
    expect(row.querySelector('button, a, [role], [tabindex]')).toBeNull()
    expect(row.getAttribute('aria-live')).toBeNull()
    expect(el.querySelector('.blogger-card .blogger-text')?.textContent).toBe('带计数的帖子')
  })

  it('详情：5 项之后追加采集于，不显示增速；缺项不占位、真实 0 显示 0', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'm2', handle: 'EmberCN', text: '只有浏览和点赞',
        metrics: metricsOf('m2', { views: 0, likes: 0 })
      })])
    })
    await click(el.querySelector('.blogger-card .blogger-open'))
    const row = el.querySelector<HTMLElement>('.blogger-detail .metrics-row')!
    expect([...row.querySelectorAll('.metric')].map((node) => node.textContent)).toEqual([
      '浏览 0', '点赞 0', '采集于 12-25 06:17'
    ])
    expect(row.textContent).not.toContain('回复')
    expect(row.textContent).not.toContain('增速')
  })

  it('整排无值 / 旧记录无 metrics：卡片与详情都不渲染指标行和采集时刻', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({
        id: 'm3', handle: 'EmberCN', text: '空计数',
        metrics: metricsOf('m3', {})
      })])
    })
    expect(el.querySelector('.blogger-card .metrics-row')).toBeNull()
    await click(el.querySelector('.blogger-card .blogger-open'))
    expect(el.querySelector('.blogger-detail .metrics-row')).toBeNull()
  })

  it('旧记录无 metrics 字段：保持现状，不画空行', async () => {
    const el = await renderPage({
      bloggerFeed: bloggerFeedView([bloggerPost({ id: 'old', handle: 'EmberCN', text: '旧帖' })])
    })
    expect(el.querySelector('.blogger-card .metrics-row')).toBeNull()
    await click(el.querySelector('.blogger-card .blogger-open'))
    expect(el.querySelector('.blogger-detail .metrics-row')).toBeNull()
  })
})

describe('热点追踪当前榜淘汰与选中退出（2026-12-25）', () => {
  it('同 rank 换成另一话题：旧选中不继承，退出并回退当前首条可用新闻', async () => {
    const snapshot = { ...bazaarFixtureSnapshot, hotTopics: [...bazaarFixtureSnapshot.hotTopics] }
    const fixture = createBazaarFixtureClients({ snapshot })
    const screen = (active: boolean) => createElement(PageActivationProvider, {
      active,
      children: createElement(BazaarScreen, {
        client: fixture.client, boardClient: fixture.boardClient,
        squadClient: fixture.squadClient,
        resolveText: resolveZh, time: timeUtc
      })
    })
    const el = await renderElement(screen(true))
    const oldRank2 = snapshot.hotTopics.find((hot) => hot.rank === 2)!
    await click(el.querySelector('.hot-card[data-rank="2"]'))
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(oldRank2.tag)
    expect(el.querySelector('.hot-card[data-rank="2"]')?.getAttribute('aria-pressed')).toBe('true')

    snapshot.hotTopics = snapshot.hotTopics.map((hot) => hot.rank === 2
      ? { ...hot, tag: '新的同榜话题 D', url: 'https://www.binance.com/zh-CN/square/hashtag/new-d' }
      : hot)
    act(() => { root?.render(screen(false)) })
    await flush()
    act(() => { root?.render(screen(true)) })
    await flush()
    await flush()

    expect(el.querySelector('.hot-card[data-rank="2"]')?.textContent).toContain('新的同榜话题 D')
    expect(el.querySelector('.hot-card[data-rank="2"]')?.getAttribute('aria-pressed')).toBe('false')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(snapshot.news[0]!.title)
    expect(el.querySelector('.detail-body h3')?.textContent).not.toBe(oldRank2.tag)
  })
})
