// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { AnalysisDirectionCards } from './AnalysisDirectionCards'

/**
 * 三档方向卡（用户 2026-11-27）：默认短期，点哪张换哪张的理由。
 *
 * 这一组钉的是**读者看到的三件事**：顺序、默认选中、点选换理由；外加一条**形态**判据——
 * 它是三个展开按钮，不是页签（`role="tab"` 门禁，`AnalysisDirectionCards.tsx` 的头注写了为什么
 * 平台 `Tabs` 装不下这三张卡）。上一版手写 tablist 的 ←→ 切换随角色一起撤掉了，所以这里钉
 * 「方向键不再换、三张都在 Tab 序列里」——这是有意的交互变化，不是漏做。
 */
const zh = productText['zh-CN'].pages.intelligence.portal
const text = zh.analysisWorkspace.directions

const directions = [
  { horizon: 'long', direction: 'bearish', rationale: '长期理由：实际利率仍高。', confidence: 'medium' },
  { horizon: 'short', direction: 'range', rationale: '短期理由：区间对待。', confidence: 'medium' },
  { horizon: 'medium', direction: 'bearish', rationale: '中期理由：ETF 净流出。', confidence: 'low' }
]

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function render(): void {
  act(() => root.render(<AnalysisDirectionCards directions={directions} text={text} />))
}

const cards = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('.mi-analysis-direction-cards__card')]
const expanded = (): HTMLButtonElement | undefined => cards().find(card => card.getAttribute('aria-expanded') === 'true')
const reason = (): string => host.querySelector('.mi-analysis-direction-cards__reason')?.textContent ?? ''

describe('direction cards', () => {
  it('orders the cards short, medium, long and opens on short', () => {
    render()
    // 顺序固定为短中长期，与数据里的顺序无关（这份夹具故意给的是长、短、中）。
    expect(cards().map(card => card.dataset.horizon)).toEqual(['short', 'medium', 'long'])
    expect(expanded()?.dataset.horizon).toBe('short')
    expect(reason()).toBe('短期理由：区间对待。')
  })

  it('swaps the reason to whichever card is clicked, and only it stays expanded', () => {
    render()
    expect(cards().filter(card => card.getAttribute('aria-expanded') === 'true')).toHaveLength(1)
    const medium = cards().find(card => card.dataset.horizon === 'medium')!
    act(() => { medium.click() })
    expect(expanded()?.dataset.horizon).toBe('medium')
    expect(reason()).toBe('中期理由：ETF 净流出。')
    const long = cards().find(card => card.dataset.horizon === 'long')!
    act(() => { long.click() })
    expect(reason()).toBe('长期理由：实际利率仍高。')
    expect(cards().filter(card => card.getAttribute('aria-expanded') === 'true')).toHaveLength(1)
  })

  it('每张卡都指向下面那块理由，展开态只有一张', () => {
    render()
    const panelId = host.querySelector('.mi-analysis-direction-cards__reason')!.id
    expect(panelId.length).toBeGreaterThan(0)
    // aria-controls 必须指向真实存在的那块：写了一个指向空气的 id，读屏跳过去就是空白。
    for (const card of cards()) expect(card.getAttribute('aria-controls')).toBe(panelId)
  })

  it('方向键不再换档（不再是页签），三张卡都留在 Tab 序列里', () => {
    render()
    const short = cards().find(card => card.dataset.horizon === 'short')!
    short.focus()
    act(() => { short.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(expanded()?.dataset.horizon).toBe('short')
    // roving tabindex 随页签角色一起撤了：没有一张卡是 tabindex=-1。
    expect(cards().every(card => card.getAttribute('tabindex') === null)).toBe(true)
  })

  it('不写页签角色：读到的是「按钮，已展开」，不是 tablist', () => {
    render()
    expect(host.querySelector('[role="tab"], [role="tablist"], [aria-selected]')).toBeNull()
    expect(expanded()?.tagName).toBe('BUTTON')
  })
})
