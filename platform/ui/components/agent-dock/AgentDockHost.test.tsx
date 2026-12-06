// @vitest-environment happy-dom

import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentDockHost } from './AgentDockHost'
import { registerAgentDockContent, resetAgentDockContentForTests, selectAgentDockContent } from './agentDockRegistry'

/**
 * 停靠位的判据都落在**用户可见/可操作的结果**上：渲染了没有、那颗按钮在不在、它叫什么、
 * 点一下面板会不会开、两个产品注册时显示哪一份。不钉内部状态、不钉 class 结构。
 */

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  resetAgentDockContentForTests()
})

beforeEach(() => {
  resetAgentDockContentForTests()
})

const key = (value: string): string => value

function register(overrides: Partial<Parameters<typeof registerAgentDockContent>[0]> = {}): () => void {
  return registerAgentDockContent({
    productId: 'alpha',
    render: () => <p data-body>conversation</p>,
    labelKey: 'test.open',
    resolveText: key,
    ...overrides
  })
}

async function mount(props: { activeProductId: string | null; compact?: boolean }): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root!.render(<AgentDockHost activeProductId={props.activeProductId} {...(props.compact === undefined ? {} : { compact: props.compact })} />)
  })
  await act(async () => {
    await Promise.resolve()
  })
  return host
}

const dockButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')

describe('AgentDockHost：没有注册就什么都不渲染', () => {
  it('renders nothing at all when no product registered', async () => {
    const host = await mount({ activeProductId: null })

    // 不是「有一颗点不动的按钮」，也不是留一个空壳：整棵子树是空的。
    expect(host.innerHTML).toBe('')
    expect(document.querySelector('[data-agent-floating-button]')).toBeNull()
  })

  it('still renders nothing when the active product is not the one registered', async () => {
    register({ productId: 'alpha' })

    const host = await mount({ activeProductId: 'beta' })

    expect(host.innerHTML).toBe('')
  })
})

describe('AgentDockHost：渲染了停靠位就必须有回焦锚点', () => {
  it('puts data-agent-floating-button on the control it renders', async () => {
    register()
    await mount({ activeProductId: 'alpha' })

    const button = dockButton()
    expect(button).not.toBeNull()
    // 外壳（嵌入页关掉时）按这个属性回焦；产品不再自己带这个属性，所以它必须由宿主输出。
    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(button?.getAttribute('aria-label')).toBe('test.open')
  })
})

describe('AgentDockHost：一个停靠位只显示一份内容', () => {
  it('shows the active product only when two are registered', async () => {
    register({ productId: 'alpha', labelKey: 'alpha.open' })
    register({ productId: 'beta', labelKey: 'beta.open' })

    await mount({ activeProductId: 'beta' })

    expect(dockButton()?.getAttribute('aria-label')).toBe('beta.open')
    expect(document.querySelectorAll('[data-agent-floating-button]')).toHaveLength(1)
  })

  it('returns null from the selector when two are registered and the page belongs to neither', () => {
    const entries = [
      { productId: 'alpha', labelKey: 'a', resolveText: key, render: () => null },
      { productId: 'beta', labelKey: 'b', resolveText: key, render: () => null }
    ]

    // 内置页（嵌入页）没有所属产品：两份注册时无从判断谁是当前那份，宁可不显示也不随便挑。
    expect(selectAgentDockContent(entries, null)).toBeNull()
    expect(selectAgentDockContent(entries.slice(0, 1), null)?.productId).toBe('alpha')
  })
})

describe('AgentDockHost：开合与让位', () => {
  it('opens the panel and hides the round button while it is open', async () => {
    register()
    await mount({ activeProductId: 'alpha' })

    await act(async () => dockButton()?.click())
    await act(async () => {
      await Promise.resolve()
    })

    expect(document.querySelector('[data-agent-dock-panel]')).not.toBeNull()
    expect(document.querySelector('[data-body]')).not.toBeNull()
    // 开着时圆钮不渲染（不是压在上面）：两颗入口会变成两层。
    expect(dockButton()).toBeNull()
  })

  it('renders nothing in the narrow tier when the product gave no activation', async () => {
    register()

    const host = await mount({ activeProductId: 'alpha', compact: true })

    // 窄档的面板是产品的底部抽屉：产品没交动作，平台就不渲染一颗点了没反应的钮。
    expect(host.innerHTML).toBe('')
  })
})

/**
 * 两档是**同一颗钮，只是小一号**（用户 2026-12-06：「如果变成全局按钮了，就不应该是固定的了，
 * 应该是一个可拖拽的按钮」）。窄档不许再摆成底部居中的第二种形态。
 *
 * 尺寸与触摸行为写行内，所以这里断的是**真实渲染值**，不是样式表里的字面量。
 */
describe('AgentDockHost：宽窄两档是同一颗钮', () => {
  const size = (button: HTMLButtonElement | null): string => button?.style.width ?? ''

  it('wide tier: 56px, 16px page margin, bottom-right default', async () => {
    register()

    await mount({ activeProductId: 'alpha' })

    const button = dockButton()
    expect(size(button)).toBe('56px')
    expect(button?.style.height).toBe('56px')
    expect(button?.style.touchAction).toBe('none')
    expect(button?.style.left).toBe(`${window.innerWidth - 56 - 16}px`)
    expect(button?.style.top).toBe(`${window.innerHeight - 56 - 16}px`)
  })

  it('narrow tier: 44px, 12px page margin, same draggable control', async () => {
    register({ onActivate: () => undefined })

    await mount({ activeProductId: 'alpha', compact: true })

    const button = dockButton()
    expect(size(button)).toBe('44px')
    expect(button?.style.height).toBe('44px')
    // 触摸拖动不能被当成滚页面——两档都要。
    expect(button?.style.touchAction).toBe('none')
    expect(button?.style.left).toBe(`${window.innerWidth - 44 - 12}px`)
    expect(button?.style.top).toBe(`${window.innerHeight - 44 - 12}px`)
  })

  it('narrow tier drags, clamps inside the viewport, and does not persist', async () => {
    register({ onActivate: () => undefined })
    await mount({ activeProductId: 'alpha', compact: true })
    const button = dockButton()!

    const startX = Number.parseFloat(button.style.left)
    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: startX, clientY: 300 }))
      button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: startX - 200, clientY: 120 }))
      button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: startX - 200, clientY: 120 }))
    })

    // 拖过之后位置变了（跟手）。
    expect(Number.parseFloat(dockButton()!.style.left)).toBe(startX - 200)
    // 钳制：从当前位（按下点即钮本身）一路拖出视口，也停在边距上，不会跑出屏幕。
    const beforeClamp = Number.parseFloat(dockButton()!.style.left)
    await act(async () => {
      dockButton()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: beforeClamp, clientY: 120 }))
      dockButton()!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: -5000, clientY: -5000 }))
    })
    expect(dockButton()!.style.left).toBe('12px')
    expect(dockButton()!.style.top).toBe('12px')
  })

  it('a fresh mount is back at the default corner — the position is not persisted', async () => {
    register({ onActivate: () => undefined })
    await mount({ activeProductId: 'alpha', compact: true })
    const button = dockButton()!
    const origin = Number.parseFloat(button.style.left)
    await act(async () => {
      // 按下点取钮的当前位置（dx=0），再拖到左边，位置才真的变。
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: origin, clientY: Number.parseFloat(button.style.top) }))
      button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300, clientY: 300 }))
    })
    expect(dockButton()!.style.left).not.toBe(`${window.innerWidth - 44 - 12}px`)

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    await mount({ activeProductId: 'alpha', compact: true })

    // 刷新/重挂回默认位：拖动不写 storage。
    expect(dockButton()!.style.left).toBe(`${window.innerWidth - 44 - 12}px`)
  })
})
