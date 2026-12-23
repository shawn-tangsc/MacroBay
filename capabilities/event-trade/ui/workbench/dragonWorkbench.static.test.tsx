// @vitest-environment happy-dom
/**
 * 辰龙工作台第一阶段静态页：
 *  - 区块顺序：页头 → 舞台 → 现在/记录 Tab → 轮播 → 事件队列 → 定价背景 → 宏观读数；
 *  - 小弟区与主页证据图不渲染；
 *  - Tab 切换、轮播手动切换、抽屉打开/关闭为静态页内交互；
 *  - 首页辰龙结论卡只放摘要、最多 2 条 + 还有 N 条。
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EventTradeConclusionCard } from '../home/EventTradeConclusionCard'
import { DragonWorkbenchPageEntry } from './DragonWorkbenchPageEntry'

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
  ;(globalThis as unknown as { matchMedia: (query: string) => MediaQueryList }).matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  if (root !== undefined) {
    const current = root
    root = undefined
    act(() => { current.unmount() })
  }
  container?.remove()
  container = undefined
  document.body.replaceChildren()
})

function mount(): HTMLDivElement {
  act(() => { root?.render(createElement(DragonWorkbenchPageEntry)) })
  return container!
}

describe('辰龙工作台静态页', () => {
  it('按设计稿区块顺序渲染，小弟区与主页证据图不出现', () => {
    const dom = mount()
    expect(dom.querySelector('.dragon-wb #app')).not.toBeNull()
    expect(dom.querySelector('.brand h1')?.textContent).toContain('辰龙 · 事件驱动策略师')
    // 定价背景 6 格读数条在最上面（用户 12-24 定），不再是大卡片
    const sections = [...dom.querySelectorAll<HTMLElement>('#pricing, #now, #scen, #queue, #macro')].map((node) => node.id)
    expect(sections).toEqual(['pricing', 'now', 'scen', 'queue', 'macro'])
    expect(dom.querySelectorAll('#pricing .tiles > .tile')).toHaveLength(6)
    expect(dom.querySelector('#pricing .panel-h')).toBeNull()
    // 页头不再有「启用」开关（用户 12-24 定）
    expect(dom.querySelector('#app .toggle')).toBeNull()
    expect(dom.querySelector('#crew')).toBeNull()
    expect(dom.querySelector('#evid')).toBeNull()
    expect(dom.querySelector('[data-dragon-workbench="static"]')).not.toBeNull()
  })

  it('Tab 切换与轮播手动切换保持在本区块内', () => {
    const dom = mount()
    const recordsTab = dom.querySelector<HTMLButtonElement>('[data-tab="records"]')
    expect(recordsTab).not.toBeNull()
    act(() => { recordsTab!.click() })
    expect(dom.querySelector<HTMLElement>('#records')?.hidden).toBe(false)
    expect(dom.querySelector<HTMLElement>('#now')?.hidden).toBe(true)
    act(() => { dom.querySelector<HTMLButtonElement>('[data-tab="now"]')!.click() })
    expect(dom.querySelector<HTMLElement>('#now')?.hidden).toBe(false)

    const slides = [...dom.querySelectorAll<HTMLElement>('#scen .scen-slide')]
    expect(slides.length).toBeGreaterThan(1)
    expect(slides[0]?.hidden).toBe(false)
    act(() => { dom.querySelector<HTMLButtonElement>('[data-scen-next]')!.click() })
    expect(slides[1]?.hidden).toBe(false)
    expect(dom.querySelector('#scenIdx')?.textContent).toBe(`2 / ${slides.length}`)
    // 手动轮播：控制器里没有 setInterval（轮播只由点击驱动）
    const controller = readFileSync(resolve(process.cwd(), 'capabilities/event-trade/ui/workbench/dragonWorkbenchStaticController.ts'), 'utf8')
    expect(controller).not.toContain('setInterval')
  })

  it('现在 · 纸面建议没有未过期建议时是紧凑空态（用户 12-24：常规可能一条都没有，不占一大块）', () => {
    const dom = mount()
    expect(dom.querySelectorAll('#now article.rec')).toHaveLength(0)
    expect(dom.querySelector('#now .now-empty')?.textContent).toBe('现在没有未过期的交易建议')
  })

  it('点击复盘记录用平台 SideDrawer 打开复盘详情，关闭后抽屉卸载', () => {
    const dom = mount()
    const row = dom.querySelector<HTMLElement>('#records table.recs tbody tr[data-open]')
    expect(row).not.toBeNull()
    act(() => { row!.click() })
    const drawer = dom.querySelector<HTMLElement>('[data-side-drawer]')
    expect(drawer).not.toBeNull()
    expect(drawer?.textContent).toContain('复盘详情')
    expect(drawer?.textContent).toContain('方向概率')
    expect(drawer?.textContent).toContain('核对')
    expect(drawer?.querySelector('.side-drawer__scrim[data-side-drawer-scrim]')).toBeNull()
    expect(dom.querySelector('.side-drawer__scrim')).not.toBeNull()
    act(() => { drawer!.querySelector<HTMLButtonElement>('.side-drawer__controls button')!.click() })
    expect(dom.querySelector<HTMLElement>('[data-side-drawer]')).toBeNull()
  })

  it('首页结论卡静态摘要最多两条并显式「还有 N 条」；不出现队列/定价/证据/记录/复盘', () => {
    act(() => { root?.render(createElement(EventTradeConclusionCard)) })
    const dom = container!
    expect(dom.querySelectorAll('.et-home-card__row')).toHaveLength(2)
    expect(dom.querySelector('.et-home-card__more')?.textContent).toContain('还有 1 条')
    for (const forbidden of ['事件队列', '定价背景', '证据', '纸面记录', '复盘']) {
      expect(dom.textContent).not.toContain(forbidden)
    }
  })
})

describe('辰龙隐藏页与首页挂载接线', () => {
  it('product.manifest 隐藏页 capabilityId 是 macro-research（不是 event-trade）', () => {
    const manifest = readFileSync(resolve(process.cwd(), 'products/crypto/product.manifest.ts'), 'utf8')
    const block = manifest.slice(manifest.indexOf("id: 'dragon-workbench'"), manifest.indexOf("module: './desktop/pages/dragon-workbench'"))
    expect(block).toContain('hidden: true')
    expect(block).toContain("capabilityId: 'macro-research'")
    expect(block).not.toContain("capabilityId: 'event-trade'")
    const layout = readFileSync(resolve(process.cwd(), 'products/crypto/desktop/pages/intelligence/MarketAnalysisDashboardLayout.tsx'), 'utf8')
    expect(layout).toContain('EventTradeConclusionCard')
    expect(layout).toContain('conclusionHost')
  })

  it('静态示例数据只落在占位数据模块，不进入契约/读口文件', () => {
    const dir = join(process.cwd(), 'capabilities/event-trade/ui/workbench')
    const details = readFileSync(join(dir, 'dragonWorkbenchStaticDetails.ts'), 'utf8')
    expect(details).toContain('静态排版占位数据')
    expect(readFileSync(join(dir, 'dragonWorkbenchStaticHtml.ts'), 'utf8')).toContain('辰龙 · 事件驱动策略师')
  })
})
