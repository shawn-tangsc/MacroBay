// @vitest-environment happy-dom
/**
 * 复核修改的定向判据：隐藏页签暂停、忙态热点状态、情报条离场节点复用、打字机首拍/900ms/45ms、
 * SVG 几何/抽屉头形态、热点空串解读回退巡榜。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageActivationProvider } from '@platform/ui/shell/PageActivationContext'

import { bazaarStaticSnapshot } from './bazaarStaticData'
import { BazaarPage, BazaarScreen } from './BazaarScreen'
import { BazaarPageEntry } from './BazaarPageEntry'
import { BazaarTopBar } from './BazaarTopBar'
import { BazaarSurface } from './BazaarSurface'
import { DeputyTerminal } from './DeputyTerminal'
import { DetailPanel } from './DetailPanel'
import { resolveBazaarKeyText } from './bazaarTextRuntime'
import { makeBazaarTime } from './bazaarTime'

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

function renderElement(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  return host
}

function pageElement(busy = false): ReturnType<typeof createElement> {
  return createElement(BazaarPage, {
    snapshot: bazaarStaticSnapshot, resolveText: resolveZh, time: timeUtc, busy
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
  it('隐藏页签（usePageActive=false）时顶栏时钟/粒子网/打字机/轮播全停；切回活动页签恢复', () => {
    const raf = vi.fn((_cb: FrameRequestCallback) => 1)
    const caf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    vi.stubGlobal('cancelAnimationFrame', caf)
    HTMLCanvasElement.prototype.getContext = (() => fakeCanvasContext()) as unknown as typeof HTMLCanvasElement.prototype.getContext

    const screen = (active: boolean): ReturnType<typeof createElement> => createElement(PageActivationProvider, {
      active,
      children: createElement(BazaarScreen, {
        snapshot: bazaarStaticSnapshot, resolveText: resolveZh, time: timeUtc, includeTopBar: true
      })
    })
    const el = renderElement(screen(false))
    const frontTitle = el.querySelector('.slip.front .st')?.textContent
    const clock = el.querySelector('.top .pill:last-child')?.textContent
    expect(frontTitle).toBe(bazaarStaticSnapshot.news[0]!.title)
    expect(vi.getTimerCount()).toBe(0)
    expect(raf).not.toHaveBeenCalled()
    expect(el.querySelectorAll('.dep .term .caret')).toHaveLength(0)

    act(() => { vi.advanceTimersByTime(7000) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(frontTitle)
    expect(el.querySelector('.top .pill:last-child')?.textContent).toBe(clock)
    expect(raf).not.toHaveBeenCalled()

    act(() => {
      root?.render(screen(true))
    })
    expect(raf).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarStaticSnapshot.hotTopics[0]!.tag)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('忙态热点状态语剥前导 #（复用同一文案口径，不出现 ##）', () => {
    const el = renderElement(pageElement(true))
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    const status = el.querySelector('.monkey-status span:last-child')?.textContent ?? ''
    const tag = bazaarStaticSnapshot.hotTopics[0]!.tag
    expect(status).toBe(`申猴盯热点 #1：${tag.replace(/^#/u, '')}`)
    expect(status).not.toContain('##')
  })

  it('忙态连推 6×3400ms：热点 4 行 mo 切到未判读新闻 1 行不越界崩溃（按条目标识重挂）', () => {
    const el = renderElement(pageElement(true))
    for (let step = 0; step < 5; step += 1) {
      act(() => { vi.advanceTimersByTime(3400) })
    }
    expect(el.querySelector('.slip.front')?.classList.contains('hot')).toBe(true)
    act(() => { vi.advanceTimersByTime(2300) })
    expect(el.querySelectorAll('.dep.mo .term .ln')).toHaveLength(4)
    act(() => { vi.advanceTimersByTime(1100) })
    const sortedNews = [...bazaarStaticSnapshot.news].sort((left, right) =>
      left.publishedAt < right.publishedAt ? 1 : left.publishedAt > right.publishedAt ? -1 : 0)
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(sortedNews[3]?.title)
    act(() => { vi.advanceTimersByTime(1000) })
    const moLines = el.querySelectorAll('.dep.mo .term .ln')
    expect(moLines).toHaveLength(1)
    expect(moLines[0]?.textContent).toContain('→ 申猴终审')
  })

  it('情报条离场过渡复用旧 front 节点/key（同一 DOM 节点从 front 换成 out），650ms 后移除', () => {
    const el = renderElement(pageElement(true))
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

  it('单条情报条（deckItems.length===1）离场/进场 key 唯一（transition id），两节点并存', () => {
    const single = {
      ...bazaarStaticSnapshot,
      hotTopics: [],
      news: [bazaarStaticSnapshot.news[0]!]
    }
    const el = renderElement(createElement(BazaarPage, {
      snapshot: single, resolveText: resolveZh, time: timeUtc, busy: true, topBarAs: 'div'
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

  it('打字机：首拍前不画 label/caret；墨尾 900ms 延迟前为空；45ms 每拍前进 3 字；完成一行下一次拍才画下一行', () => {
    const lines = [
      { label: 'L', value: 'abcdef' },
      { label: 'M', value: 'ghij' }
    ]
    const resolveText = (key: string): string => (key.endsWith('separator') ? '：' : key)
    const el = renderElement(createElement(DeputyTerminal, {
      who: 'mo', name: '墨尾', role: '', status: '', idle: false, title: '',
      lines, animate: true, delayMs: 900, resolveText
    }))
    const term = el.querySelector('.term')!
    expect(term.querySelectorAll('.ln')).toHaveLength(0)
    expect(term.querySelector('.caret')).toBeNull()

    act(() => { vi.advanceTimersByTime(899) })
    expect(term.querySelectorAll('.ln')).toHaveLength(0)

    act(() => { vi.advanceTimersByTime(1) })
    expect(term.querySelectorAll('.ln')).toHaveLength(1)
    expect(term.textContent).toBe('L：abc')
    expect(term.querySelector('.caret')).not.toBeNull()

    act(() => { vi.advanceTimersByTime(44) })
    expect(term.textContent).toBe('L：abc')
    act(() => { vi.advanceTimersByTime(1) })
    expect(term.querySelectorAll('.ln')).toHaveLength(1)
    expect(term.textContent).toBe('L：abcdef')
    expect(term.querySelector('.caret')).toBeNull()

    act(() => { vi.advanceTimersByTime(45) })
    expect(term.querySelectorAll('.ln')).toHaveLength(2)
    expect(term.textContent).toBe('L：abcdefM：ghi')
    expect(term.querySelector('.caret')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(45) })
    expect(term.textContent).toBe('L：abcdefM：ghij')
    expect(term.querySelector('.caret')).toBeNull()
  })

  it('热点解读为空串时回退最新巡榜（不是只认 null）', () => {
    const snapshot = {
      ...bazaarStaticSnapshot,
      hotTopics: bazaarStaticSnapshot.hotTopics.map((hot, index) => index === 0 ? { ...hot, interpretation: '' } : hot),
      patrol: [{ ...bazaarStaticSnapshot.patrol[0]!, interpretation: '巡榜兜底解读' }]
    }
    const el = renderElement(createElement(DetailPanel, {
      snapshot, selection: { kind: 'hot', rank: 1 }, resolveText: resolveZh, time: timeUtc
    }))
    expect(el.textContent).toContain('巡榜兜底解读')
    expect(el.textContent).not.toContain('（本条暂无解读）')
    act(() => {
      root?.render(createElement(DetailPanel, {
        snapshot: { ...snapshot, patrol: [{ ...snapshot.patrol[0]!, interpretation: '' }] },
        selection: { kind: 'hot', rank: 1 },
        resolveText: resolveZh,
        time: timeUtc
      }))
    })
    expect(el.textContent).toContain('（本条暂无解读）')
  })

  it('BazaarPageEntry 零 prop 走同一 BazaarScreen（页面形态）；TopBar 支持 as="div" 避免嵌套 header', () => {
    const el = renderElement(createElement(BazaarPageEntry))
    expect(el.querySelector('.mi-bazaar.mi-bazaar-page')).not.toBeNull()
    expect(el.querySelector('.top')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(el.querySelector('.top .pill')?.textContent).toBe('BUSY · 班组在动')
    expect(el.querySelectorAll('.hot-card')).toHaveLength(10)
    expect(el.querySelector('.mi-bazaar-page')?.getAttribute('data-task')).toBe('busy')
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(3400) })
    expect(el.querySelector('.slip.front .st')?.textContent).toBe(bazaarStaticSnapshot.hotTopics[0]!.tag)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
    const bar = renderElement(createElement(BazaarTopBar, {
      busy: false, resolveText: resolveZh, time: timeUtc, as: 'div'
    }))
    expect(bar.querySelector('header')).toBeNull()
    expect(bar.querySelector('div.top')).not.toBeNull()
  })

  it('抽屉平台标题行/关闭键走 bz 暗色 token；抽屉品牌标题降为非 heading，页面保留 h1；两入口 top 用 div', () => {
    const surface = renderElement(createElement(BazaarSurface, { onClose: () => undefined }))
    expect(surface.querySelector('.mi-bazaar--surface')?.getAttribute('data-task')).toBe('busy')
    expect(surface.querySelector('.side-drawer__body .top .pill')?.textContent).toBe('BUSY · 班组在动')
    expect(surface.querySelector('.side-drawer__header h2')?.textContent ?? '').toContain('申猴 · 情报黑市')
    expect(surface.querySelector('.side-drawer__body .brand h1')).toBeNull()
    expect(surface.querySelector('.side-drawer__body .brand .brand-title')?.tagName).toBe('DIV')
    expect(surface.querySelector('.side-drawer__body .top')?.tagName).toBe('DIV')
    act(() => { root?.unmount() })
    root = null
    const page = renderElement(createElement(BazaarPageEntry))
    expect(page.querySelector('.brand .brand-title')?.tagName).toBe('H1')
    expect(page.querySelector('.top')?.tagName).toBe('DIV')
  })

  it('深读枚举 yes/no/unanswered 映射成读者词（中英对应），不把枚举原码上屏', () => {
    const target = bazaarStaticSnapshot.news.find((item) => item.analyzed)!
    const withDeepRead = (value: string | null) => ({
      ...bazaarStaticSnapshot,
      news: bazaarStaticSnapshot.news.map((item) => item.id === target.id ? { ...item, deepRead: value } : item)
    })
    const renderDetail = (snapshot: typeof bazaarStaticSnapshot, resolve: typeof resolveZh): string => {
      act(() => {
        root?.render(createElement(DetailPanel, {
          snapshot, selection: { kind: 'news', id: target.id }, resolveText: resolve, time: timeUtc
        }))
      })
      return host?.textContent ?? ''
    }
    renderElement(createElement('div'))
    const yesEn = renderDetail(withDeepRead('yes'), resolveEn)
    expect(yesEn).toContain('Deep read Yes')
    expect(yesEn).not.toContain('Deep read yes')
    const noZh = renderDetail(withDeepRead('no'), resolveZh)
    expect(noZh).toContain('深读 否')
    expect(noZh).not.toContain('深读 no')
    const unansweredEn = renderDetail(withDeepRead('unanswered'), resolveEn)
    expect(unansweredEn).toContain('Deep read Not answered')
    const unknownEn = renderDetail(withDeepRead('maybe'), resolveEn)
    expect(unknownEn).not.toContain('Deep read')
    const missing = renderDetail(withDeepRead(null), resolveEn)
    expect(missing).not.toContain('Deep read')
  })
})
