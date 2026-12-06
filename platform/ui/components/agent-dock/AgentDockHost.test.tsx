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

  it('renders nothing in the narrow tier, where the bottom sheet owns the control', async () => {
    register()

    const host = await mount({ activeProductId: 'alpha', compact: true })

    expect(host.innerHTML).toBe('')
  })
})
