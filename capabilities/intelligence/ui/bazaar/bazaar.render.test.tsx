// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { bazaarStaticSnapshot } from './bazaarStaticData'
import { BazaarPage, BazaarScreen } from './BazaarScreen'
import { BazaarSurface } from './BazaarSurface'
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

function renderElement(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  return host
}

function renderPage(busy?: boolean): HTMLDivElement {
  return renderElement(createElement(BazaarPage, {
    snapshot: bazaarStaticSnapshot,
    resolveText: resolveZh,
    time: timeUtc,
    ...(busy === undefined ? {} : { busy })
  }))
}

function click(el: Element | null | undefined): void {
  expect(el ?? null).not.toBeNull()
  act(() => { (el as HTMLElement).click() })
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
  testWindow.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('申猴 · 情报黑市 v2 静态还原', () => {
  it('默认按原稿 v1 就播忙碌动效：顶栏 BUSY、状态语、情报条 3.4s 轮播，且保留已定内容', () => {
    const el = renderPage()
    const pills = el.querySelectorAll('.top .pill')
    expect(pills).toHaveLength(4)
    expect(pills[0]?.textContent).toBe('BUSY · 班组在动')
    expect(pills[0]?.className).toContain('live')
    expect(pills[1]?.textContent).toBe('热点库 + 舆情库 · 真实抓取')
    expect(pills[2]?.className).toContain('warn')
    expect(pills[2]?.textContent).toBe('每条新新闻自动交给申猴')
    expect(el.querySelector('.brand h1')?.textContent).toContain('申猴 · 情报黑市')
    expect(el.querySelector('.brand .sub')?.textContent).toBe('观潮 / MacroBay · 7 个新闻源 · 热点另榜')

    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
    expect(el.querySelector('.hot-card .rank')?.textContent).toBe('#1')
    const hotMeta = el.querySelector('.hot-panel .meta')?.textContent ?? ''
    expect(hotMeta).toBe('抓取 2026-12-10 14:13 · 10 条 · 榜单已过期')
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
    expect(el.querySelector('.news-panel .meta')?.textContent).toBe('60 条 · 最新 12-22 13:42')

    // 默认选中最新一条有判读素材的舆情。
    const initial = bazaarStaticSnapshot.news.find((item) => item.analyzed)!
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(initial.title)
    const detail = el.querySelector('.detail-body')?.textContent ?? ''
    expect(detail).toContain('评分状态：仅完成收录，尚未评分。页面不补分数。')
    expect(detail).toContain('解读 · 事实')
    expect(detail).toContain('解读 · 市场影响')
    expect(detail).toContain('正文摘录（库内原文前 420 字，全文 4948 字）')
    expect(detail).toContain('原链接')
    expect(detail).toContain('为什么值得分析')
    expect(detail).toContain('量级 4/10')
    expect(detail).toContain('系统节点 是')
    expect(detail).toContain('市场敏感度 低')
    expect(detail).toContain('清单总分 15 = 4×1 + 2×1 + 2×0 + 2×0 + 3×3')
    expect(detail).toContain('谁最关心')
    expect(detail).toContain('经济影响')
    expect(detail).toContain('什么情况下这个看法会变')
    expect(detail).toContain('要不要转深评')
    expect(detail).not.toContain('班组流水线')
    expect(detail).not.toContain('极性')
    expect(detail).not.toContain('强度')

    // 默认忙碌：状态语、两位副手都在动、情报条 3.4s 轮播。
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴判读：')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['正在取数', '正在提炼'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('busy')
    const frontNews = el.querySelector('.slip.front .st')?.textContent
    expect(frontNews).toBe(bazaarStaticSnapshot.news[0]!.title)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarStaticSnapshot.hotTopics[0]!.tag)
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴盯热点')
    // 青尾 0ms 先出、墨尾 900ms 后才出字。
    act(() => { vi.advanceTimersByTime(45) })
    expect(el.querySelector('.dep.qing .term .ln')?.textContent ?? '').not.toBe('')
    expect(el.querySelectorAll('.dep.mo .term .ln')).toHaveLength(0)
    act(() => { vi.advanceTimersByTime(900) })
    expect(el.querySelectorAll('.dep.mo .term .ln').length).toBeGreaterThan(0)
  })

  it('内部 busy=false 仍可回到空闲静止（以后接真实任务信号用，界面无开关）', () => {
    const el = renderPage(false)
    expect(el.querySelector('.top .pill')?.textContent).toBe('IDLE · 空闲')
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴待命')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['待命', '待命'])
    expect([...el.querySelectorAll('.dep .term')].map((node) => node.textContent)).toEqual([
      '暂无进行中的任务',
      '暂无进行中的任务'
    ])
    expect(el.textContent).not.toContain('正在取数')
    expect(el.textContent).not.toContain('正在提炼')
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('idle')
    const front = el.querySelector('.slip.front .st')?.textContent
    act(() => { vi.advanceTimersByTime(7000) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(front)
  })

  it('点热点卡/舆情行换详情；窗口五档只筛列表、右栏保持原选', () => {
    const el = renderPage()
    const firstHot = el.querySelector('.hot-card')
    click(firstHot)
    const hotTitle = bazaarStaticSnapshot.hotTopics[0]!.tag
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(hotTitle)
    expect(el.querySelector('.detail-body .kicker')?.textContent).toBe('热点追踪 · 币安广场热榜 #1')
    expect(el.querySelector('.detail-body')?.textContent).toContain('解读')
    expect(el.querySelector('.detail-body a')?.getAttribute('href')).toBe(bazaarStaticSnapshot.hotTopics[0]!.url)
    expect(el.querySelector('.detail-body a')?.getAttribute('rel')).toBe('noreferrer')
    expect(el.querySelector('.hot-card')?.getAttribute('aria-pressed')).toBe('true')

    const target = bazaarStaticSnapshot.news.find((item) => !item.analyzed && item.bodyExcerpt !== '')!
    click([...el.querySelectorAll<HTMLButtonElement>('.news-item')].find((button) => button.dataset.id === target.id))
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(target.title)
    expect(el.querySelector('.detail-body')?.textContent).toContain('评分状态：仅完成收录，尚未评分。页面不补分数。')
    expect(el.querySelector('.detail-body')?.textContent).not.toContain('为什么值得分析')
    expect(el.querySelector('.detail-body')?.textContent).toContain('正文摘录（库内原文前')

    const selectedTitle = el.querySelector('.detail-body h3')?.textContent
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.filters button')]
    expect(buttons.map((button) => button.textContent)).toEqual(['最近 60 条', '1 小时', '4 小时', '24 小时', '7 天'])
    click(el.querySelector('.filters button[data-window="1h"]'))
    expect(el.querySelectorAll('.news-item')).toHaveLength(1)
    expect(el.querySelector('.filters button[data-window="1h"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(el.querySelector('.detail-body h3')?.textContent).toBe(selectedTitle)
    click(el.querySelector('.filters button[data-window="all"]'))
    expect(el.querySelectorAll('.news-item')).toHaveLength(60)
  })

  it('忙碌态只在 busy=true 时出现；减少动效时不轮播、终端整段静态输出，卸载后定时器清零', () => {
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
    const el = renderPage()
    expect(el.querySelector('.top .pill')?.textContent).toBe('BUSY · 班组在动')
    expect(el.querySelector('.monkey-status')?.textContent).toContain('申猴判读：')
    expect([...el.querySelectorAll('.dep .st')].map((node) => node.textContent)).toEqual(['正在取数', '正在提炼'])
    expect(el.querySelector('.mi-bazaar')?.getAttribute('data-task')).toBe('busy')
    expect(raf).not.toHaveBeenCalled()
    const frontTitle = el.querySelector('.slip.front .st')?.textContent
    expect(frontTitle).toBe(bazaarStaticSnapshot.news[0]!.title)
    expect([...el.querySelectorAll('.dep .term .ln')].length).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(7000) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(frontTitle)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('BazaarSurface：平台 SideDrawer 标题行 + 关闭键，设计 `.top` 在正文，正文同一份 BazaarScreen', () => {
    const onClose = vi.fn()
    const target = document.createElement('button')
    document.body.appendChild(target)
    const el = renderElement(createElement(BazaarSurface, { onClose, returnFocusTo: target }))
    expect(el.querySelector('.mi-bazaar--surface .side-drawer')).not.toBeNull()
    expect(el.querySelector('.side-drawer__header .top')).toBeNull()
    expect(el.querySelector('.side-drawer__header header')).toBeNull()
    expect(el.querySelector('.side-drawer__header')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .top')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.side-drawer__body .mi-bz-screen .main')).not.toBeNull()
    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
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

  it('青尾/墨尾是内联 SVG 小人；页面与抽屉/两屏同时挂载时 mask id 唯一，不再渲染旧 PNG 头像', () => {
    const el = renderElement(createElement('div', null,
      createElement(BazaarScreen, {
        snapshot: bazaarStaticSnapshot, resolveText: resolveZh, time: timeUtc
      }),
      createElement(BazaarSurface, { onClose: () => undefined })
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
})
