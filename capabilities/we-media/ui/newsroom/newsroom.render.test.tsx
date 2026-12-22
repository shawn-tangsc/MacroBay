// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { newsroomText } from '../../i18n/newsroomText'
import { NewsroomScreen } from './NewsroomScreen'
import { NewsroomSurface } from './NewsroomSurface'
import { resolveNewsroomKeyText } from './newsroomTextRuntime'
import { newsroomStaticSnapshot } from './newsroomStaticData'

/**
 * 巳蛇 · 新闻编辑部静态还原（22:48 v4）：真渲染守卫。
 *
 * 1. 22:48 设计四块（顶栏/舞台/中列三行/详情）+ 去演示字样后的结构；
 * 2. 候选卡/详情：入库 X/Y、提供方/类型、巳蛇初读、初读不写虚线卡、用户口头要求、图片/链接占位；
 * 3. 静态动画按设计的 3.6s 步进；卸载后定时器零残留；减少动效时不轮播/不打字；
 * 4. 文案表中英键集相等（产品表另有英文无中文守卫）。
 */
const originalMatchMedia = window.matchMedia
const originalGetContext = HTMLCanvasElement.prototype.getContext

function stubReducedMotion(matches: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
}

let host: HTMLDivElement | null = null
let root: Root | null = null
const resolveZh = (key: string, params?: Readonly<Record<string, string | number>>): string =>
  resolveNewsroomKeyText('zh-CN', key, params)

function renderElement(element: ReturnType<typeof createElement>): HTMLDivElement {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => { root?.render(element) })
  return host
}

function renderPage(): HTMLDivElement {
  return renderElement(createElement(NewsroomScreen, {
    snapshot: newsroomStaticSnapshot,
    resolveText: resolveZh
  }))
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
  window.matchMedia = originalMatchMedia
  HTMLCanvasElement.prototype.getContext = originalGetContext
})

describe('巳蛇 · 新闻编辑部静态还原（22:48）', () => {
  it('22:48 设计三块与静态数据在页面上，演示专用元素/字样不存在', () => {
    const el = renderPage()
    expect(el.querySelectorAll('.top .pill')).toHaveLength(3)
    expect(el.querySelector('.pill.warn')).toBeNull()
    expect(el.querySelector('.brand h1')?.textContent).toContain('巳蛇 · 新闻编辑部')
    expect(el.querySelector('.brand .sub')?.textContent).toBe('观潮 / MacroBay · 一单 11 棒发帖线')
    expect(el.querySelectorAll('.cand-panel')).toHaveLength(2)
    expect(el.querySelector('.cand-note')).toBeNull()
    expect(el.querySelectorAll('.cand')).toHaveLength(18)
    expect(el.querySelectorAll('.cand.rejected')).toHaveLength(2)
    expect(el.querySelectorAll('.cand-by')).toHaveLength(18)
    expect(el.querySelectorAll('.cand-intake')).toHaveLength(18)
    expect(el.querySelectorAll('.cand-intake .life')).toHaveLength(18)
    expect(el.querySelectorAll('.cand-ureq')).toHaveLength(9)
    expect(el.querySelectorAll('.cand-list .more')).toHaveLength(0)
    expect(el.querySelector('.filters')).toBeNull()
    expect(el.querySelectorAll('.hot-card')).toHaveLength(2)
    expect(el.querySelectorAll('.news-item')).toHaveLength(19)
    expect(el.querySelectorAll('.flow .step')).toHaveLength(11)
    expect(el.querySelector('.mat-panel .panel-h .meta')?.textContent).toBe('入库 8/9')
    expect(el.querySelector('.view-panel .panel-h .meta')?.textContent).toBe('入库 8/9')
    expect(el.querySelector('#matPool .cand .cand-by .who')?.textContent).toBe('申猴')
    expect(el.querySelector('#matPool .cand .cand-by .kind-tag')?.textContent).toBe('申猴抓到的新闻')
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('已发成帖 · published')
    expect(el.querySelector('#detail h3')?.textContent).toBe('卧槽，15 年没动的 1,000 枚 BTC 全转出了')
    const text = el.textContent ?? ''
    expect(text).not.toContain('当前忙碌动画所据帖')
    expect(text).not.toContain('演示')
    expect(text).not.toContain('设计演示占位')
    expect(text).not.toContain('导出里没有')
  })

  it('点候选观点：底部详情两列 + 初读块 + 积累说明；不显示用户口头要求/图片/来源摘录', () => {
    const el = renderPage()
    const viewCard = el.querySelector('#viewPool .cand')
    expect(viewCard).not.toBeNull()
    act(() => { (viewCard as HTMLButtonElement).click() })
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('候选观点 · 详情 · 尚未成帖')
    expect(el.querySelector('#detail .cd-text')?.textContent).toBe('转出不等于抛售')
    expect(el.querySelector('#detail .cd-top')?.textContent).toContain('观 01')
    expect(el.querySelector('#detail .cd-top')?.textContent).toContain('待巳蛇选')
    expect(el.querySelector('#detail .cd-top')?.textContent).toContain('池内第 1 / 9 条')
    expect(el.querySelector('#detail .detail-body')?.className).toContain('cand-detail')
    expect(el.querySelector('#detail .detail-body')?.className).toContain('is-view')
    expect(el.querySelectorAll('#detail .cd-kv')).toHaveLength(8)
    expect(el.querySelector('#detail .cd-intake')?.textContent).toContain('巳蛇初读 · 落库前')
    expect(el.querySelector('#detail .cd-intake')?.textContent).toContain('巳蛇 · 编辑部主任')
    expect(el.querySelector('#detail .cd-side')?.textContent).toContain('已入库积累 · 尚未进入在编订单')
    expect(el.querySelector('#detail .cd-intake')?.textContent).toContain('24 小时')
    expect(el.querySelectorAll('#detail .ci-flow span')).toHaveLength(4)
    expect(el.querySelector('#detail .cd-ureq')).toBeNull()
    expect(el.querySelector('#detail .cd-img-ph')).toBeNull()
    expect(el.querySelector('#detail .cd-link-ph')).toBeNull()
    expect(el.querySelector('#detail .flow')).toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('摘自已发')
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('池子说明')
    expect(el.querySelector('#detail')?.textContent ?? '').not.toContain('演示')
  })

  it('初读不写卡留池、虚线、状态词；详情判不写不入库 + 用户口头要求占位', () => {
    const el = renderPage()
    const rejectedCard = el.querySelector('#matPool .cand.rejected') as HTMLButtonElement | null
    expect(rejectedCard).not.toBeNull()
    expect(rejectedCard?.querySelector('.cand-st')?.textContent).toBe('初读不写')
    expect(rejectedCard?.querySelector('.cand-intake .w')?.textContent).toBe('不写')
    act(() => { rejectedCard?.click() })
    expect(el.querySelector('#detail .cd-st')?.textContent).toBe('初读不写')
    expect(el.querySelector('#detail .cd-text')?.textContent).toContain('俄罗斯地方执法')
    expect(el.querySelector('#detail .cd-side')?.textContent).toContain('初读判不写 · 不入库')
    expect(el.querySelector('#detail .ci-flow .no')?.textContent).toBe('判不写 · 不入库')
    expect(el.querySelector('#detail .w-tag.no')?.textContent).toBe('不写')
    expect(el.querySelector('#detail .cd-intake')?.textContent).not.toContain('演示时长')
    expect(el.querySelector('#detail .cd-ureq')).not.toBeNull()
    expect(el.querySelector('#detail .ureq-ph')?.textContent).toContain('未记录用户口头要求')
  })

  it('用户类候选：图片/链接占位块可显示，来源与提供方/类型正确', () => {
    const el = renderPage()
    const cards = Array.from(el.querySelectorAll('#matPool .cand'))
    const imageCard = cards[4] as HTMLButtonElement | undefined
    const linkCard = cards[2] as HTMLButtonElement | undefined
    expect(imageCard?.querySelector('.cand-ureq')).not.toBeNull()
    expect(linkCard?.querySelector('.cand-ureq')).not.toBeNull()
    act(() => { imageCard?.click() })
    expect(el.querySelector('#detail .cd-img-ph')?.textContent).toContain('图片未提供')
    expect(el.querySelector('#detail .cd-ureq')).not.toBeNull()
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('用户在网上看到的图')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('Binance')
    act(() => { linkCard?.click() })
    expect(el.querySelector('#detail .cd-link-ph')?.textContent).toContain('链接未提供')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('用户在网上看到的博客链接')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('渣打这篇研报（币安广场转述）')
  })

  it('在编空稿不编造；已发含申猴群名在列表与详情都不显示；已发 kicker 无演示后缀', () => {
    const el = renderPage()
    const writing = el.querySelector('#writingGrid .hot-card')
    act(() => { (writing as HTMLButtonElement).click() })
    expect(el.querySelector('#detail h3')?.textContent).toBe('标题尚未写出')
    expect(el.querySelector('#detail')?.textContent ?? '').toContain('库内该单标题与正文均为空')

    const rows = Array.from(el.querySelectorAll('#pubList .news-item'))
    const target = rows.find((row) => (row.textContent ?? '').includes('150 万枚 ETH 在排队'))
    expect(target).toBeDefined()
    expect(target?.textContent ?? '').not.toContain('申猴')
    act(() => { (target as HTMLButtonElement).click() })
    expect(el.querySelector('#detail .kicker')?.textContent).toBe('已发成帖 · published')
    expect(el.querySelector('#detail .detail-chips')?.textContent ?? '').not.toContain('申猴')
    expect(el.querySelector('#detail .step.on')).toBeNull()
  })

  it('静态动画按 3.6s 步进；卸载后定时器零残留', () => {
    const el = renderPage()
    expect(el.querySelector('.hc-step')?.textContent).toBe('【初判】1/11')
    expect(el.querySelector('.step.on .sid')?.textContent).toBe('【初判】')
    act(() => { vi.advanceTimersByTime(3600) })
    expect(el.querySelector('.hc-step')?.textContent).toBe('【素材单】2/11')
    expect(el.querySelector('.step.on .sid')?.textContent).toBe('【素材单】')
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('减少动效：不轮播、不打字、不显示光标；时钟仍更新，卸载后无残留', () => {
    stubReducedMotion(true)
    const el = renderPage()
    expect(el.querySelector('.ws-lines .caret')).toBeNull()
    const before = el.querySelector('.hc-step')?.textContent
    act(() => { vi.advanceTimersByTime(7200) })
    expect(el.querySelector('.hc-step')?.textContent).toBe(before)
    expect(el.querySelector('.step.on .sid')?.textContent).toBe('【初判】')
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
  })

  it('文案表两语键集相等且无空句子', () => {
    const flatten = (node: unknown, prefix = ''): string[] => {
      if (typeof node === 'string') return [prefix]
      if (node === null || typeof node !== 'object') return []
      return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
        flatten(value, prefix === '' ? key : `${prefix}.${key}`))
    }
    const zh = flatten(newsroomText['zh-CN']).sort()
    const en = flatten(newsroomText['en-US']).sort()
    expect(en).toEqual(zh)
    const values = (node: unknown): string[] => {
      if (typeof node === 'string') return [node]
      if (node === null || typeof node !== 'object') return []
      return Object.values(node as Record<string, unknown>).flatMap(values)
    }
    expect(values(newsroomText['zh-CN']).every((value) => value.trim() !== '')).toBe(true)
    expect(values(newsroomText['en-US']).every((value) => value.trim() !== '')).toBe(true)
  })

  it('NewsroomSurface：SideDrawer 壳 + 设计顶栏进 headerSlot + 正文同一份 NewsroomBody，关闭回调用宿主回调', () => {
    const onClose = vi.fn()
    const target = document.createElement('button')
    document.body.appendChild(target)
    const el = renderElement(createElement(NewsroomSurface, { onClose, returnFocusTo: target }))
    expect(el.querySelector('.we-newsroom--surface')).not.toBeNull()
    expect(el.querySelector('.side-drawer')).not.toBeNull()
    expect(el.querySelector('.side-drawer__header .top')?.textContent ?? '').toContain('巳蛇 · 新闻编辑部')
    expect(el.querySelector('.side-drawer__body > .we-nr-body .main')).not.toBeNull()
    expect(el.querySelectorAll('.cand-panel')).toHaveLength(2)
    const close = el.querySelector('.side-drawer__controls button')
    expect(close).not.toBeNull()
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    act(() => { root?.unmount() })
    root = null
    expect(vi.getTimerCount()).toBe(0)
    target.remove()
  })
})
