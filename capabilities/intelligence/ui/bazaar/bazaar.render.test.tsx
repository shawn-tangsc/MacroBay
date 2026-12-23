// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { bazaarFixtureSnapshot } from './bazaarFixtureData'
import { createBazaarFixtureClients } from './bazaar.fixtures'
import type { NewsSentimentAutoAnalysisView } from '../../news-sentiment/newsSentimentAutoAnalysis'
import type { BloggerFeedView } from '../../contracts/bloggerPosts'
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
  const { client, boardClient, bloggerClient } = createBazaarFixtureClients(options)
  return renderElement(createElement(BazaarPage, {
    client, boardClient, bloggerClient,
    resolveText: resolveZh,
    time: timeUtc
  }))
}

async function click(el: Element | null | undefined): Promise<void> {
  expect(el ?? null).not.toBeNull()
  act(() => { (el as HTMLElement).click() })
  await flush()
}

/** happy-dom 没有布局：按卡片 id 注入「3 行 clamp 下是否溢出」的实测尺寸。 */
let clippedBloggerIds: readonly string[] = []
function stubBloggerOverflow(ids: readonly string[]): void {
  clippedBloggerIds = ids
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      const id = this.classList.contains('blogger-text')
        ? (this.closest('.blogger-card') as HTMLElement | null)?.dataset.bloggerId
        : undefined
      return id !== undefined && clippedBloggerIds.includes(id) ? 80 : 40
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('blogger-text') ? 40 : 0
    }
  })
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
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight
  clippedBloggerIds = []
})

describe('申猴 · 情报黑市 v2 静态还原', () => {
  it('默认按原稿 v1 就播忙碌动效：顶栏 BUSY、状态语、情报条 3.4s 轮播，且保留已定内容', async () => {
    const el = await renderPage()
    const pills = el.querySelectorAll('.top .pill')
    expect(pills).toHaveLength(1)
    expect(pills[0]?.textContent).toBe('BUSY · 班组在动')
    expect(pills[0]?.className).toContain('live')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('真实抓取')
    expect(el.querySelector('.top')?.textContent ?? '').not.toContain('自动交给申猴')
    expect(el.querySelector('.brand h1')?.textContent).toContain('申猴 · 情报黑市')
    expect(el.querySelector('.brand .sub')?.textContent).toBe('观潮 / MacroBay · 8 个新闻源 · 热点另榜')

    expect(el.querySelectorAll('.hot-card')).toHaveLength(5)
    expect(el.querySelector('.hot-card .rank')?.textContent).toBe('#1')
    const hotMeta = el.querySelector('.hot-panel .meta')?.textContent ?? ''
    expect(hotMeta).toBe('抓取 2026-12-10 14:13 · 5 条 · 榜单已过期')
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

    // 默认忙碌：状态语、两位副手都在动、情报条 3.4s 轮播。
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴判读：')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['正在取数', '正在提炼'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('busy')
    const frontNews = el.querySelector('.slip.front .st')?.textContent
    expect(frontNews).toBe(bazaarFixtureSnapshot.news[0]!.title)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴盯热点')
    // 副手卡不再有终端文字区，也没有打字机定时器。
    expect(el.querySelectorAll('.dep .term')).toHaveLength(0)
  })

  it('无 idle 分支：开页即忙碌，源码与文案表里没有空闲键', async () => {
    const el = await renderPage()
    expect(el.textContent).not.toContain('IDLE')
    expect(el.textContent).not.toContain('申猴待命')
    expect(el.textContent).not.toContain('暂无进行中的任务')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['正在取数', '正在提炼'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('busy')
  })

  it('顶栏无时钟/无描述 tag：只渲染状态一枚，组件不启动计时器', async () => {
    const barHost = await renderElement(createElement(BazaarTopBar, { resolveText: resolveZh, as: 'div' }))
    expect(barHost.querySelectorAll('.pill')).toHaveLength(1)
    expect(barHost.querySelector('.pill')?.textContent).toBe('BUSY · 班组在动')
    expect(barHost.querySelector('.pills')?.children).toHaveLength(1)
    expect(barHost.querySelector('.pills .icon-button')).toBeNull()
    expect(barHost.querySelector('.top')?.textContent ?? '').not.toContain('真实抓取')
    expect(barHost.querySelector('.top')?.textContent ?? '').not.toContain('自动交给申猴')
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(5000) })
    expect(barHost.querySelector('.pill')?.textContent).toBe('BUSY · 班组在动')
  })

  it('页面形态右上角设置入口：BUSY 后一枚平台 IconButton（22×22/字形 14），点击调回调一次；抽屉没有齿轮', async () => {
    const onOpen = vi.fn()
    const barHost = await renderElement(createElement(BazaarTopBar, {
      resolveText: resolveZh, as: 'div', onOpenSettings: onOpen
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
      bloggerClient: fixture.bloggerClient
    }))
    expect(surface.querySelector('.side-drawer__body .top .pills')).not.toBeNull()
    expect(surface.querySelector('.side-drawer__body .top .pills')?.children).toHaveLength(1)
    expect(surface.querySelector('.side-drawer__body .top .pills .icon-button')).toBeNull()
  })

  it('页面形态设置入口中英：aria 与 tooltip 同键同文（英文 Intelligence settings）', async () => {
    const resolveEn = (key: string, params?: Readonly<Record<string, string | number>>): string =>
      resolveBazaarKeyText('en-US', key, params)
    const barHost = await renderElement(createElement(BazaarTopBar, {
      resolveText: resolveEn, as: 'div', onOpenSettings: () => undefined
    }))
    expect(barHost.querySelector('.brand .sub')?.textContent)
      .toBe('MacroBay · 8 news sources · hot topics on a separate board')
    expect(barHost.querySelector('button.icon-button')?.getAttribute('aria-label')).toBe('Intelligence settings')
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

  it('v3 紧凑版：热点只画 rank 1–5，卡面只留排名/讨论/重要性/标题，事件类与币种涨跌不上卡', async () => {
    const el = await renderPage()
    const cards = [...el.querySelectorAll<HTMLButtonElement>('.hot-card')]
    expect(cards.map((card) => card.dataset.rank)).toEqual(['1', '2', '3', '4', '5'])
    const first = cards[0]!
    expect(first.getAttribute('title')).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    expect(first.querySelector('.toprow .rank')?.textContent).toBe('#1')
    expect(first.querySelector('.toprow .disc')?.textContent).toBe('讨论 417')
    expect(first.querySelector('.toprow .imp')?.textContent).toBe('重要性 4')
    expect(first.querySelector('.title')?.textContent).toBe(bazaarFixtureSnapshot.hotTopics[0]!.tag)
    expect(first.querySelector('.kind')).toBeNull()
    expect(first.querySelector('.foot')).toBeNull()
    expect(first.textContent).not.toContain('宏观数据发布')
    expect(el.querySelector('.hot-panel .meta')?.textContent).toBe('抓取 2026-12-10 14:13 · 5 条 · 榜单已过期')
    // 第 5 张与其它卡同宽、只落左格：网格里只有 5 张真卡，不补占位元素。
    const grid = el.querySelector('.hot-grid')
    expect(grid?.children).toHaveLength(5)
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

  it('博主帖块：卡片只有 @handle/时间/正文/展开收起/原帖，无评分或分析字段；展开后显示截断提示', async () => {
    // 第 2 条按实际布局被 3 行截断，第 1 条放得下。
    stubBloggerOverflow(['x-post-fixture-2'])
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
    expect(first.querySelector('.blogger-toggle')).toBeNull()
    const link = first.querySelector('a.blogger-link')
    expect(link?.textContent).toBe('原帖')
    expect(link?.getAttribute('href')).toBe('https://x.com/market_analyst/status/1')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noreferrer')

    const second = cards[1]!
    const toggle = second.querySelector<HTMLButtonElement>('.blogger-toggle')!
    expect(toggle.textContent).toBe('展开全文')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(second.classList.contains('expanded')).toBe(false)
    expect(second.querySelector('.blogger-truncated')).toBeNull()
    await click(toggle)
    expect(second.classList.contains('expanded')).toBe(true)
    expect(second.querySelector('.blogger-toggle')?.textContent).toBe('收起')
    expect(second.querySelector('.blogger-toggle')?.getAttribute('aria-expanded')).toBe('true')
    expect(second.querySelector('.blogger-truncated')?.textContent).toBe('只显示前 8000 字')
    await click(second.querySelector('.blogger-toggle'))
    expect(second.classList.contains('expanded')).toBe(false)
    expect(second.querySelector('.blogger-toggle')?.textContent).toBe('展开全文')

    for (const forbidden of ['.badge-kind', '.analysis-tag', '.mag-stat', '.chip', '.analysis-card']) {
      expect(panel.querySelector(forbidden), forbidden).toBeNull()
    }
    expect(el.querySelector('.news-list .blogger-card')).toBeNull()
  })

  it('博主帖展开后，整屏轮播定时重渲染不把展开状态冲掉', async () => {
    stubBloggerOverflow(['x-post-fixture-2'])
    const el = await renderPage()
    const second = el.querySelectorAll<HTMLElement>('.blogger-card')[1]!
    const toggle = second.querySelector<HTMLButtonElement>('.blogger-toggle')!
    await click(toggle)
    expect(second.classList.contains('expanded')).toBe(true)

    // 轮播 3.4s 一跳，推过两跳触发整屏重渲染；展开态、文案、aria 都保留。
    act(() => { vi.advanceTimersByTime(7000) })
    await flush()
    expect(second.classList.contains('expanded')).toBe(true)
    expect(second.querySelector('.blogger-toggle')?.textContent).toBe('收起')
    expect(second.querySelector('.blogger-toggle')?.getAttribute('aria-expanded')).toBe('true')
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

  it('情报条轮播只用前 5 条热点（第 6 条起不上屏）', async () => {
    const el = await renderPage()
    const shown = new Set<string>()
    // 5 条热点与 60 条舆情交替：推进 12 拍会经过全部 5 条热点；若仍放入 10 条，第 11 拍就是热榜第 6 条。
    for (let tick = 0; tick < 12; tick += 1) {
      act(() => { vi.advanceTimersByTime(3400) })
      const front = el.querySelector('.slip.front .st')?.textContent
      if (front !== undefined && front !== null) shown.add(front)
    }
    for (const hot of bazaarFixtureSnapshot.hotTopics.slice(0, 5)) {
      expect(shown.has(hot.tag)).toBe(true)
    }
    expect(shown.has(bazaarFixtureSnapshot.hotTopics[5]!.tag)).toBe(false)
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
    expect(el.querySelector('.top .pill')?.textContent).toBe('BUSY · 班组在动')
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴判读：')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['正在取数', '正在提炼'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('busy')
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
      bloggerClient: fixture.bloggerClient
    }))
    expect(el.querySelector('.mi-bazaar--surface .side-drawer')).not.toBeNull()
    expect(el.querySelector('.side-drawer__header .top')).toBeNull()
    expect(el.querySelector('.side-drawer__header header')).toBeNull()
    expect(el.querySelector('.side-drawer__header')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .top')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .mi-bz-screen .main')).not.toBeNull()
    expect(el.querySelectorAll('.hot-card')).toHaveLength(5)
    expect(el.querySelector('.mi-bazaar--surface')?.getAttribute('data-task')).toBe('busy')
    expect(el.querySelector('.side-drawer__body .top .pill')?.textContent).toBe('BUSY · 班组在动')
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
        resolveText: resolveZh, time: timeUtc
      }),
      createElement(BazaarSurface, {
        onClose: () => undefined, client: fixture.client, boardClient: fixture.boardClient,
        bloggerClient: fixture.bloggerClient
      })
    ))
    expect(el.querySelectorAll('img.badge')).toHaveLength(0)
    const badges = [...el.querySelectorAll<SVGSVGElement>('svg.badge')]
    expect(badges).toHaveLength(4)
    for (const badge of badges) {
      expect(badge.getAttribute('viewBox')).toBe('0 0 100 100')
      expect(badge.getAttribute('fill')).toBe('currentColor')
      expect(badge.getAttribute('aria-hidden')).toBe('true')
    }
    const maskIds = [...el.querySelectorAll('svg.badge mask')].map((mask) => mask.getAttribute('id'))
    expect(maskIds).toHaveLength(4)
    expect(new Set(maskIds).size).toBe(4)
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
    const meters = [...el.querySelectorAll('.dep .meter > i')]
    expect(badges).toHaveLength(2)
    const rafCallsBefore = raf.mock.calls.length
    const cafCallsBefore = caf.mock.calls.length

    act(() => { vi.advanceTimersByTime(3400) })

    const badgesAfter = [...el.querySelectorAll('svg.badge')]
    expect(badgesAfter).toHaveLength(2)
    expect(badgesAfter[0]).toBe(badges[0])
    expect(badgesAfter[1]).toBe(badges[1])
    const depsAfter = [...el.querySelectorAll('.dep')]
    expect(depsAfter[0]).toBe(deps[0])
    expect(depsAfter[1]).toBe(deps[1])
    const dotsAfter = [...el.querySelectorAll('.dep .st i')]
    expect(dotsAfter[0]).toBe(statusDots[0])
    expect(dotsAfter[1]).toBe(statusDots[1])
    const metersAfter = [...el.querySelectorAll('.dep .meter > i')]
    expect(metersAfter[0]).toBe(meters[0])
    expect(metersAfter[1]).toBe(meters[1])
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
      client, boardClient, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelector('.news-list .loading-state')).not.toBeNull()
    expect(el.querySelector('.hot-grid .loading-state')).not.toBeNull()
    expect(el.querySelector('.detail .loading-state')).not.toBeNull()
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
      resolveText: resolveZh, time: timeUtc
    }))
    expect(hot.querySelector('.hot-grid')?.textContent).not.toContain('Square hot topics board response is malformed.')
    expect(hot.querySelector('.hot-grid')?.textContent).toContain(resolveStateViewText('zh-CN', 'ui.state.error.reason.unreadable'))
  })

  it('读失败把脱敏后的实际原因传进 {reason}（列表/热点/详情/分析/巡榜）', async () => {
    const fixture = createBazaarFixtureClients()
    const listFailed = await renderElement(createElement(BazaarPage, {
      client: { ...fixture.client, query: async () => { throw new Error('news database locked') } },
      boardClient: fixture.boardClient,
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
      resolveText: resolveZh, time: timeUtc
    }))
    await click(patrolFailed.querySelector('.hot-card'))
    expect(patrolFailed.querySelector('.detail-body')?.textContent).toContain('patrol read failed')
  })

  it('两列都无可选项：读失败用 nothingReadable，读成功确实为空才用 noSelectable', async () => {
    const unreadable = await renderPage({ listState: 'unavailable', hotState: 'unavailable' })
    expect(unreadable.querySelector('.detail-empty')?.textContent).toBe('热点或舆情没有读出来，暂时没有可看的条目')
    expect(unreadable.querySelector('.detail-empty')?.textContent).not.toContain('暂无可查看')
    act(() => { root?.unmount() })
    root = null

    const emptySnapshot = { ...bazaarFixtureSnapshot, news: [], hotTopics: [] }
    const empty = await renderPage({ snapshot: emptySnapshot })
    expect(empty.querySelector('.detail-empty')?.textContent).toBe('暂无可查看的热点或舆情')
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
      client, boardClient: fixture.boardClient, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.querySelector('.news-list [data-state="error"]')).toBeNull()
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
  })
})
