// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { AnalysisDirectionCards } from './AnalysisDirectionCards'

/**
 * 三档方向卡（用户 2026-11-27）：默认短期，点哪张换哪张的理由，键盘 ←→ 也能换。
 *
 * 这一组钉的是**读者看到的那三件事**，不是组件内部状态：默认选中、点选换理由、键盘换理由。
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

const tabs = (): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
const selected = (): HTMLButtonElement | undefined => tabs().find(tab => tab.getAttribute('aria-selected') === 'true')
const reason = (): string => host.querySelector('.mi-analysis-direction-cards__reason')?.textContent ?? ''

describe('direction cards', () => {
  it('orders the cards short, medium, long and opens on short', () => {
    render()
    // 顺序固定为短中长期，与数据里的顺序无关（这份夹具故意给的是长、短、中）。
    expect(tabs().map(tab => tab.dataset.horizon)).toEqual(['short', 'medium', 'long'])
    expect(selected()?.dataset.horizon).toBe('short')
    expect(reason()).toBe('短期理由：区间对待。')
  })

  it('swaps the reason to whichever card is clicked', () => {
    render()
    const medium = tabs().find(tab => tab.dataset.horizon === 'medium')!
    act(() => { medium.click() })
    expect(selected()?.dataset.horizon).toBe('medium')
    expect(reason()).toBe('中期理由：ETF 净流出。')
    const long = tabs().find(tab => tab.dataset.horizon === 'long')!
    act(() => { long.click() })
    expect(reason()).toBe('长期理由：实际利率仍高。')
  })

  it('switches with the arrow keys, and keeps focus on the selected card', () => {
    render()
    const short = tabs().find(tab => tab.dataset.horizon === 'short')!
    short.focus()
    act(() => { short.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(selected()?.dataset.horizon).toBe('medium')
    expect(document.activeElement).toBe(selected())
    expect(reason()).toBe('中期理由：ETF 净流出。')
    act(() => { selected()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
    expect(selected()?.dataset.horizon).toBe('short')
  })

  it('wraps around, and Home/End jump to the ends', () => {
    render()
    const long = tabs().find(tab => tab.dataset.horizon === 'long')!
    long.focus()
    act(() => { long.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(selected()?.dataset.horizon).toBe('short')
    act(() => { selected()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })) })
    expect(selected()?.dataset.horizon).toBe('long')
    act(() => { selected()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
    expect(selected()?.dataset.horizon).toBe('short')
  })
})