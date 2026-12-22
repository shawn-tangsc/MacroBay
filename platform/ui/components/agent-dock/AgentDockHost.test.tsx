// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AgentDockHost } from './AgentDockHost'
import { registerAgentDockContent, resetAgentDockContentForTests, selectAgentDockContent } from './agentDockRegistry'

/**
 * 停靠位的判据都落在**用户可见/可操作的结果**上：渲染了没有、那颗钮在不在、多大、叫什么、
 * 点下去是不是调了注册方的动作、宿主有没有自作主张开面板。不钉内部状态、不钉 class 结构。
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

function register(overrides: Partial<Parameters<typeof registerAgentDockContent>[0]> = {}): void {
  registerAgentDockContent({
    productId: 'alpha',
    onActivate: () => undefined,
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

function dockButton(): HTMLButtonElement | null {
  return document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')
}

describe('AgentDockHost：没有注册就什么都不渲染', () => {
  it('renders nothing at all when no product registered', async () => {
    const host = await mount({ activeProductId: null })

    expect(host.innerHTML).toBe('')
    expect(dockButton()).toBeNull()
  })

  it('still renders nothing when the active product is not the one registered', async () => {
    register({ productId: 'alpha' })

    const host = await mount({ activeProductId: 'beta' })

    expect(host.innerHTML).toBe('')
  })
})

/**
 * 这一颗钮**只负责「点下去做什么由注册方决定」**：宿主不持有面板、不画内容。
 * 用户 2026-12-05 定的是 DSH 旁路抽屉，不是 MacroBay 里那个旧会话面板——所以宿主若自己
 * 开一个面板，就是又变回旧抽屉。
 */
describe('AgentDockHost：点下去调用注册的动作，宿主不开任何面板', () => {
  it('calls onActivate exactly once and renders no panel of its own', async () => {
    const activate = vi.fn()
    register({ onActivate: activate })
    await mount({ activeProductId: 'alpha' })

    await act(async () => dockButton()?.click())
    await act(async () => {
      await Promise.resolve()
    })

    expect(activate).toHaveBeenCalledTimes(1)
    // 宿主自己没有面板：点完页面里仍然只有那颗钮，没有 dialog / 没有新节点。
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(dockButton()).not.toBeNull()
    expect(document.body.querySelectorAll('[data-body]')).toHaveLength(0)
  })

  it('keeps the anchor attribute the shell focuses on close', async () => {
    register()
    await mount({ activeProductId: 'alpha' })

    // 外壳（嵌入页关掉时）按这个属性回焦；产品不再自己带，所以必须由宿主输出。
    expect(dockButton()?.getAttribute('aria-label')).toBe('test.open')
    expect(document.querySelectorAll('[data-agent-floating-button]')).toHaveLength(1)
  })

  it('shows the active product only when two are registered', async () => {
    register({ productId: 'alpha', labelKey: 'alpha.open' })
    register({ productId: 'beta', labelKey: 'beta.open' })

    await mount({ activeProductId: 'beta' })

    expect(dockButton()?.getAttribute('aria-label')).toBe('beta.open')
    expect(document.querySelectorAll('[data-agent-floating-button]')).toHaveLength(1)
  })

  it('returns null from the selector when two are registered and the page belongs to neither', () => {
    const entries = [
      { productId: 'alpha', labelKey: 'a', resolveText: key, onActivate: () => undefined },
      { productId: 'beta', labelKey: 'b', resolveText: key, onActivate: () => undefined }
    ]

    expect(selectAgentDockContent(entries, null)).toBeNull()
    expect(selectAgentDockContent(entries.slice(0, 1), null)?.productId).toBe('alpha')
  })
})

/** 图标可以是图（头像），失败必须退回线性图标——不许留一个空圆。 */
describe('AgentDockHost：头像图标与失败兜底', () => {
  it('renders the image the product hands over, at the size the host decides', async () => {
    register({ icon: <img alt="" src="avatar.jpg" /> })
    await mount({ activeProductId: 'alpha' })

    const image = dockButton()?.querySelector('img')
    expect(image?.getAttribute('src')).toBe('avatar.jpg')
    // 尺寸归宿主：外框就是那颗钮，产品只交图。
    expect(dockButton()?.style.width).toBe('56px')
  })

  it('falls back to the line icon when the image fails to load', async () => {
    register({ icon: <img alt="" src="missing.jpg" /> })
    await mount({ activeProductId: 'alpha' })
    expect(dockButton()?.querySelector('img')).not.toBeNull()

    await act(async () => {
      dockButton()?.querySelector('img')?.dispatchEvent(new Event('error', { bubbles: false }))
      await Promise.resolve()
    })

    expect(dockButton()?.querySelector('img')).toBeNull()
    // 退回线性图标（Bot 渲染成 svg），不是一个空的圆。
    expect(dockButton()?.querySelector('svg')).not.toBeNull()
  })

  it('renders the line icon when the product hands no icon at all', async () => {
    register()
    await mount({ activeProductId: 'alpha' })

    expect(dockButton()?.querySelector('svg')).not.toBeNull()
  })
})

/**
 * 两档是**同一颗钮，只是小一号**（用户 2026-12-06：「如果变成全局按钮了，就不应该是固定的了，
 * 应该是一个可拖拽的按钮」）。窄档不许再摆成底部居中的第二种形态。
 *
 * 尺寸与触摸行为写行内，所以这里断的是**真实渲染值**，不是样式表里的字面量。
 */
describe('AgentDockHost：宽窄两档是同一颗钮', () => {
  it('wide tier: 56px, 16px page margin, bottom-right default', async () => {
    register()
    await mount({ activeProductId: 'alpha' })

    const button = dockButton()
    expect(button?.style.width).toBe('56px')
    expect(button?.style.height).toBe('56px')
    expect(button?.style.touchAction).toBe('none')
    expect(button?.style.left).toBe(`${window.innerWidth - 56 - 16}px`)
    expect(button?.style.top).toBe(`${window.innerHeight - 56 - 16}px`)
  })

  it('narrow tier: 44px, 12px page margin, same draggable control', async () => {
    register()
    await mount({ activeProductId: 'alpha', compact: true })

    const button = dockButton()
    expect(button?.style.width).toBe('44px')
    expect(button?.style.height).toBe('44px')
    // 触摸拖动不能被当成滚页面——两档都要。
    expect(button?.style.touchAction).toBe('none')
    expect(button?.style.left).toBe(`${window.innerWidth - 44 - 12}px`)
    expect(button?.style.top).toBe(`${window.innerHeight - 44 - 12}px`)
  })

  it('narrow tier drags and clamps inside the viewport', async () => {
    register()
    await mount({ activeProductId: 'alpha', compact: true })
    const button = dockButton()!

    const startX = Number.parseFloat(button.style.left)
    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: startX, clientY: 300 }))
      button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: startX - 200, clientY: 120 }))
      button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: startX - 200, clientY: 120 }))
    })
    expect(Number.parseFloat(dockButton()!.style.left)).toBe(startX - 200)

    const beforeClamp = Number.parseFloat(dockButton()!.style.left)
    await act(async () => {
      dockButton()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: beforeClamp, clientY: 120 }))
      dockButton()!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: -5000, clientY: -5000 }))
    })
    expect(dockButton()!.style.left).toBe('12px')
    expect(dockButton()!.style.top).toBe('12px')
  })

  /**
   * 「跟手」的判据是数字，不是感觉：**每一次** pointermove 之后，按钮左缘都等于
   * 「指针位置 − 按下时的那一点」，误差 0。
   *
   * 快速拖动＝每次 pointermove 跳 40px（真机上一帧就跳这么多）。旧实现的位移若按上一次渲染的
   * 坐标累加，误差会逐次放大——这条用例就是拦那个（2026-12-06 真机：「要拖得很慢才动」）。
   */
  it('follows the pointer exactly through fast moves: offset from the grab point stays constant', async () => {
    register()
    await mount({ activeProductId: 'alpha' })
    const button = dockButton()!
    const startLeft = Number.parseFloat(button.style.left)
    const startTop = Number.parseFloat(button.style.top)
    // 按在钮的正中心：抓取偏移 = 半边长。
    const grabX = startLeft + 28
    const grabY = startTop + 28

    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: grabX, clientY: grabY }))
    })

    for (let step = 1; step <= 4; step += 1) {
      const pointerX = grabX - step * 40
      const pointerY = grabY - step * 10
      await act(async () => {
        dockButton()!.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: pointerX, clientY: pointerY }))
      })
      // 钮中心与指针的偏移，恒等于按下时那一点（28 / 28）。
      expect(Number.parseFloat(dockButton()!.style.left)).toBe(pointerX - 28)
      expect(Number.parseFloat(dockButton()!.style.top)).toBe(pointerY - 28)
    }
  })

  it('a drag does not count as a click, and a fresh mount is back at the default corner', async () => {
    const activate = vi.fn()
    register({ onActivate: activate })
    await mount({ activeProductId: 'alpha', compact: true })
    const button = dockButton()!
    const origin = Number.parseFloat(button.style.left)

    await act(async () => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: origin, clientY: Number.parseFloat(button.style.top) }))
      button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300, clientY: 300 }))
      button.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 300, clientY: 300 }))
      dockButton()!.click()
    })
    // 拖过之后的这一下不算点击：没把旁路抽屉叫起来。
    expect(activate).not.toHaveBeenCalled()

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    await mount({ activeProductId: 'alpha', compact: true })

    // 刷新/重挂回默认位：拖动不写 storage。
    expect(dockButton()!.style.left).toBe(`${window.innerWidth - 44 - 12}px`)
  })
})

describe('AgentDockHost：注册方交的状态换形态', () => {
  it('failed 状态落在按钮的 data-state 上，连读屏名一起由注册方给', async () => {
    register({ status: 'failed', labelKey: 'dock.failed' })
    await mount({ activeProductId: 'alpha' })

    const button = dockButton()
    expect(button?.getAttribute('data-state')).toBe('failed')
    expect(button?.getAttribute('aria-label')).toBe('dock.failed')
  })

  it('starting 状态渲染平台 LoadingSpinner（不自绘转圈）并标 aria-busy', async () => {
    register({ status: 'starting' })
    await mount({ activeProductId: 'alpha' })

    const button = dockButton()
    expect(button?.getAttribute('data-state')).toBe('starting')
    expect(button?.getAttribute('aria-busy')).toBe('true')
    expect(button?.querySelector('.loading-spinner')).not.toBeNull()
  })
})
