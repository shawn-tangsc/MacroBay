// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentDockHost } from './AgentDockHost'
import { registerAgentDockContent, resetAgentDockContentForTests } from './agentDockRegistry'

/**
 * 位置是**相对视口**的：窗口一变，那个坐标就必须重新夹进新视口。
 *
 * 用户 2026-12-06 真机：「从宽屏拖动到窄屏的时候，应用尺寸变了，我的小道童没跟着走，就消失了，
 * 要刷新一下才出现」——拖过一次之后坐标被钉在 state 里，窗口缩小后它停在可视区之外。
 *
 * 这里的判据是**数字**：按钮四边都在视口里（`left ≥ margin`、`right ≤ width − margin`，纵向同理），
 * 不是「看起来没问题」。
 */

let root: Root | undefined

const WIDE = { size: 56, margin: 16 }
const NARROW = { size: 44, margin: 12 }

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height })
}

async function mount(options: { compact?: boolean } = {}): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<AgentDockHost activeProductId="alpha" {...(options.compact === true ? { compact: true } : {})} />)
  })
}

const dockButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')

/** 拖到某个绝对位置：按在钮中心，让抓取偏移与后续断言无关。 */
async function dragTo(x: number, y: number): Promise<void> {
  const button = dockButton()!
  const left = Number.parseFloat(button.style.left)
  const top = Number.parseFloat(button.style.top)
  const size = Number.parseFloat(button.style.width)
  await act(async () => {
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: left + size / 2, clientY: top + size / 2 }))
    button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x + size / 2, clientY: y + size / 2 }))
    button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x + size / 2, clientY: y + size / 2 }))
  })
}

async function resizeTo(width: number, height: number): Promise<void> {
  setViewport(width, height)
  await act(async () => {
    window.dispatchEvent(new Event('resize'))
    await Promise.resolve()
  })
}

/** 四边都在视口里：这是「没消失」的可量判据。 */
function expectInsideViewport(tier: { size: number; margin: number }): void {
  const button = dockButton()!
  const left = Number.parseFloat(button.style.left)
  const top = Number.parseFloat(button.style.top)
  const size = Number.parseFloat(button.style.width)
  expect(button.style.width).toBe(`${tier.size}px`)
  expect(left).toBeGreaterThanOrEqual(tier.margin)
  expect(top).toBeGreaterThanOrEqual(tier.margin)
  expect(left + size).toBeLessThanOrEqual(window.innerWidth - tier.margin)
  expect(top + size).toBeLessThanOrEqual(window.innerHeight - tier.margin)
}

beforeEach(() => {
  resetAgentDockContentForTests()
  setViewport(1200, 800)
  registerAgentDockContent({
    productId: 'alpha',
    onActivate: () => undefined,
    labelKey: 'test.open',
    resolveText: (value) => value
  })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  setViewport(1024, 768)
})

describe('AgentDockHost：窗口变化后钮仍在可视区', () => {
  it('clamps a dragged button back inside after the window shrinks', async () => {
    await mount()
    // 拖到最右下（贴着边距），这就是「宽屏上放着」的样子。
    await dragTo(1200 - WIDE.size - WIDE.margin, 800 - WIDE.size - WIDE.margin)
    expect(Number.parseFloat(dockButton()!.style.left)).toBe(1200 - WIDE.size - WIDE.margin)

    await resizeTo(800, 600)

    expectInsideViewport(WIDE)
  })

  it('re-clamps with the narrow tier size and margin when the tier switches', async () => {
    await mount()
    await dragTo(1200 - WIDE.size - WIDE.margin, 800 - WIDE.size - WIDE.margin)

    // 同一棵树、**不重挂**：窗口变小 + 切窄档，两个事实一起到（真机就是拖动窗口边）。
    await resizeTo(800, 600)
    await act(async () => {
      root!.render(<AgentDockHost activeProductId="alpha" compact />)
    })

    // 同一份坐标套到 44 / 12 上必须重新夹，否则会露出去一点点。
    expectInsideViewport(NARROW)
  })

  it('falls back to the default corner instead of a negative coordinate when the viewport is tiny', async () => {
    await mount()
    await dragTo(1200 - WIDE.size - WIDE.margin, 800 - WIDE.size - WIDE.margin)

    await resizeTo(30, 30)

    const button = dockButton()!
    // 视口比钮还小：退回该档的边距上，**不是**负坐标（负坐标＝整颗钮跑到屏幕外）。
    expect(Number.parseFloat(button.style.left)).toBe(WIDE.margin)
    expect(Number.parseFloat(button.style.top)).toBe(WIDE.margin)
  })
})
